//! JNI surface of radicle-node for the cryptoAnarchy Android app (user 2026-12-10: "me and my phone should be an
//! active radicle node"; cryptoAnarchy's own copy of chaosD6's godot/android/radicle-node/ffi).
//!
//! The node runs *inside* CaRadicleService (its own `:radicle` process) instead of being exec()'d, so the APK only
//! ships an ordinary `lib*.so`. `run()` mirrors radicle-node's `main.rs` at the pinned heartwood tag minus CLI
//! parsing, systemd and OS signal handlers; `stop()` feeds `Signal::Terminate` into the runtime's channel instead.
//!
//! The phone's Radicle key IS its cryptoAnarchy identity (`<CA_HOME>/identity.pem`, the `z6Mk…` id every event is
//! signed with), so `init()` derives the keystore from that file and the NID is the person's id.
//!
//! It is a selective node: the cryptoAnarchy repos are seeded with scope `followed`, and it follows the OCI seed
//! (patient zero) plus the people of its piece of the HashGraph (POST /follow), so it replicates only their
//! namespaces, never the whole HashGraph. Its own events go on `refs/heads/ledger/persons/<me>` (HashGraph) and its
//! profile on `refs/heads/persons/<me>` (Profiles) in its own namespace: POST /append (additive, events are never
//! rewritten), then sign refs and announce. A GSP's preparation document (`gsp.json`) goes on its branch
//! `refs/heads/cryptoAnarchy-{Goods,Services,Projects}/<Group>/<Direction>/<id>` in its own namespace the same way. Peers it learns of (Door records over Nostr / Gun / libp2p, the JS side)
//! are dialled with POST /connect, then followed, fetched from and announced to (POST /follow, /fetch, /announce),
//! so phones and desktops sync with each other, not only through the seed.
//!
//! The bridge is a token-guarded loopback endpoint (`bridge.json` in RAD_HOME: { port, token, nid, features }) for
//! the cryptoAnarchy node in nodejs-mobile, which has no channel back into Kotlin. Every entry point returns a
//! String; failures come back as "error: <msg>".

use std::io::{BufRead as _, BufReader, Read as _, Write as _};
use std::net::{TcpListener, TcpStream};
use std::os::unix::fs::OpenOptionsExt as _;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::str::FromStr as _;
use std::sync::{Mutex, Once, mpsc};
use std::time::Duration;

use jni::JNIEnv;
use jni::objects::{JClass, JString};
use jni::sys::jstring;

use radicle::crypto::ssh::keystore::Keystore;
use radicle::crypto::{Seed, Signer as _, SigningKey};
use radicle::git::UserInfo;
use radicle::identity::RepoId;
use radicle::node::policy::Scope;
use radicle::node::{Address, Alias, ConnectOptions, ConnectResult, FetchResult, Handle as _, NodeId};
use radicle::profile::{Config, Home, Profile};
use radicle::storage::{ReadStorage as _, SignRepository as _, WriteStorage as _};
use radicle::{Node, Storage};
use radicle_node::fingerprint::Fingerprint;
use radicle_node::runtime::Runtime;
use radicle_signals::Signal;

type Res<T> = Result<T, String>;

/// Sender half of the running node's signal channel; `None` when stopped.
static STOP: Mutex<Option<mpsc::SyncSender<Signal>>> = Mutex::new(None);
static LOGGING: Once = Once::new();

const BRIDGE_FILE: &str = "bridge.json";
/// What the bridge serves (bridge.json `features`).
const BRIDGE_FEATURES: [&str; 7] = ["append", "read", "fetch", "announce", "follow", "connect", "status"];
/// hashgraph-store.mjs branchFor(person) / profiles.mjs personBranch(id).
const LEDGER_REF_PREFIX: &str = "refs/heads/ledger/persons/";
const PROFILE_REF_PREFIX: &str = "refs/heads/persons/";
/// gsp.mjs gspBranch(g): cryptoAnarchy-<Repo>/<Group>/<Direction>/<id> (or <Group>/<id>, made before the directions).
const GSP_REPOS: [&str; 3] = ["cryptoAnarchy-Goods", "cryptoAnarchy-Services", "cryptoAnarchy-Projects"];

/// A GSP's branch: one of the GSP repos, one or two path parts, its id (never a demo branch: the demo publishes nothing
/// from the phone).
fn gsp_ref_ok(git_ref: &str) -> bool {
    let Some(rest) = git_ref.strip_prefix("refs/heads/") else { return false };
    let segs: Vec<&str> = rest.split('/').collect();
    if !(segs.len() == 3 || segs.len() == 4) || !GSP_REPOS.contains(&segs[0]) {
        return false;
    }
    let part_ok = |p: &str| !p.is_empty() && p.len() <= 60 && p.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') && !p.starts_with('-');
    let id = segs[segs.len() - 1];
    let ib = id.as_bytes();
    segs[1..segs.len() - 1].iter().all(|p| part_ok(p))
        && (3..=64).contains(&ib.len()) && ib[0].is_ascii_lowercase() && ib.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
}
const APPEND_MAX: usize = 8 << 20;
const SMALL_MAX: usize = 256 << 10;
const FOLLOW_MAX: usize = 2000;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// stderr goes nowhere in an Android app process; route `log` to logcat.
fn init_logging() {
    LOGGING.call_once(|| {
        #[cfg(target_os = "android")]
        android_logger::init_once(
            android_logger::Config::default()
                .with_tag("ca-radicle")
                .with_max_level(log::LevelFilter::Info),
        );
        #[cfg(not(target_os = "android"))]
        let _ = log::set_boxed_logger(Box::new(radicle_log::Logger::new()));
        log::set_max_level(log::LevelFilter::Info);
        std::panic::set_hook(Box::new(|info| log::error!(target: "panic", "{info}")));
    });
}

