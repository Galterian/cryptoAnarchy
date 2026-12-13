extends Node
## On Android: runs the cryptoAnarchy node (bin/ca.mjs serve, on the demo HashGraph) inside the app with the CaNode
## plugin (nodejs-mobile), and announces its URL when it listens. Elsewhere, or without the plugin, a no-op: the
## desktop client talks to a `ca serve` started by hand (Api.gd).

signal node_url_ready(url: String)
signal node_log(line: String, is_err: bool)
signal node_exited(code: int)

const PORT := 7457
## The repos this phone's Radicle node seeds (scope followed: only the namespaces it follows) — tools/publish/rids.json,
## kept equal by tools/radicle-node-check.mjs: HashGraph, Profiles, the Infrastructure / Industry directions and the GSP
## repos (Goods, Services, Projects: the branches of my GSPs).
const RADICLE_RIDS := "rad:zNEavLHkv46nHkbVnAk1asJNkMcb,rad:z2MHRZGtvjKb63fWWWNwUa3PMbr1Z,rad:z3p9fB27nJHfxXRn9Hp26TzPz3YR6,rad:z3bWwFRtUgc9gqF8sSToBSvgPVwrX,rad:zeZDakqFXsngyTyBUTmhKvxcxrRh,rad:z1EoMMN17S5ozj38cQeLDiCnrTnq,rad:z4WV9sy7R3nmE1VdP1614RBBXdNCa"

## http://127.0.0.1:<port>/ once the node listens; "" before (and forever without the plugin).
var node_url := ""
var active := false

var _plugin: Object = null


func _ready() -> void:
	if OS.get_name() != "Android":
		return
	if not Engine.has_singleton("CaNode"):
		print("[EmbeddedNode] CaNode plugin not available")
		return
	_plugin = Engine.get_singleton("CaNode")
	_plugin.connect("node_ready", _on_node_ready)
	_plugin.connect("node_stdout", _on_node_stdout)
	_plugin.connect("node_stderr", _on_node_stderr)
	_plugin.connect("node_exit", _on_node_exit)
	var home := ProjectSettings.globalize_path("user://ca-home")
	DirAccess.make_dir_recursive_absolute(home)
	var env := {"CA_HOME": home, "CA_PORT": str(PORT), "CA_DEVICE": "phone"}
	env.merge(_start_radicle(home))
	# The node project ships in the AAR (assets/nodejs-project/, tools/android/stage-node.sh); CaNode extracts it
	# into filesDir on the first launch after each install.
	var rc: int = _plugin.startNode("mobile-entry.mjs", env)
	active = rc == 0
	print("[EmbeddedNode] startNode rc=%d" % rc)


## The phone as an active Radicle node (user 2026-12-10), the CaRadicle plugin: its key is this person's identity.pem,
## so its NID is their id. Started before the cryptoAnarchy node, which finds it through RAD_HOME/bridge.json and runs
## the bundled git (gitBin) to read what it replicated. → the env for the cryptoAnarchy node ({} without the plugin).
func _start_radicle(home: String) -> Dictionary:
	if not Engine.has_singleton("CaRadicle"):
		print("[EmbeddedNode] CaRadicle plugin not available: no Radicle node on this phone")
		return {}
	var rad: Object = Engine.get_singleton("CaRadicle")
	var nid: String = rad.start("cryptoanarchy-phone", RADICLE_RIDS, home.path_join("identity.pem"))
	if nid.begins_with("error:"):
		push_warning("[EmbeddedNode] Radicle node: %s" % nid)
		return {}
	print("[EmbeddedNode] Radicle node ", nid)
	return {"RAD_HOME": rad.home(), "PATH": "%s:%s" % [rad.gitBin(), OS.get_environment("PATH")]}


func _on_node_ready(port: int) -> void:
	node_url = "http://127.0.0.1:%d/" % port
	print("[EmbeddedNode] listening: ", node_url)
	node_url_ready.emit(node_url)


func _on_node_stdout(line: String) -> void:
	print("[node] ", line)
	node_log.emit(line, false)


func _on_node_stderr(line: String) -> void:
	push_warning("[node!] %s" % line)
	node_log.emit(line, true)


func _on_node_exit(code: int) -> void:
	print("[EmbeddedNode] node exited rc=%d" % code)
	active = false
	node_url = ""
	node_exited.emit(code)


func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_CLOSE_REQUEST and _plugin and active:
		_plugin.stopNode()
