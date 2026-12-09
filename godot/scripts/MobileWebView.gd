extends Node
## On Android: once the embedded node listens, a full-screen WebView (CaWebView plugin) shows its web UI, the same
## web/index.html as the desktop browser. The Godot scene stays underneath. Elsewhere a no-op.

var _plugin: Object = null
var _status: Label = null


func _ready() -> void:
	if OS.get_name() != "Android":
		return
	if not Engine.has_singleton("CaWebView"):
		print("[MobileWebView] CaWebView plugin not available")
		return
	_plugin = Engine.get_singleton("CaWebView")
	_plugin.connect("page_loaded", func(url: String) -> void: print("[MobileWebView] loaded ", url))
	_plugin.connect("load_error", _on_load_error)
	var en := get_node_or_null("/root/EmbeddedNode")
	if en == null:
		return
	_show_status("Starting your cryptoAnarchy node…")
	en.node_url_ready.connect(_open)
	en.node_exited.connect(func(code: int) -> void: _show_status("The node stopped (code %d). Restart the app." % code))
	if en.node_url != "":
		_open(en.node_url)


func _open(url: String) -> void:
	print("[MobileWebView] opening ", url)
	_plugin.showFullScreen(url)


func _on_load_error(code: int, description: String) -> void:
	push_warning("[MobileWebView] load error %d: %s" % [code, description])


## A plain label over the Godot scene while the node boots (the WebView covers it once the page loads).
func _show_status(text: String) -> void:
	if _status == null:
		var layer := CanvasLayer.new()
		layer.layer = 100
		var bg := ColorRect.new()
		bg.color = Color(0.07, 0.07, 0.09)
		bg.set_anchors_preset(Control.PRESET_FULL_RECT)
		layer.add_child(bg)
		_status = Label.new()
		_status.set_anchors_preset(Control.PRESET_FULL_RECT)
		_status.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		_status.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		_status.add_theme_font_size_override("font_size", 36)
		layer.add_child(_status)
		add_child(layer)
	_status.text = text