fn rid(s: &str) -> Res<RepoId> {
    let urn = if s.starts_with("rad:") { s.to_string() } else { format!("rad:{s}") };
    RepoId::from_str(&urn).map_err(err)
}

/// "rad:a,rad:b@all" → [(a, Followed), (b, All)]. Every cryptoAnarchy repo is `followed` on a phone: only the
/// namespaces of the people it follows (its piece) plus its own are replicated.
fn rid_scopes(s: &str) -> Res<Vec<(RepoId, Scope)>> {
    s.split(',').map(str::trim).filter(|s| !s.is_empty()).map(|item| match item.strip_suffix("@all") {
        Some(r) => rid(r).map(|r| (r, Scope::All)),
        None => rid(item).map(|r| (r, Scope::Followed)),
    }).collect()
}

/// "z6Mk…,z6Mk…" → NIDs (blank items skipped).
fn nid_list(s: &str) -> Res<Vec<NodeId>> {
    s.split(',').map(str::trim).filter(|s| !s.is_empty()).map(|n| NodeId::from_str(n).map_err(err)).collect()
}

fn signing_key(home: &Home) -> Res<SigningKey> {
    Keystore::new(&home.keys())
        .secret_key(None)
        .map_err(err)?
        .ok_or_else(|| format!("no secret key in {}", home.keys().display()))
}

// ---- identity.pem (shared with src/identity.mjs loadOrCreateIdentity) ----

