# The HashGraph map from /api/map.tmj (src/tmj.mjs, schema cryptoanarchy-tmj-1): an orthogonal Tiled map in an
# equirectangular projection, x = (lon − origin_lon)·ppd, y = (origin_lat − lat)·ppd, with objectgroup layers
# heat / flows / events / pools / persons and flat properties. Everything is drawn in _draw(); pan with a left or
# middle drag, zoom with the wheel (about the cursor), click to pick the nearest object.
class_name HashMapView
extends Control

signal object_picked(obj: Dictionary)

const BG := Color("12161f")
const GRID := Color(1, 1, 1, 0.06)
const TYPE_COLORS := {
	"person_join": Color("7fd1ff"), "vouch": Color("9aa7ff"), "gsp_register": Color("f2c94c"), "attest": Color("c9a227"),
	"offer": Color("6fcf97"), "accept": Color("27ae60"), "wish": Color("bb6bd9"), "transfer": Color("f2994a"),
	"burn": Color("eb5757"), "exit": Color("eb5757"), "promise_fulfil": Color("56ccf2"), "rate": Color("828282"),
	"proposal": Color("ff7eb6"), "vote": Color("d17ba8"), "dispute": Color("ff5050"), "resolve": Color("ffffff"),
	"give": Color("f2994a"), "ring": Color("b388ff"), "ring_sign": Color("9b6dff"),
}
# flows: barter swaps, gifts, executed barter rings; trade/transfer only appear in a lions-settlement ledger
const FLOW_COLORS := {
	"barter": Color("4fb3a9"), "gift": Color("f2994a"), "ring": Color("b388ff"), "trade": Color("7f8ea3"), "transfer": Color("c9a227"),
}

var props := {}                 # map properties (origin_lat, origin_lon, px_per_degree, …)
var heat: Array = []            # { x, y, w, h, n, props }
var flows: Array = []           # { a: Vector2, b: Vector2, amount, at, props }
var events: Array = []          # { p: Vector2, type, at, props, name }
var pools: Array = []
var persons: Array = []
var times: PackedStringArray = []   # sorted unique `at` of events (for the time slider)
var until := ""                 # ISO time filter ("" = everything)
var show_layers := { "heat": true, "flows": true, "events": true, "pools": true, "persons": true }
var selected: Dictionary = {}

var zoom := 0.3
var offset := Vector2.ZERO
var _dragging := false
var _drag_moved := 0.0
var _max_heat := 1
var _max_flow := 1.0
var _need_fit := false


func load_tmj(map: Dictionary) -> void:
	props = _flat(map.get("properties", []))
	heat.clear(); flows.clear(); events.clear(); pools.clear(); persons.clear(); selected = {}
	var ts := {}
	for layer in map.get("layers", []):
		if layer.get("type", "") != "objectgroup":
			continue
		for o in layer.get("objects", []):
			var pr := _flat(o.get("properties", []))
			var base := Vector2(float(o.get("x", 0)), float(o.get("y", 0)))
			var item := { "props": pr, "name": str(o.get("name", "")), "type": str(o.get("type", "")), "at": str(pr.get("at", pr.get("seen_at", ""))), "p": base, "layer": layer.name }
			match str(layer.name):
				"heat":
					item.w = float(o.get("width", 0)); item.h = float(o.get("height", 0)); item.n = int(pr.get("events", 0))
					item.p = base + Vector2(item.w, item.h) / 2.0
					item.rect = Rect2(base, Vector2(item.w, item.h))
					heat.append(item)
				"flows":
					var poly: Array = o.get("polyline", [])
					if poly.size() >= 2:
						item.a = base + Vector2(float(poly[0].x), float(poly[0].y))
						item.b = base + Vector2(float(poly[-1].x), float(poly[-1].y))
						item.p = (item.a + item.b) / 2.0
						item.amount = float(pr.get("amount", 0))
						flows.append(item)
				"events":
					events.append(item)
					if item.at != "":
						ts[item.at] = true
				"pools":
					pools.append(item)
				"persons":
					persons.append(item)
	times = PackedStringArray(ts.keys())
	times.sort()
	_max_heat = 1
	for h in heat:
		_max_heat = maxi(_max_heat, int(h.n))
	_max_flow = 1.0
	for f in flows:
		_max_flow = maxf(_max_flow, float(f.amount))
	until = ""
	fit()


