# cryptoAnarchy: notes for Claude

- **Barter first.** Nothing is traded in any currency. Holdings are vouchers (good, service, project effort, industry
  effort, infrastructure participation). The golden Lion is only a measure, shown in small brackets.
  `rules.trade.settlement = "barter"` is the default; `"lions"` is the paper money layer, kept for its oracles.
- **"8B"** = the Qwen3-8B LLM (chaosD6 setup), local `http://127.0.0.1:8096` first, else cryptoAnarchy's own OCI gate
  `https://ca.92-5-138-121.sslip.io/llm-big` (:8099). It
  only *proposes*; `src/assistant.mjs validate()` checks every proposal against the ledger. The 8B is optional
  everywhere: fall back to the matcher.
- Ignore the Prezi's Holochain part (only the first 15 slides count). The stack is Radicle + libp2p gossipsub + Nostr (kind 29518) + GunDB + HashGraph events + TMJ maps.
- The fold (`src/economy.mjs foldLedger`) is pure and deterministic. Every peer must compute the same state, so
  never read the wall clock, randomness or the network inside it. Keep `invariant(S).drift === 0`.
- Changing `src/{canonical,identity,events,gitstore,hashgraph-store,profiles}.mjs` or `tools/repos/*`: run
  `node tools/repo-sync.mjs`. Changing `tools/defs/*`: run `node tools/defs-sync.mjs`. Both are pinned byte-for-byte.
- Tests: `node tools/check-all.mjs` (plain `ok(cond, msg)` oracles, no framework). Add an oracle for every rule.
- Windows node 24 runs against the UNC path `//wsl.localhost/Ubuntu/home/galt/crypto-anarchy/...`. Run Radicle and
  WSL commands through a script file: `MSYS_NO_PATHCONV=1 wsl.exe -d Ubuntu -- bash /home/galt/crypto-anarchy/_wsl.sh`.
  Every `rad sync` takes `--seed z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT --replicas 1`; pushes need
  `SSH_AUTH_SOCK=$HOME/.ssh/agent.sock`.
- **chaosD6 stays unaffected.** cryptoAnarchy has its own crypto domains (`cryptoanarchy-oci/1`, `X-CA-Device`, the
  `cryptoanarchy-*/1` record domains), its own Nostr kind 29518, and its own OCI services, user, ports and Caddy site
  (`infra/oci/ca-services-deploy.sh`). Never edit chaosD6 files, units or keys on the VM.
- Branch names on Radicle are permanent. Demo / simulated people are published ONLY as `demo-<name>` branches in the 7
  non-core repos (user 2026-12-09; `tools/publish/demo-publish.mjs`, stable keys from the seed). Never publish them as
  `ledger/…` or `persons/…` branches, and never into the core repo. The demo includes this node's own person (galt):
  regenerate it with `node tools/simulate.mjs --me C:/Users/grozdevg/.local/share/cryptoanarchy --me-handle galt --out demo/demo-events.json`.
- Files use LF. Some tools on Windows write CRLF; normalise before string-replace edits.
