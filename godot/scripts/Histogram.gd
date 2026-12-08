# Bar chart of /api/histogram buckets ({ bucket, total, volume, types }) — "a histogram of the transactions".
# Mode "total" stacks the event types, mode "volume" shows the measured value of what changed hands (barter, rings,
# gifts) in gL — a measure only, nothing is paid in Lions.
class_name HistogramChart
extends Control

var buckets: Array = []
var mode := "total"
var hover := -1

const STACK_ORDER := ["accept", "ring_sign", "ring", "give", "offer", "gsp_register", "attest", "rate", "wish", "vote", "proposal", "person_join", "vouch"]


func set_buckets(b: Array) -> void:
	buckets = b
	queue_redraw()


## Offline fallback: bucket the TMJ "events" objects by ISO week.
static func from_events(events: Array) -> Array:
	var m := {}
	for e in events:
		var at: String = e.at
		if at.length() < 10:
			continue
		var k := _week_of(at.substr(0, 10))
		if not m.has(k):
			m[k] = { "bucket": k, "total": 0, "volume": 0, "types": {} }
		var b: Dictionary = m[k]
		b.total += 1
		b.types[e.type] = int(b.types.get(e.type, 0)) + 1
		if e.type in ["accept", "transfer", "exit", "give", "ring_sign"]:
			b.volume += int(float(e.props.get("amount", 0)))
	var keys := m.keys()
	keys.sort()
	var out := []
	for k in keys:
		out.append(m[k])
	return out


static func _week_of(day: String) -> String:
	var t := Time.get_unix_time_from_datetime_string(day + "T00:00:00")
	var wd: int = Time.get_datetime_dict_from_unix_time(t).weekday   # 0 = Sunday
	t -= ((wd + 6) % 7) * 86400
	return Time.get_datetime_string_from_unix_time(t).substr(0, 10)


func _gui_input(ev: InputEvent) -> void:
	if ev is InputEventMouseMotion:
		var n := buckets.size()
		var i := int((ev as InputEventMouseMotion).position.x / max(size.x / max(n, 1), 1.0)) if n else -1
		if i != hover:
			hover = i if i < n else -1
			queue_redraw()
	elif ev is InputEventMouseButton and (ev as InputEventMouseButton).pressed and (ev as InputEventMouseButton).button_index == MOUSE_BUTTON_LEFT:
		mode = "volume" if mode == "total" else "total"
		queue_redraw()


func _draw() -> void:
	draw_rect(Rect2(Vector2.ZERO, size), Color("161b25"))
	var font := get_theme_default_font()
	var n := buckets.size()
	if n == 0:
		draw_string(font, Vector2(10, 24), "no data", HORIZONTAL_ALIGNMENT_LEFT, -1, 14, Color.GRAY)
		return
	var top := 28.0
	var bottom := 22.0
	var h := size.y - top - bottom
	var mx := 1.0
	for b in buckets:
		mx = maxf(mx, float(b.total if mode == "total" else b.volume))
	var bw := size.x / n
	for i in n:
		var b: Dictionary = buckets[i]
		var x := i * bw
		if mode == "total":
			var y := top + h
			var types: Dictionary = b.types
			var keys: Array = STACK_ORDER.filter(func(t): return types.has(t))
			for t in types.keys():
				if not keys.has(t):
					keys.append(t)
			for t in keys:
				var bh := h * float(types[t]) / mx
				var c: Color = HashMapView.TYPE_COLORS.get(t, Color.GRAY)
				draw_rect(Rect2(x + 1, y - bh, maxf(bw - 2, 1), bh), c)
				y -= bh
		else:
			var bh2 := h * float(b.volume) / mx
			draw_rect(Rect2(x + 1, top + h - bh2, maxf(bw - 2, 1), bh2), Color("e8b931"))
		if i == hover:
			draw_rect(Rect2(x, top, bw, h), Color(1, 1, 1, 0.08))
	draw_string(font, Vector2(4, size.y - 6), str(buckets[0].bucket), HORIZONTAL_ALIGNMENT_LEFT, -1, 11, Color.GRAY)
	draw_string(font, Vector2(size.x - 80, size.y - 6), str(buckets[-1].bucket), HORIZONTAL_ALIGNMENT_LEFT, -1, 11, Color.GRAY)
	var title := "events per bucket (click: volume)" if mode == "total" else "measured value exchanged, gL (click: events)"
	var label := title
	if hover >= 0 and hover < n:
		var hb: Dictionary = buckets[hover]
		label = "%s — %d events  (≈ %.2f gL exchanged)" % [hb.bucket, int(hb.total), float(hb.volume) / 100.0]
	draw_string(font, Vector2(6, 18), label, HORIZONTAL_ALIGNMENT_LEFT, -1, 13, Color(1, 1, 1, 0.85))
	draw_string(font, Vector2(size.x - 120, 18), "max %s" % (str(int(mx)) if mode == "total" else "≈ %.0f gL" % (mx / 100.0)), HORIZONTAL_ALIGNMENT_LEFT, -1, 11, Color.GRAY)