func fit() -> void:
	if size.x < 10.0 or size.y < 10.0:
		_need_fit = true   # not laid out yet: fit on the first real resize
		return
	_need_fit = false
	var r := Rect2()
	var first := true
	for arr in [persons, events, pools]:
		for it in arr:
			if first:
				r = Rect2(it.p, Vector2.ZERO); first = false
			else:
				r = r.expand(it.p)
	if first:
		zoom = 0.3; offset = Vector2(20, 20)
	else:
		r = r.grow(max(r.size.x, r.size.y) * 0.05 + 20.0)
		zoom = clampf(minf(size.x / maxf(r.size.x, 1.0), size.y / maxf(r.size.y, 1.0)), 0.005, 40.0)
		offset = size / 2.0 - r.get_center() * zoom
	queue_redraw()


func _notification(what: int) -> void:
	if what == NOTIFICATION_RESIZED and _need_fit:
		fit()


func set_until(iso: String) -> void:
	until = iso
	queue_redraw()


func to_screen(p: Vector2) -> Vector2:
	return offset + p * zoom


func to_map(s: Vector2) -> Vector2:
	return (s - offset) / zoom


func lat_lon_at(s: Vector2) -> Vector2:
	var m := to_map(s)
	var ppd := float(props.get("px_per_degree", 2000))
	return Vector2(float(props.get("origin_lat", 0)) - m.y / ppd, float(props.get("origin_lon", 0)) + m.x / ppd)


func _visible_at(at: String) -> bool:
	return until == "" or at == "" or at <= until


func _gui_input(ev: InputEvent) -> void:
	if ev is InputEventMouseButton:
		var mb := ev as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_WHEEL_UP or mb.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			if mb.pressed:
				var f := 1.2 if mb.button_index == MOUSE_BUTTON_WHEEL_UP else 1.0 / 1.2
				var before := to_map(mb.position)
				zoom = clamp(zoom * f, 0.005, 40.0)
				offset = mb.position - before * zoom
				queue_redraw()
			accept_event()
		elif mb.button_index == MOUSE_BUTTON_LEFT or mb.button_index == MOUSE_BUTTON_MIDDLE:
			if mb.pressed:
				_dragging = true; _drag_moved = 0.0
			else:
				_dragging = false
				if mb.button_index == MOUSE_BUTTON_LEFT and _drag_moved < 4.0:
					_pick(mb.position)
			accept_event()
	elif ev is InputEventMouseMotion and _dragging:
		var mm := ev as InputEventMouseMotion
		offset += mm.relative
		_drag_moved += mm.relative.length()
		queue_redraw()
		accept_event()


func _pick(s: Vector2) -> void:
	var best: Dictionary = {}
	var best_d := 14.0
	# markers win over the event dots under them: persons and pools get a few pixels of bonus
	var bonus := { "persons": 6.0, "pools": 6.0, "events": 0.0, "flows": -2.0 }
	for ln in ["persons", "pools", "events", "flows"]:
		if not show_layers[ln]:
			continue
		for it in get(ln):
			if (ln == "events" or ln == "flows") and not _visible_at(it.at):
				continue
			var d: float = to_screen(it.p).distance_to(s) - float(bonus[ln])
			if d < best_d:
				best_d = d; best = it
	if best.is_empty() and show_layers.heat:
		for h in heat:
			if h.rect.has_point(to_map(s)):
				best = h
				break
	selected = best
	queue_redraw()
	var ll := lat_lon_at(s)
	var out := best.duplicate() if not best.is_empty() else { "layer": "map", "name": "(nothing here)", "props": {} }
	out["click_lat_lon"] = "%.5f, %.5f" % [ll.x, ll.y]
	object_picked.emit(out)


