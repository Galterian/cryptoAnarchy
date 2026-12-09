extends Node
## On Android: runs the cryptoAnarchy node (bin/ca.mjs serve, on the demo HashGraph) inside the app with the CaNode
## plugin (nodejs-mobile), and announces its URL when it listens. Elsewhere, or without the plugin, a no-op: the
## desktop client talks to a `ca serve` started by hand (Api.gd).

signal node_url_ready(url: String)
signal node_log(line: String, is_err: bool)
signal node_exited(code: int)

const PORT := 7457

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
	# The node project ships in the AAR (assets/nodejs-project/, tools/android/stage-node.sh); CaNode extracts it
	# into filesDir on the first launch after each install.
	var rc: int = _plugin.startNode("mobile-entry.mjs", {"CA_HOME": home, "CA_PORT": str(PORT), "CA_DEVICE": "phone"})
	active = rc == 0
	print("[EmbeddedNode] startNode rc=%d" % rc)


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