/// DER prefix of an ed25519 PKCS#8 private key; the 32-byte seed follows.
/// Exactly what node:crypto's `export({ format: 'pem', type: 'pkcs8' })` writes.
const PKCS8_ED25519_PREFIX: [u8; 16] = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];
const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn b64_encode(data: &[u8]) -> String {
    let mut out = String::new();
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { B64[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

fn b64_decode(s: &str) -> Res<Vec<u8>> {
    let (mut out, mut acc, mut bits) = (Vec::new(), 0u32, 0);
    for ch in s.bytes().filter(|b| !b.is_ascii_whitespace() && *b != b'=') {
        let v = B64.iter().position(|&x| x == ch).ok_or("bad base64 in identity.pem")? as u32;
        acc = acc << 6 | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Ok(out)
}

fn seed_from_pem(pem: &str) -> Res<[u8; 32]> {
    let body: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
    let der = b64_decode(&body)?;
    if der.len() != 48 || der[..16] != PKCS8_ED25519_PREFIX {
        return Err("identity.pem is not an ed25519 PKCS#8 key".into());
    }
    Ok(der[16..].try_into().expect("32 bytes"))
}

/// The device key's seed: read from `path`, or created there (0600, create-new so that whichever of this and
/// identity.mjs runs first wins and the other reads it).
fn identity_seed(path: &Path) -> Res<[u8; 32]> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(err)?;
    }
    let mut seed = [0; 32];
    getrandom::fill(&mut seed).map_err(err)?;
    let mut der = PKCS8_ED25519_PREFIX.to_vec();
    der.extend_from_slice(&seed);
    let pem = format!("-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----\n", b64_encode(&der));
    match std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(path) {
        Ok(mut f) => {
            f.write_all(pem.as_bytes()).map_err(err)?;
            log::info!(target: "node", "created {}", path.display());
            return Ok(seed);
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(format!("{}: {e}", path.display())),
    }
    // The other side may still be writing it.
    for _ in 0..30 {
        if let Ok(seed) = std::fs::read_to_string(path).map_err(err).and_then(|p| seed_from_pem(&p)) {
            return Ok(seed);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    seed_from_pem(&std::fs::read_to_string(path).map_err(err)?)
}

/// First-run setup, safe to call on every start. Creates the keystore from `identity` (identity.pem) if there is
/// none — refusing to run if an existing key is a different one — writes `config_json` (the APK's template), seeds
/// every rid in `rid_s` (comma-separated; scope `followed` unless `@all`) and follows every NID in `follow_s` (the
/// OCI seed, then whoever the JS side follows later). Returns our NID.
fn init(home: &str, alias: &str, config_json: &str, rid_s: &str, follow_s: &str, identity: &str) -> Res<String> {
    let home = Home::new(home).map_err(err)?;
    let seed = identity_seed(Path::new(identity))?;
    let want = NodeId::from(*SigningKey::from_seed(Seed::new(seed)).public_key());
    if Keystore::new(&home.keys()).public_key().map_err(err)?.is_none() {
        let alias = Alias::from_str(alias).map_err(err)?;
        Profile::init(home.clone(), alias, None, Seed::new(seed)).map_err(err)?;
    }
    let signer = signing_key(&home)?;
    let nid = NodeId::from(*signer.public_key());
    if nid != want {
        return Err(format!("radicle key {nid} is not the identity {want} ({identity}); remove {} to re-key", home.keys().display()));
    }
    std::fs::write(home.config(), config_json).map_err(err)?;
    // Fail here with a readable error rather than inside run().
    Config::load(&home.config()).map_err(err)?;

    let rids = rid_scopes(rid_s)?;
    if rids.is_empty() {
        return Err("no rid to seed".into());
    }
    let mut policies = home.policies_mut().map_err(err)?;
    for (r, scope) in &rids {
        policies.seed(r, *scope).map_err(err)?;
    }
    for f in nid_list(follow_s)? {
        policies.follow(&f, None).map_err(err)?;
    }
    if Fingerprint::read(&home).map_err(err)?.is_none() {
        Fingerprint::init(&home, &signer).map_err(err)?;
    }
    Ok(nid.to_string())
}

/// Blocks until `stop()` (or a fatal error).
fn run(home: &str) -> Res<String> {
    let home = Home::new(home).map_err(err)?;
    let mut config = Config::load(&home.config()).map_err(err)?;
    log::set_max_level(log::Level::from(config.node.log).to_level_filter());
    let signer = signing_key(&home)?;

    config.node.connect.extend(config.preferred_seeds);
    let listen = config.node.listen.clone();
    let (notify, signals) = mpsc::sync_channel(1);
    *STOP.lock().map_err(err)? = Some(notify);

    let socket = home.socket_from_env();
    // A killed :radicle process leaves the socket behind; we're the only owner.
    std::fs::remove_file(&socket).ok();
    start_bridge(home.clone(), NodeId::from(*signer.public_key()))?;
    let result = Runtime::init(home.clone(), config.node, socket, listen, signals, signer)
        .and_then(|rt| rt.run())
        .map_err(err);
    std::fs::remove_file(home.path().join(BRIDGE_FILE)).ok();
    STOP.lock().map_err(err)?.take();
    result.map(|()| String::new())
}

fn stop() -> Res<String> {
    if let Some(tx) = STOP.lock().map_err(err)?.take() {
        tx.try_send(Signal::Terminate).ok();
    }
    Ok(String::new())
}

// ---- what a phone may write: its own ledger branch and its own profile branch ----

/// `events/<YYYY-MM>/<seq:8>-<hash:16>.json` (hashgraph-store.mjs eventPath).
fn event_path_ok(p: &str) -> bool {
    let segs: Vec<&str> = p.split('/').collect();
    let [dir, month, file] = segs[..] else { return false };
    let mb = month.as_bytes();
    let month_ok = mb.len() == 7 && mb[4] == b'-' && mb.iter().enumerate().all(|(i, c)| i == 4 || c.is_ascii_digit());
    let Some(stem) = file.strip_suffix(".json") else { return false };
    let Some((seq, hash)) = stem.split_once('-') else { return false };
    dir == "events" && month_ok && seq.len() == 8 && seq.bytes().all(|c| c.is_ascii_digit())
        && hash.len() == 16 && hash.bytes().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

/// The files a branch of ours may hold, by ref; None = not a branch we write.
/// Ledger: event files (never rewritten) + head.json. Profile: profile.json only.
fn branch_kind(git_ref: &str, me: &NodeId) -> Option<Branch> {
    if git_ref == format!("{LEDGER_REF_PREFIX}{me}") {
        Some(Branch::Ledger)
    } else if git_ref == format!("{PROFILE_REF_PREFIX}{me}") {
        Some(Branch::Profile)
    } else if gsp_ref_ok(git_ref) {
        Some(Branch::Gsp)
    } else {
        None
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Branch {
    Ledger,
    Profile,
    Gsp,
}

impl Branch {
    fn path_ok(self, p: &str) -> bool {
        match self {
            Branch::Ledger => p == "head.json" || event_path_ok(p),
            Branch::Profile => p == "profile.json",
            Branch::Gsp => p == "gsp.json",
        }
    }
    /// A file whose content may change from commit to commit (the others are write-once).
    fn mutable(self, p: &str) -> bool {
        p == "head.json" || p == "profile.json" || p == "gsp.json"
    }
}

// ---- nested trees (chaosD6's publish tree builder, files only: nothing is ever removed) ----

/// One tree entry while an append rewrites the tree: untouched subtrees stay `Leaf`s (oid + mode) and are only
/// expanded when a path goes through them.
enum TNode {
    Leaf(git2::Oid, i32),
    Dir(Dir),
}
type Dir = std::collections::BTreeMap<String, TNode>;
const MODE_TREE: i32 = 0o040000;
const MODE_BLOB: i32 = 0o100644;

fn expand(repo: &git2::Repository, oid: git2::Oid) -> Res<Dir> {
    let tree = repo.find_tree(oid).map_err(err)?;
    tree.iter().map(|e| {
        let name = e.name().map_err(|_| format!("non-UTF-8 entry name in tree {oid}"))?.to_string();
        Ok((name, TNode::Leaf(e.id(), e.filemode())))
    }).collect()
}

/// The directory at `segs` below `dir`, created on the way (a file in the way becomes a directory).
fn subdir<'a>(repo: &git2::Repository, dir: &'a mut Dir, segs: &[&str]) -> Res<&'a mut Dir> {
    let Some((first, rest)) = segs.split_first() else { return Ok(dir) };
    let node = dir.entry(first.to_string()).or_insert_with(|| TNode::Dir(Dir::new()));
    if let TNode::Leaf(oid, mode) = *node {
        *node = TNode::Dir(if mode == MODE_TREE { expand(repo, oid)? } else { Dir::new() });
    }
    match node {
        TNode::Dir(d) => subdir(repo, d, rest),
        TNode::Leaf(..) => unreachable!(),
    }
}

/// Writes `dir` as nested trees, one TreeBuilder per directory; empty directories are dropped (None).
fn write_dir(repo: &git2::Repository, dir: &Dir) -> Res<Option<git2::Oid>> {
    let mut tb = repo.treebuilder(None).map_err(err)?;
    for (name, node) in dir {
        let (oid, mode) = match node {
            TNode::Leaf(oid, mode) => (*oid, *mode),
            TNode::Dir(d) => match write_dir(repo, d)? {
                Some(oid) => (oid, MODE_TREE),
                None => continue,
            },
        };
        tb.insert(name, oid, mode).map_err(err)?;
    }
    if tb.len() == 0 {
        return Ok(None);
    }
    tb.write().map(Some).map_err(err)
}

/// base tree + `files` (validated paths). A write-once file already there with other content is refused.
fn append_tree(repo: &git2::Repository, base: Option<git2::Oid>, kind: Branch, files: &[(String, Vec<u8>)]) -> Res<git2::Oid> {
    let base_tree = base.map(|t| repo.find_tree(t)).transpose().map_err(err)?;
    let mut root = match base {
        Some(t) => expand(repo, t)?,
        None => Dir::new(),
    };
    for (p, content) in files {
        let blob = repo.blob(content).map_err(err)?;
        if !kind.mutable(p) {
            if let Some(old) = base_tree.as_ref().and_then(|t| t.get_path(Path::new(p)).ok()) {
                if old.id() != blob {
                    return Err(format!("{p} is already on the branch with other content (events are never rewritten)"));
                }
            }
        }
        let segs: Vec<&str> = p.split('/').collect();
        let (last, parent) = segs.split_last().expect("validated path");
        subdir(repo, &mut root, parent)?.insert(last.to_string(), TNode::Leaf(blob, MODE_BLOB));
    }
    match write_dir(repo, &root)? {
        Some(t) => Ok(t),
        None => repo.treebuilder(None).and_then(|tb| tb.write()).map_err(err),
    }
}

// ---- POST /append: files onto our own branch, parent = our tip there ----

struct AppendRequest {
    rid: String,
    /// refs/heads/ledger/persons/<me> or refs/heads/persons/<me>.
    git_ref: String,
    /// Repo-relative path → exact file bytes (what hashgraph-store.mjs appendEvents / profiles.mjs would write).
    files: Vec<(String, Vec<u8>)>,
    name: String,
    email: String,
    timestamp: i64,
    message: String,
    /// The seed to fetch the repo from when it isn't local yet (the OCI seed).
    seed: String,
}

fn parse_append(body: &[u8]) -> Res<AppendRequest> {
    let v: serde_json::Value = serde_json::from_slice(body).map_err(err)?;
    let s = |k: &str| v[k].as_str().map(str::to_string).ok_or_else(|| format!("missing {k}"));
    let files = v["files"].as_object().ok_or("missing files")?.iter()
        .map(|(p, c)| c.as_str().map(|c| (p.clone(), c.as_bytes().to_vec())).ok_or_else(|| format!("files[{p}] is not a string")))
        .collect::<Res<Vec<_>>>()?;
    Ok(AppendRequest {
        rid: s("rid")?,
        git_ref: s("ref")?,
        files,
        name: s("name")?,
        email: s("email")?,
        timestamp: v["timestamp"].as_i64().ok_or("missing timestamp")?,
        message: s("message")?,
        seed: s("seed")?,
    })
}

fn check_append(req: &AppendRequest, me: &NodeId) -> Res<Branch> {
    let kind = branch_kind(&req.git_ref, me).ok_or_else(|| format!("refusing {} (only {LEDGER_REF_PREFIX}{me}, {PROFILE_REF_PREFIX}{me} and a GSP's branch)", req.git_ref))?;
    if req.files.is_empty() {
        return Err("no files".into());
    }
    if let Some((p, _)) = req.files.iter().find(|(p, _)| !kind.path_ok(p)) {
        return Err(format!("{p:?} does not belong on {}", req.git_ref));
    }
    Ok(kind)
}

fn open_storage(home: &Home, me: NodeId) -> Res<Storage> {
    let config = Config::load(&home.config()).map_err(err)?;
    Storage::open(home.storage(), UserInfo { alias: config.node.alias.clone(), key: me }).map_err(err)
}

/// The repo must be in local storage: fetch it from `seed` the first time.
fn ensure_repo(storage: &Storage, node: &mut Node, rid: RepoId, seed: &str) -> Res<()> {
    if storage.contains(&rid).map_err(err)? {
        return Ok(());
    }
    let from = NodeId::from_str(seed).map_err(err)?;
    if let FetchResult::Failed { reason } = node.fetch(rid, from, Duration::from_secs(45), None).map_err(err)? {
        return Err(format!("fetch {rid} from {from}: {reason}"));
    }
    if !storage.contains(&rid).map_err(err)? {
        return Err(format!("{rid} not replicated from {from} yet"));
    }
    Ok(())
}

/// Commit `req` on `req.git_ref` in our own namespace (parent = our current tip there), sign refs, announce.
/// Returns (oid, unchanged).
fn append_commit(home: &Home, req: &AppendRequest) -> Res<(String, bool)> {
    let rid = rid(&req.rid)?;
    let signer = signing_key(home)?;
    let me = NodeId::from(*signer.public_key());
    let kind = check_append(req, &me)?;
    if !home.policies_mut().map_err(err)?.is_seeding(&rid).map_err(err)? {
        return Err(format!("{rid} is not seeded by this node"));
    }
    let storage = open_storage(home, me)?;
    let mut node = Node::new(home.socket_from_env());
    ensure_repo(&storage, &mut node, rid, &req.seed)?;

    let repo = storage.repository_mut(rid).map_err(err)?;
    let raw = &repo.backend;
    let nsref = format!("refs/namespaces/{me}/{}", req.git_ref);
    let tip = match raw.find_reference(&nsref) {
        Ok(r) => Some(r.peel_to_commit().map_err(err)?),
        Err(e) if e.code() == git2::ErrorCode::NotFound => None,
        Err(e) => return Err(err(e)),
    };
    let base = tip.as_ref().map(|c| c.tree_id());
    let tree_id = append_tree(raw, base, kind, &req.files)?;
    if Some(tree_id) == base {
        return Ok((tip.expect("a base tree has a tip").id().to_string(), true));
    }
    let tree = raw.find_tree(tree_id).map_err(err)?;
    let sig = git2::Signature::new(&req.name, &req.email, &git2::Time::new(req.timestamp, 0)).map_err(err)?;
    let parents: Vec<&git2::Commit> = tip.iter().collect();
    let oid = raw.commit(None, &sig, &sig, &req.message, &tree, &parents).map_err(err)?;
    raw.reference(&nsref, oid, true, "cryptoAnarchy append").map_err(err)?;
    repo.sign_refs(&signer).map_err(err)?;
    if let Err(e) = node.announce_refs_for(rid, [me]) {
        log::warn!(target: "node", "announce {rid} after append: {e}");
    }
    log::info!(target: "node", "{} +{} file(s) → {oid}", req.git_ref, req.files.len());
    Ok((oid.to_string(), false))
}

// ---- POST /read: one file of a branch tip in any namespace we hold ----

/// { rid, ref, path, namespace? } (namespace default: ours) → the file's text, or null when there is none.
fn read_file(home: &Home, body: &[u8]) -> Res<serde_json::Value> {
    let v: serde_json::Value = serde_json::from_slice(body).map_err(err)?;
    let s = |k: &str| v[k].as_str().map(str::to_string).ok_or_else(|| format!("missing {k}"));
    let rid = rid(&s("rid")?)?;
    let (git_ref, path) = (s("ref")?, s("path")?);
    if !git_ref.starts_with("refs/heads/") || !git2::Reference::is_valid_name(&git_ref) || path.contains("..") || path.starts_with('/') {
        return Err(format!("bad ref / path {git_ref} {path}"));
    }
    let me = NodeId::from(*signing_key(home)?.public_key());
    let ns = match v["namespace"].as_str() {
        Some(n) => NodeId::from_str(n).map_err(err)?,
        None => me,
    };
    let storage = open_storage(home, me)?;
    if !storage.contains(&rid).map_err(err)? {
        return Ok(serde_json::json!({ "tip": null, "content": null }));
    }
    let repo = storage.repository(rid).map_err(err)?;
    let raw = &repo.backend;
    let commit = match raw.find_reference(&format!("refs/namespaces/{ns}/{git_ref}")) {
        Ok(r) => r.peel_to_commit().map_err(err)?,
        Err(e) if e.code() == git2::ErrorCode::NotFound => return Ok(serde_json::json!({ "tip": null, "content": null })),
        Err(e) => return Err(err(e)),
    };
    let content = match commit.tree().map_err(err)?.get_path(Path::new(&path)) {
        Ok(entry) => {
            let blob = raw.find_blob(entry.id()).map_err(err)?;
            Some(String::from_utf8_lossy(blob.content()).into_owned())
        }
        Err(_) => None,
    };
    Ok(serde_json::json!({ "tip": commit.id().to_string(), "content": content }))
}

// ---- POST /fetch, /follow, /connect, /status ----

/// { rid, seed }: fetch a seeded repo from `seed` now (the node also fetches on its own when peers announce).
/// → the number of refs updated.
fn fetch_repo(home: &Home, body: &[u8]) -> Res<serde_json::Value> {
    let v: serde_json::Value = serde_json::from_slice(body).map_err(err)?;
    let s = |k: &str| v[k].as_str().map(str::to_string).ok_or_else(|| format!("missing {k}"));
    let rid = rid(&s("rid")?)?;
    if !home.policies_mut().map_err(err)?.is_seeding(&rid).map_err(err)? {
        return Err(format!("{rid} is not seeded by this node"));
    }
    let from = NodeId::from_str(&s("seed")?).map_err(err)?;
    let mut node = Node::new(home.socket_from_env());
    match node.fetch(rid, from, Duration::from_secs(45), None).map_err(err)? {
        FetchResult::Success { updated, .. } => Ok(serde_json::json!({ "updated": updated.len() })),
        FetchResult::Failed { reason } => Err(format!("fetch {rid} from {from}: {reason}")),
    }
}

/// { rid }: announce our refs of a repo to the connected peers now (a peer just found through its Door fetches them).
fn announce(home: &Home, body: &[u8]) -> Res<serde_json::Value> {
    let v: serde_json::Value = serde_json::from_slice(body).map_err(err)?;
    let rid = rid(v["rid"].as_str().ok_or("missing rid")?)?;
    let me = NodeId::from(*signing_key(home)?.public_key());
    let mut node = Node::new(home.socket_from_env());
    node.announce_refs_for(rid, [me]).map_err(err)?;
    Ok(serde_json::json!({ "announced": rid.to_string() }))
}

/// { follow: [nid], unfollow: [nid] }: the people of my piece (src/radicle-node.mjs keeps this list in step with
/// the piece). Their namespaces are what a `followed`-scope repo replicates. → { followed, unfollowed }.
fn follow(home: &Home, body: &[u8]) -> Res<serde_json::Value> {
    let v: serde_json::Value = serde_json::from_slice(body).map_err(err)?;
    let list = |k: &str| -> Res<Vec<NodeId>> {
        match &v[k] {
            serde_json::Value::Null => Ok(Vec::new()),
            serde_json::Value::Array(a) => a.iter().map(|n| n.as_str().ok_or("a non-string nid".to_string()).and_then(|n| NodeId::from_str(n).map_err(err))).collect(),
            _ => Err(format!("{k} must be an array")),
        }
    };
    let (add, drop) = (list("follow")?, list("unfollow")?);
    if add.len() + drop.len() > FOLLOW_MAX {
        return Err(format!("at most {FOLLOW_MAX} at a time"));
    }
    let me = NodeId::from(*signing_key(home)?.public_key());
    let mut node = Node::new(home.socket_from_env());
    let (mut followed, mut unfollowed) = (0, 0);
    for n in add.iter().filter(|n| **n != me) {
        if node.follow(*n, None).map_err(err)? {
            followed += 1;
        }
    }
    for n in &drop {
        if node.unfollow(*n).map_err(err)? {
            unfollowed += 1;
        }
    }
    Ok(serde_json::json!({ "followed": followed, "unfollowed": unfollowed }))
}

/// { nid, addr: "host:port" }: dial a peer found through a Door record (a phone or a desktop on the same network,
/// or any reachable node), so we sync with it directly, not only through the seed. Not persistent: the Door
/// records say again where it is.
fn connect(home: &Home, body: &[u8]) -> Res<serde_json::Value> {
    let v: serde_json::Value = serde_json::from_slice(body).map_err(err)?;
    let s = |k: &str| v[k].as_str().map(str::to_string).ok_or_else(|| format!("missing {k}"));
    let nid = NodeId::from_str(&s("nid")?).map_err(err)?;
    let addr = Address::from_str(&s("addr")?).map_err(err)?;
    let mut node = Node::new(home.socket_from_env());
    match node.connect(nid, addr, ConnectOptions { persistent: false, timeout: Duration::from_secs(15) }).map_err(err)? {
        ConnectResult::Connected => Ok(serde_json::json!({ "connected": true })),
        ConnectResult::Disconnected { reason } => Ok(serde_json::json!({ "connected": false, "reason": reason })),
    }
}

/// → { nid, listen: [addr], sessions: [{ nid, addr, connected }] }.
fn status(home: &Home) -> Res<serde_json::Value> {
    let me = NodeId::from(*signing_key(home)?.public_key());
    let node = Node::new(home.socket_from_env());
    let listen: Vec<String> = node.listen_addrs().map_err(err)?.iter().map(|a| a.to_string()).collect();
    let sessions: Vec<serde_json::Value> = node.sessions().map_err(err)?.iter()
        .map(|s| serde_json::json!({ "nid": s.nid.to_string(), "addr": s.addr.to_string(), "connected": s.is_connected() }))
        .collect();
    Ok(serde_json::json!({ "nid": me.to_string(), "listen": listen, "sessions": sessions }))
}

// ---- the loopback bridge ----

/// Binds 127.0.0.1:<random>, writes { port, token, nid, features } to RAD_HOME/bridge.json (app-private).
fn start_bridge(home: Home, nid: NodeId) -> Res<()> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(err)?;
    let port = listener.local_addr().map_err(err)?.port();
    let mut raw = [0u8; 24];
    getrandom::fill(&mut raw).map_err(err)?;
    let token: String = raw.iter().map(|b| format!("{b:02x}")).collect();
    let file = home.path().join(BRIDGE_FILE);
    let tmp: PathBuf = home.path().join(format!("{BRIDGE_FILE}.tmp"));
    std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&tmp)
        .and_then(|mut f| f.write_all(serde_json::json!({ "port": port, "token": token, "nid": nid.to_string(), "features": BRIDGE_FEATURES }).to_string().as_bytes()))
        .and_then(|()| std::fs::rename(&tmp, &file))
        .map_err(err)?;
    log::info!(target: "node", "bridge on 127.0.0.1:{port}");
    std::thread::Builder::new().name("ca-bridge".into()).spawn(move || {
        for stream in listener.incoming().flatten() {
            let (home, token) = (home.clone(), token.clone());
            // One request at a time keeps storage writes serial.
            if let Err(e) = catch_unwind(AssertUnwindSafe(|| serve(stream, &home, &token))) {
                log::error!(target: "node", "bridge request panicked: {e:?}");
            }
        }
    }).map_err(err)?;
    Ok(())
}

fn respond(mut s: &TcpStream, code: u16, body: serde_json::Value) {
    let body = body.to_string();
    let _ = write!(s, "HTTP/1.1 {code} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        if code == 200 { "OK" } else { "Error" }, body.len());
}

/// The JSON reply for a handler's result: { ok: true, …result } or { ok: false, error }.
fn reply_json(stream: &TcpStream, what: &str, r: Res<serde_json::Value>) {
    match r {
        Ok(mut v) => {
            if let Some(o) = v.as_object_mut() {
                o.insert("ok".into(), true.into());
            }
            respond(stream, 200, v)
        }
        Err(e) => {
            log::warn!(target: "node", "bridge {what}: {e}");
            respond(stream, 200, serde_json::json!({ "ok": false, "error": e }))
        }
    }
}

fn serve(stream: TcpStream, home: &Home, token: &str) {
    stream.set_read_timeout(Some(Duration::from_secs(10))).ok();
    let mut rd = BufReader::new(&stream);
    let mut line = String::new();
    if rd.read_line(&mut line).is_err() {
        return;
    }
    let mut len = 0usize;
    let mut auth = false;
    loop {
        let mut h = String::new();
        if rd.read_line(&mut h).is_err() || h.trim().is_empty() {
            break;
        }
        let (k, v) = h.split_once(':').unwrap_or((&h, ""));
        match k.trim().to_ascii_lowercase().as_str() {
            "content-length" => len = v.trim().parse().unwrap_or(0),
            "x-bridge-token" => auth = v.trim() == token,
            _ => {}
        }
    }
    if !auth {
        return respond(&stream, 403, serde_json::json!({ "ok": false, "error": "bad token" }));
    }
    let route = line.strip_prefix("POST /").and_then(|r| r.split([' ', '?']).next()).unwrap_or("");
    let max = if route == "append" { APPEND_MAX } else { SMALL_MAX };
    if !BRIDGE_FEATURES.contains(&route) {
        return respond(&stream, 404, serde_json::json!({ "ok": false, "error": format!("POST /{} only", BRIDGE_FEATURES.join(", /")) }));
    }
    if len > max || (len == 0 && route != "status") {
        return respond(&stream, 400, serde_json::json!({ "ok": false, "error": format!("body must be 1..={max} bytes") }));
    }
    let mut body = vec![0; len];
    if rd.read_exact(&mut body).is_err() {
        return respond(&stream, 400, serde_json::json!({ "ok": false, "error": "short body" }));
    }
    let r = match route {
        "append" => parse_append(&body).and_then(|req| append_commit(home, &req))
            .map(|(oid, unchanged)| serde_json::json!({ "oid": oid, "unchanged": unchanged })),
        "read" => read_file(home, &body),
        "fetch" => fetch_repo(home, &body),
        "announce" => announce(home, &body),
        "follow" => follow(home, &body),
        "connect" => connect(home, &body),
        _ => status(home),
    };
    reply_json(&stream, route, r)
}

// ---- JNI glue: net.cryptoanarchy.radicle.RadicleNative ----

fn jstr(env: &mut JNIEnv, s: &JString) -> Res<String> {
    env.get_string(s).map(Into::into).map_err(err)
}

fn reply(env: &mut JNIEnv, r: Res<String>) -> jstring {
    let s = r.unwrap_or_else(|e| {
        log::error!(target: "node", "{e}");
        format!("error: {e}")
    });
    env.new_string(s).map(|s| s.into_raw()).unwrap_or(std::ptr::null_mut())
}

/// Panics must not unwind across the JNI boundary.
fn guarded(f: impl FnOnce() -> Res<String>) -> Res<String> {
    init_logging();
    catch_unwind(AssertUnwindSafe(f)).unwrap_or_else(|_| Err("panicked (see logcat tag ca-radicle)".into()))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_net_cryptoanarchy_radicle_RadicleNative_init<'l>(
    mut env: JNIEnv<'l>, _: JClass<'l>,
    home: JString<'l>, alias: JString<'l>, config: JString<'l>, rid: JString<'l>, follow: JString<'l>, identity: JString<'l>,
) -> jstring {
    let r = (|| {
        let (h, a, c, r, f, i) = (jstr(&mut env, &home)?, jstr(&mut env, &alias)?, jstr(&mut env, &config)?, jstr(&mut env, &rid)?, jstr(&mut env, &follow)?, jstr(&mut env, &identity)?);
        guarded(|| init(&h, &a, &c, &r, &f, &i))
    })();
    reply(&mut env, r)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_net_cryptoanarchy_radicle_RadicleNative_run<'l>(
    mut env: JNIEnv<'l>, _: JClass<'l>, home: JString<'l>,
) -> jstring {
    let r = jstr(&mut env, &home).and_then(|h| guarded(|| run(&h)));
    reply(&mut env, r)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_net_cryptoanarchy_radicle_RadicleNative_stop<'l>(
    mut env: JNIEnv<'l>, _: JClass<'l>,
) -> jstring {
    let r = guarded(stop);
    reply(&mut env, r)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ME: &str = "z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT";

    #[test]
    fn pem_roundtrip() {
        let seed: [u8; 32] = core::array::from_fn(|i| i as u8 * 7);
        let mut der = PKCS8_ED25519_PREFIX.to_vec();
        der.extend_from_slice(&seed);
        let pem = format!("-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----\n", b64_encode(&der));
        assert_eq!(seed_from_pem(&pem).unwrap(), seed);
    }

    #[test]
    fn only_my_branches_and_their_files() {
        let me = NodeId::from_str(ME).unwrap();
        assert_eq!(branch_kind(&format!("refs/heads/ledger/persons/{ME}"), &me), Some(Branch::Ledger));
        assert_eq!(branch_kind(&format!("refs/heads/persons/{ME}"), &me), Some(Branch::Profile));
        for bad in ["refs/heads/ledger/persons/z6MkOther", "refs/heads/main", "refs/heads/demo-galt", "refs/heads/ledger/groups/x",
            &format!("refs/heads/ledger/persons/{ME}/x")] {
            assert_eq!(branch_kind(bad, &me), None, "{bad}");
        }
        for ok in ["events/2026-12/00000001-0123456789abcdef.json", "head.json"] {
            assert!(Branch::Ledger.path_ok(ok), "{ok}");
        }
        for bad in ["events/2026-12/0000001-0123456789abcdef.json", "events/2026-12/00000001-0123456789ABCDEF.json",
            "events/2026-1/00000001-0123456789abcdef.json", "events/2026-12/00000001-0123456789abcde.json",
            "events/2026-12/x/00000001-0123456789abcdef.json", "events/../head.json", "profile.json", "README.md", "events/2026-12/00000001-0123456789abcdef.txt"] {
            assert!(!Branch::Ledger.path_ok(bad), "{bad}");
        }
        assert!(Branch::Profile.path_ok("profile.json") && !Branch::Profile.path_ok("head.json"));
        // a GSP's branch: under its direction (or its group, made before), gsp.json only; never a demo one
        for ok in ["refs/heads/cryptoAnarchy-Goods/Agro-Food/Preservation/good_quince_jam", "refs/heads/cryptoAnarchy-Projects/Landscaping/prj_school_garden",
            "refs/heads/cryptoAnarchy-Services/Energy-Utilities/Power-Grid/svc_y"] {
            assert_eq!(branch_kind(ok, &me), Some(Branch::Gsp), "{ok}");
        }
        for bad in ["refs/heads/cryptoAnarchy-Goods/Agro-Food/Preservation/demo-good_x", "refs/heads/cryptoAnarchy-HashGraph/a/b/good_x",
            "refs/heads/cryptoAnarchy-Goods/good_x", "refs/heads/cryptoAnarchy-Goods/a/b/c/good_x", "refs/heads/cryptoAnarchy-Goods/../x/good_x",
            "refs/heads/cryptoAnarchy-Goods/A B/C/good_x", "refs/heads/cryptoAnarchy-Goods/A/C/Good_X", "refs/heads/cryptoAnarchy-Industry/Agro-Food/Crops"] {
            assert_eq!(branch_kind(bad, &me), None, "{bad}");
        }
        assert!(Branch::Gsp.path_ok("gsp.json") && !Branch::Gsp.path_ok("head.json") && Branch::Gsp.mutable("gsp.json"));
        let req = |r: &str, p: &str| AppendRequest { rid: "rad:zNEavLHkv46nHkbVnAk1asJNkMcb".into(), git_ref: r.into(),
            files: vec![(p.into(), b"{}".to_vec())], name: "n".into(), email: "e".into(), timestamp: 1, message: "m".into(), seed: ME.into() };
        assert!(check_append(&req(&format!("refs/heads/ledger/persons/{ME}"), "head.json"), &me).is_ok());
        assert!(check_append(&req(&format!("refs/heads/ledger/persons/{ME}"), "profile.json"), &me).is_err());
        assert!(check_append(&req("refs/heads/ledger/persons/z6MkOther", "head.json"), &me).is_err());
    }

    #[test]
    fn appends_are_additive() {
        let dir = std::env::temp_dir().join(format!("ca-ffi-tree-{}", std::process::id()));
        std::fs::remove_dir_all(&dir).ok();
        let raw = git2::Repository::init_bare(&dir).unwrap();
        let f = |p: &str, c: &str| (p.to_string(), c.as_bytes().to_vec());
        let e1 = "events/2026-12/00000001-0123456789abcdef.json";
        let e2 = "events/2026-12/00000002-fedcba9876543210.json";
        let t1 = append_tree(&raw, None, Branch::Ledger, &[f(e1, "one"), f("head.json", "h1")]).unwrap();
        let t2 = append_tree(&raw, Some(t1), Branch::Ledger, &[f(e2, "two"), f("head.json", "h2")]).unwrap();
        let tree = raw.find_tree(t2).unwrap();
        let text = |p: &str| String::from_utf8(raw.find_blob(tree.get_path(Path::new(p)).unwrap().id()).unwrap().content().to_vec()).unwrap();
        assert_eq!((text(e1).as_str(), text(e2).as_str(), text("head.json").as_str()), ("one", "two", "h2"));
        // the same event again: nothing changes; an event rewritten: refused
        assert_eq!(append_tree(&raw, Some(t2), Branch::Ledger, &[f(e1, "one"), f("head.json", "h2")]).unwrap(), t2);
        assert!(append_tree(&raw, Some(t2), Branch::Ledger, &[f(e1, "forged")]).is_err());
        // same tree as git's own index would write
        let mut idx = git2::Index::new().unwrap();
        for (p, c) in [(e1, "one"), (e2, "two"), ("head.json", "h2")] {
            let mut e = git2::IndexEntry {
                ctime: git2::IndexTime::new(0, 0), mtime: git2::IndexTime::new(0, 0), dev: 0, ino: 0, mode: 0o100644, uid: 0, gid: 0,
                file_size: c.len() as u32, id: raw.blob(c.as_bytes()).unwrap(), flags: 0, flags_extended: 0, path: p.as_bytes().to_vec(),
            };
            e.flags = p.len() as u16;
            idx.add(&e).unwrap();
        }
        assert_eq!(idx.write_tree_to(&raw).unwrap(), t2);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn lists() {
        let s = rid_scopes("rad:zNEavLHkv46nHkbVnAk1asJNkMcb, z2MHRZGtvjKb63fWWWNwUa3PMbr1Z@all,").unwrap();
        assert_eq!(s.iter().map(|(_, sc)| *sc == Scope::All).collect::<Vec<_>>(), [false, true]);
        assert!(rid_scopes("rad:nope").is_err());
        assert_eq!(nid_list(&format!(" {ME}, ,")).unwrap().len(), 1);
        assert!(nid_list("z6Mk-bad").is_err());
    }
}