func _draw() -> void:
	draw_rect(Rect2(Vector2.ZERO, size), BG)
	_draw_graticule()
	var font := get_theme_default_font()
	if show_layers.heat:
		for h in heat:
			var t := sqrt(float(h.n) / float(_max_heat))
			var r := Rect2(to_screen(h.rect.position), h.rect.size * zoom)
			draw_rect(r, Color(1.0, 0.45, 0.1, 0.08 + 0.45 * t))
	if show_layers.flows:
		for f in flows:
			if not _visible_at(f.at):
				continue
			var w := 0.6 + 2.5 * sqrt(float(f.amount) / _max_flow)
			var c: Color = FLOW_COLORS.get(f.type, Color("7f8ea3"))
			c.a = 0.45
			draw_line(to_screen(f.a), to_screen(f.b), c, w, true)
	if show_layers.events:
		var r := clampf(1.5 + zoom * 2.0, 1.5, 5.0)
		for e in events:
			if not _visible_at(e.at):
				continue
			var s := to_screen(e.p)
			if s.x < -10 or s.y < -10 or s.x > size.x + 10 or s.y > size.y + 10:
				continue
			draw_circle(s, r, TYPE_COLORS.get(e.type, Color.GRAY))
	if show_layers.pools:
		for p in pools:
			var s := to_screen(p.p)
			draw_rect(Rect2(s - Vector2(7, 7), Vector2(14, 14)), Color("e8b931"))
			draw_rect(Rect2(s - Vector2(7, 7), Vector2(14, 14)), Color.BLACK, false, 1.5)
			draw_string(font, s + Vector2(10, -6), p.name, HORIZONTAL_ALIGNMENT_LEFT, -1, 12, Color("f5d76e"))
			var bal := float(p.props.get("balance", 0)) / 100.0
			if bal != 0.0:   # a measure, secondary
				draw_string(font, s + Vector2(10, 7), "(≈ %s gL)" % _fmt(bal), HORIZONTAL_ALIGNMENT_LEFT, -1, 10, Color(0.6, 0.62, 0.68))
	if show_layers.persons:
		for p in persons:
			var s := to_screen(p.p)
			draw_circle(s, 5.0, Color("7fd1ff"))
			draw_arc(s, 5.0, 0, TAU, 16, Color.BLACK, 1.2)
			if zoom > 0.15:
				draw_string(font, s + Vector2(7, 4), p.name, HORIZONTAL_ALIGNMENT_LEFT, -1, 11, Color(0.85, 0.92, 1.0))
	if not selected.is_empty():
		draw_arc(to_screen(selected.p), 10.0, 0, TAU, 24, Color.WHITE, 2.0)
	if until != "":
		draw_string(font, Vector2(10, size.y - 10), "until " + until, HORIZONTAL_ALIGNMENT_LEFT, -1, 13, Color(1, 1, 1, 0.7))


func _draw_graticule() -> void:
	if props.is_empty() or zoom <= 0.0 or size.x < 2.0 or size.y < 2.0:
		return
	var ppd := maxf(float(props.get("px_per_degree", 2000)), 1.0)
	var lat0 := float(props.get("origin_lat", 0)); var lon0 := float(props.get("origin_lon", 0))
	var tl := lat_lon_at(Vector2.ZERO); var br := lat_lon_at(size)
	var step := 1.0 if ppd * zoom > 60.0 else 5.0
	if ppd * zoom > 1500.0:
		step = 0.1
	var font := get_theme_default_font()
	var lon := floorf(tl.y / step) * step
	var guard := 0
	while lon <= br.y and guard < 400:
		guard += 1
		var x := to_screen(Vector2((lon - lon0) * ppd, 0)).x
		draw_line(Vector2(x, 0), Vector2(x, size.y), GRID)
		draw_string(font, Vector2(x + 2, 12), "%.1f°E" % lon, HORIZONTAL_ALIGNMENT_LEFT, -1, 10, Color(1, 1, 1, 0.3))
		lon += step
	var lat := floorf(br.x / step) * step
	guard = 0
	while lat <= tl.x and guard < 400:
		guard += 1
		var y := to_screen(Vector2(0, (lat0 - lat) * ppd)).y
		draw_line(Vector2(0, y), Vector2(size.x, y), GRID)
		draw_string(font, Vector2(2, y - 2), "%.1f°N" % lat, HORIZONTAL_ALIGNMENT_LEFT, -1, 10, Color(1, 1, 1, 0.3))
		lat += step


static func _flat(arr: Array) -> Dictionary:
	var d := {}
	for p in arr:
		d[str(p.get("name", ""))] = p.get("value")
	return d


## JSON numbers arrive as floats: show whole ones without the .0
static func fmt_value(v: Variant) -> String:
	if v is float and is_finite(v) and v == floorf(v) and absf(v) < 1e15:
		return str(int(v))
	return str(v)


static func _fmt(v: float) -> String:
	if absf(v) >= 1000000.0:
		return "%.1fM" % (v / 1000000.0)
	if absf(v) >= 1000.0:
		return "%.1fk" % (v / 1000.0)
	return "%.0f" % v
