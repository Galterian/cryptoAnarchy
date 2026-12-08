# cryptoAnarchy client: the HashGraph map (TMJ) on the left; wallet / market / barter rings / proposals / histogram /
# state on the right. Talks to a local node (`ca serve`, default http://127.0.0.1:7457); when it is unreachable it opens
# the bundled res://sample/hashgraph-map.tmj read-only and derives the histogram from the map's events layer.
# Nothing is traded in a currency: every holding is a voucher (Good, Service, project / industry effort, infrastructure
# participation) and trades are barters, rings or gifts. The golden Lion is only a measure, always shown second and
# small: "Honey jar ×2  (≈ 24.00 gL)".
extends Control

const SAMPLE := "res://sample/hashgraph-map.tmj"
const SETTINGS := "user://settings.cfg"
const DIM := "#8a93a6"

var api: Api
var map_view: HashMapView
var histo: HistogramChart
var url_edit: LineEdit
var status: Label
var tabs: TabContainer
var inspect: RichTextLabel
var wallet: RichTextLabel
var state_txt: RichTextLabel
var market_box: VBoxContainer
var rings_box: VBoxContainer
var proposals_box: VBoxContainer
var comment_edit: LineEdit
var slider: HSlider
var time_label: Label
var by_opt: OptionButton
var play_timer: Timer
var online := false
var demo := false
var my_id := ""
var my_holdings: Array = []     # wallet.holdings from /api/me — what I can give in a barter


func _ready() -> void:
	api = Api.new()
	add_child(api)
	var cfg := ConfigFile.new()
	if cfg.load(SETTINGS) == OK:
		api.base_url = str(cfg.get_value("node", "url", api.base_url))
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--api="):
			api.base_url = a.substr(6)
	_build_ui()
	reload()


## "(≈ 24.00 gL)" — the measure, never money.
static func gl(minor: Variant) -> String:
	if minor == null:
		return ""
	return "(≈ %.2f gL)" % (float(minor) / 100.0)


static func small(text: String) -> String:
	return "[font_size=12][color=%s]%s[/color][/font_size]" % [DIM, text]


# ---- layout -------------------------------------------------------------------------------------------------------

func _build_ui() -> void:
	set_anchors_preset(Control.PRESET_FULL_RECT)
	var bg := ColorRect.new()
	bg.color = Color("0e1117")
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(bg)
	var root := VBoxContainer.new()
	root.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(root)

	var top := HBoxContainer.new()
	root.add_child(top)
	var title := Label.new()
	title.text = "  cryptoAnarchy  ·  voucher HashGraph  "
	title.add_theme_color_override("font_color", Color("e8b931"))
	top.add_child(title)
	url_edit = LineEdit.new()
	url_edit.text = api.base_url
	url_edit.custom_minimum_size = Vector2(260, 0)
	url_edit.text_submitted.connect(func(_t): reload())
	top.add_child(url_edit)
	var rb := Button.new()
	rb.text = "Reload"
	rb.pressed.connect(reload)
	top.add_child(rb)
	var fb := Button.new()
	fb.text = "Fit"
	fb.pressed.connect(func(): map_view.fit())
	top.add_child(fb)
	status = Label.new()
	status.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	status.clip_text = true
	top.add_child(status)

	var split := HSplitContainer.new()
	split.size_flags_vertical = Control.SIZE_EXPAND_FILL
	root.add_child(split)

	var left := VBoxContainer.new()
	left.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	split.add_child(left)
	map_view = HashMapView.new()
	map_view.size_flags_vertical = Control.SIZE_EXPAND_FILL
	map_view.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	map_view.clip_contents = true
	map_view.mouse_filter = Control.MOUSE_FILTER_STOP
	map_view.object_picked.connect(_on_picked)
	left.add_child(map_view)

	var bar := HBoxContainer.new()
	left.add_child(bar)
	for ln in ["heat", "flows", "events", "pools", "persons"]:
		var cb := CheckBox.new()
		cb.text = ln
		cb.button_pressed = true
		cb.toggled.connect(func(on: bool): _toggle_layer(ln, on))
		bar.add_child(cb)
	var play := Button.new()
	play.text = "▶"
	play.tooltip_text = "replay the HashGraph in time"
	play.pressed.connect(_toggle_play)
	bar.add_child(play)
	slider = HSlider.new()
	slider.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	slider.min_value = 0
	slider.max_value = 1000
	slider.value = 1000
	slider.value_changed.connect(_on_time)
	bar.add_child(slider)
	time_label = Label.new()
	time_label.custom_minimum_size = Vector2(170, 0)
	time_label.text = "all time"
	bar.add_child(time_label)
	var legend := RichTextLabel.new()
	legend.bbcode_enabled = true
	legend.fit_content = true
	legend.custom_minimum_size = Vector2(0, 22)
	var parts := []
	for k in HashMapView.FLOW_COLORS.keys():
		parts.append("[color=#%s]━ %s[/color]" % [HashMapView.FLOW_COLORS[k].to_html(false), k])
	legend.text = "flows:  " + "   ".join(parts)
	left.add_child(legend)
	play_timer = Timer.new()
	play_timer.wait_time = 0.05
	play_timer.timeout.connect(_on_play_tick)
	add_child(play_timer)

	tabs = TabContainer.new()
	tabs.custom_minimum_size = Vector2(460, 0)
	split.add_child(tabs)
	inspect = _rich("Inspect")
	inspect.text = "Click something on the map."
	wallet = _rich("Wallet")
	wallet.meta_clicked.connect(_on_wallet_meta)
	market_box = _scroll_box("Market")
	rings_box = _scroll_box("Barter rings")
	var pv := VBoxContainer.new()
	pv.name = "Proposals"
	tabs.add_child(pv)
	comment_edit = LineEdit.new()
	comment_edit.placeholder_text = "comment (required for a minus vote)"
	pv.add_child(comment_edit)
	var ps := ScrollContainer.new()
	ps.size_flags_vertical = Control.SIZE_EXPAND_FILL
	pv.add_child(ps)
	proposals_box = VBoxContainer.new()
	proposals_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	ps.add_child(proposals_box)
	var hv := VBoxContainer.new()
	hv.name = "Histogram"
	tabs.add_child(hv)
	by_opt = OptionButton.new()
	for b in ["day", "week", "month"]:
		by_opt.add_item(b)
	by_opt.select(1)
	by_opt.item_selected.connect(func(_i): _load_histogram())
	hv.add_child(by_opt)
	histo = HistogramChart.new()
	histo.size_flags_vertical = Control.SIZE_EXPAND_FILL
	histo.custom_minimum_size = Vector2(0, 300)
	hv.add_child(histo)
	state_txt = _rich("State")


func _toggle_layer(ln: String, on: bool) -> void:
	map_view.show_layers[ln] = on
	map_view.queue_redraw()


func _rich(tab_name: String) -> RichTextLabel:
	var r := RichTextLabel.new()
	r.name = tab_name
	r.bbcode_enabled = true
	r.selection_enabled = true
	r.scroll_active = true
	tabs.add_child(r)
	return r


func _scroll_box(tab_name: String) -> VBoxContainer:
	var s := ScrollContainer.new()
	s.name = tab_name
	tabs.add_child(s)
	var v := VBoxContainer.new()
	v.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	s.add_child(v)
	return v


func _row_text(bb: String) -> RichTextLabel:
	var l := RichTextLabel.new()
	l.bbcode_enabled = true
	l.fit_content = true
	l.scroll_active = false
	l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	l.text = bb
	return l


# ---- data ---------------------------------------------------------------------------------------------------------

func reload() -> void:
	api.base_url = url_edit.text.strip_edges()
	var cfg := ConfigFile.new()
	cfg.set_value("node", "url", api.base_url)
	cfg.save(SETTINGS)
	status.text = "connecting to %s …" % api.base_url
	var me: Variant = await api.get_json("/api/me")
	online = me is Dictionary
	if not online:
		_load_offline()
		return
	my_id = str(me.get("id", ""))
	demo = bool(me.get("demo", false))
	_show_wallet(me)
	var tmj: Variant = await api.get_json("/api/map.tmj")
	if tmj is Dictionary:
		map_view.load_tmj(tmj)
		_reset_time()
	var st: Variant = await api.get_json("/api/state")
	if st is Dictionary:
		_show_state(st)
	await _load_market()
	await _load_rings()
	await _load_proposals()
	await _load_histogram()
	status.text = "%s · %s · %d map events · as %s" % ["demo (read-only)" if demo else "online", api.base_url, map_view.events.size(), my_id.substr(0, 16)]


func _load_offline() -> void:
	var why := api.last_error
	if not FileAccess.file_exists(SAMPLE):
		status.text = "offline (%s) and no sample map" % why
		return
	var map: Variant = JSON.parse_string(FileAccess.get_file_as_string(SAMPLE))
	if not map is Dictionary:
		status.text = "offline (%s); sample map unreadable" % why
		return
	map_view.load_tmj(map)
	_reset_time()
	histo.set_buckets(HistogramChart.from_events(map_view.events))
	wallet.text = "[i]offline — start a node with [code]node bin/ca.mjs serve[/code] (or [code]serve --demo demo/demo-events.json[/code]) and press Reload.[/i]"
	for box in [market_box, rings_box, proposals_box]:
		_clear(box)
		var l := Label.new()
		l.text = "offline: barter, rings and voting need a running node"
		box.add_child(l)
	var lines := ["[b]sample map[/b] (read-only)"]
	for k in map_view.props.keys():
		lines.append("%s: %s" % [k, HashMapView.fmt_value(map_view.props[k])])
	lines.append("pools: %d · persons: %d · events: %d · flows: %d" % [map_view.pools.size(), map_view.persons.size(), map_view.events.size(), map_view.flows.size()])
	state_txt.text = "\n".join(lines)
	status.text = "offline (%s) · showing %s" % [why, SAMPLE]


## What I would hand over for `want` × units, from my own vouchers — or null if I do not hold enough.
func _give_for(want: Array, units: int) -> Variant:
	var give := []
	for w in want:
		var need := int(w.units) * units
		for h in my_holdings:
			if need <= 0:
				break
			if str(h.def) != str(w.def):
				continue
			var take := mini(need, int(h.units))
			if take > 0:
				give.append({ "holding": str(h.id), "units": take })
				need -= take
		if need > 0:
			return null
	return give


func _load_market() -> void:
	_clear(market_box)
	var m: Variant = await api.get_json("/api/market")
	if not m is Dictionary:
		return
	var offers: Array = m.get("offers", [])
	offers.sort_custom(func(a, b): return str(a.get("at", "")) > str(b.get("at", "")))
	var head := Label.new()
	head.text = "%d open offers · %d wishes" % [offers.size(), (m.get("wishes", []) as Array).size()]
	market_box.add_child(head)
	for o in offers.slice(0, 150):
		var row := HBoxContainer.new()
		var title := "%s ×%s" % [str(o.get("title", o.get("def", ""))), HashMapView.fmt_value(o.get("units_left", o.get("units", 0)))]
		var val: Variant = o.get("value") if o.get("value") != null else o.get("price")
		var want: Array = o.get("want") if o.get("want") is Array else []
		var deal := ""
		if not want.is_empty():
			var ws := []
			for w in want:
				ws.append("%s ×%s" % [str(w.def), HashMapView.fmt_value(w.units)])
			deal = "⇄ wants " + ", ".join(ws)
		elif o.get("gift", false) or int(o.get("price", 0)) == 0:
			deal = "🎁 gift"
		else:
			deal = "⇄ open to barter"
		row.add_child(_row_text("[b]%s[/b]  %s\n%s · %s" % [title, small(gl(val)), deal, str(o.get("seller_name", ""))]))
		var b := Button.new()
		var oid := str(o.id)
		var give: Variant = _give_for(want, 1) if not want.is_empty() else []
		b.text = "Barter 1" if not want.is_empty() else "Take 1"
		b.disabled = demo or str(o.get("seller", "")) == my_id or give == null
		b.tooltip_text = "you hold none of what the seller wants" if give == null else ("give: %s" % JSON.stringify(give) if not want.is_empty() else "accept the gift")
		var body := { "offer": oid, "units": 1 }
		if not want.is_empty() and give != null:
			body["give"] = give
		b.pressed.connect(func(): _act("accept", body, oid))
		row.add_child(b)
		market_box.add_child(row)
		market_box.add_child(HSeparator.new())


func _load_rings() -> void:
	_clear(rings_box)
	var r: Variant = await api.get_json("/api/barter?for=%s&limit=20" % my_id.uri_encode())
	if not r is Dictionary:
		var l0 := Label.new()
		l0.text = "barter rings unavailable: %s" % api.last_error
		rings_box.add_child(l0)
		return
	rings_box.add_child(_row_text("[b]Open rings[/b] %s" % small("— every party signs; the last signature swaps all vouchers at once, or nothing")))
	var open_n := 0
	for ring in r.get("open", []):
		var parties: Array = ring.get("parties", [])
		var signed: Array = ring.get("signed", [])
		var row := HBoxContainer.new()
		row.add_child(_row_text("%s\n%s" % [_legs_text(ring.get("legs", [])), small("signed %d / %d · expires %s" % [signed.size(), parties.size(), str(ring.get("expires_at", "")).substr(0, 10)])]))
		if parties.has(my_id):
			var b := Button.new()
			var rid := str(ring.id)
			b.text = "Signed" if signed.has(my_id) else "Sign"
			b.disabled = demo or signed.has(my_id)
			b.pressed.connect(func(): _act("ring_sign", { "ring": rid }, rid))
			row.add_child(b)
		rings_box.add_child(row)
		rings_box.add_child(HSeparator.new())
		open_n += 1
	if open_n == 0:
		rings_box.add_child(_row_text(small("none open")))
	var found: Array = r.get("rings", [])
	var scope := "with me"
	if found.is_empty():
		# none closes through me: show what closes among the others (joining one takes a matching wish)
		var all: Variant = await api.get_json("/api/barter?limit=20")
		if all is Dictionary:
			found = all.get("rings", [])
			scope = "among others — none closes through me yet"
	rings_box.add_child(_row_text("\n[b]Rings the matcher found[/b] %s" % small("(%s; wishes × what others hold)" % scope)))
	if found.is_empty():
		rings_box.add_child(_row_text(small("no ring closes right now — add wishes")))
	for ring in found:
		var row := HBoxContainer.new()
		var meta := "%d parties · %s · imbalance %d%%%s" % [(ring.get("parties", []) as Array).size(), "fair" if ring.get("fair", false) else "unbalanced", roundi(100.0 * float(ring.get("imbalance", 0))),
			" · %.0f km" % float(ring.km) if ring.get("km") != null else ""]
		var bal := []
		for x in ring.get("balance", []):
			bal.append("%s gives %s gets %s" % [_short(str(x.party), ring), gl(x.gives), gl(x.gets)])
		row.add_child(_row_text("%s\n%s\n%s" % [_legs_text(ring.get("legs", []), ring), small(meta), small("; ".join(bal))]))
		var b := Button.new()
		b.text = "Propose ring"
		b.disabled = demo or ring.get("body") == null
		var body: Dictionary = ring.get("body", {}) if ring.get("body") is Dictionary else {}
		b.pressed.connect(func(): _act("ring", body, ""))
		row.add_child(b)
		rings_box.add_child(row)
		rings_box.add_child(HSeparator.new())


func _short(id: String, ring: Variant = null) -> String:
	if id == my_id:
		return "me"
	if ring is Dictionary:
		var ps: Array = ring.get("parties", [])
		var ns: Array = ring.get("names", [])
		var i := ps.find(id)
		if i >= 0 and i < ns.size():
			return str(ns[i])
	return id.substr(0, 10)


func _legs_text(legs: Array, ring: Variant = null) -> String:
	var out := []
	for l in legs:
		out.append("%s → %s: %s ×%s %s" % [_short(str(l.from), ring), _short(str(l.to), ring), str(l.def), HashMapView.fmt_value(l.units), small(gl(l.get("value")))])
	return "\n".join(out)


func _load_proposals() -> void:
	_clear(proposals_box)
	var ps: Variant = await api.get_json("/api/proposals")
	if not ps is Array:
		return
	if (ps as Array).is_empty():
		var l0 := Label.new()
		l0.text = "no proposals"
		proposals_box.add_child(l0)
	for p in ps:
		var body: Dictionary = p.get("body", {})
		var live: Dictionary = p.get("live", {})
		var l := Label.new()
		l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		l.text = "[%s] %s — %s\n%s votes · mean %s · %s%% positive · %s · closes %s" % [str(p.kind), str(body.get("title", body.get("text", ""))), str(p.status),
			HashMapView.fmt_value(live.get("n", 0)), HashMapView.fmt_value(live.get("mean", 0)), str(live.get("positive_pct", 0)), str(live.get("verdict", "")), str(p.get("closes_at", "")).substr(0, 10)]
		proposals_box.add_child(l)
		if str(p.status) == "open":
			var row := HBoxContainer.new()
			var pid := str(p.id)
			for v in [-6, -3, -1, 1, 3, 6]:
				var b := Button.new()
				b.text = ("%+d" % v)
				var value: int = v
				b.pressed.connect(func(): _vote(pid, value))
				b.disabled = demo or str(p.get("author", "")) == my_id
				row.add_child(b)
			proposals_box.add_child(row)
		proposals_box.add_child(HSeparator.new())


func _load_histogram() -> void:
	if not online:
		return
	var h: Variant = await api.get_json("/api/histogram?by=" + by_opt.get_item_text(by_opt.selected))
	if h is Dictionary:
		histo.set_buckets(h.get("buckets", []))


func _vote(pid: String, value: int) -> void:
	var c := comment_edit.text.strip_edges()
	if value < 0 and c == "":
		status.text = "a minus vote needs a comment"
		return
	await _act("vote", { "proposal": pid, "value": value, "comment": c }, "")


func _act(type: String, body: Dictionary, other_parent: String) -> void:
	var req := { "type": type, "body": body }
	if other_parent != "":
		req["other_parent"] = other_parent
	var r: Variant = await api.post_json("/api/act", req)
	if r == null:
		status.text = "%s failed: %s" % [type, api.last_error]
		return
	var why := ""
	if r is Dictionary and not r.get("applied", true):
		why = " — but the ledger rejected it: %s" % str(r.get("why", ""))
	status.text = "%s signed and appended%s" % [type, why]
	await reload()


# ---- views --------------------------------------------------------------------------------------------------------

func _show_wallet(me: Dictionary) -> void:
	var w: Dictionary = me.get("wallet", {})
	my_holdings = w.get("holdings", []) if w.get("holdings") is Array else []
	var prof: Variant = me.get("profile")
	var lines := []
	lines.append("[b]%s[/b]  %s" % [str(prof.get("handle", "")) if prof is Dictionary else "(no profile — ca profile --handle …)", small(str(me.get("id", "")))])
	lines.append("region %s · start pack %s · vouched by %d" % [str(w.get("region")) if w.get("region") != null else "—", "received" if w.get("start_paid") != null else "not yet", (w.get("vouchers", []) as Array).size()])
	var r: Variant = w.get("ratings")
	if r is Dictionary:
		lines.append("rating score %s · voting power %s" % [HashMapView.fmt_value(r.get("score", "—")), HashMapView.fmt_value(r.get("voting_power", "—"))])
	lines.append("\n[b]my vouchers[/b]  %s" % small("measured value %s" % gl(w.get("measured_value", 0))))
	if my_holdings.is_empty():
		lines.append(small("  none yet — register a Good, Service or effort, or receive a gift"))
	for h in my_holdings.slice(0, 60):
		var state := ""
		if str(h.get("gsp", "")) == "good" and not h.get("minted", false):
			state = small("  · awaiting attests")
		elif h.get("deliver_by") != null:
			state = small("  · promised by %s" % str(h.deliver_by).substr(0, 10))
		var each: Variant = h.get("value")
		lines.append("  %s ×%s  %s%s  [url=qr:%s]QR[/url]" % [str(h.name), HashMapView.fmt_value(h.units), small(gl(float(each) * float(h.units)) if each != null else ""), state, str(h.id)])
	var debts: Array = w.get("debts", [])
	if not debts.is_empty():
		lines.append("\n[color=#eb5757][b]owed to the pool[/b][/color]")
		for d in debts:
			lines.append("  to %s  %s" % [str(d.pool), small(gl(d.amount))])
	var sug: Variant = me.get("suggestions")
	if sug is Array and not (sug as Array).is_empty():
		lines.append("\n[b]suggestions[/b]  %s" % small("offers that match my wishes"))
		for s in (sug as Array).slice(0, 10):
			var how := str(s.get("pay_with", ""))
			var gives := []
			for g in s.get("give", []):
				gives.append("%s ×%s" % [str(g.def), HashMapView.fmt_value(g.units)])
			var km: Variant = s.get("distance_km")
			lines.append("  %s ×%s from %s — %s%s  %s" % [str(s.get("wish", "")), HashMapView.fmt_value(s.get("units", 1)), str(s.get("seller", "")).substr(0, 10),
				"barter: give " + ", ".join(gives) if how == "barter" else how, " · %.0f km" % float(km) if km != null else "", small(gl(s.get("value")))])
	wallet.text = "\n".join(lines)


# ---- voucher QR cards (GET /api/voucher/<holding> + qr.svg): show, copy the text to share ----------------------------

func _on_wallet_meta(meta: Variant) -> void:
	var m := str(meta)
	if m.begins_with("qr:"):
		_show_qr(m.substr(3))


func _show_qr(holding: String) -> void:
	var card: Variant = await api.get_json("/api/voucher/%s" % holding.uri_encode())
	var svg: Variant = await api.get_text("/api/voucher/%s/qr.svg" % holding.uri_encode())
	if not (card is Dictionary) or not (svg is String):
		status.text = "QR: %s" % api.last_error
		return
	var img := Image.new()
	if img.load_svg_from_string(svg, 2.0) != OK:
		status.text = "QR: could not render the SVG"
		return
	var c: Dictionary = card.get("card", {})
	var dlg := AcceptDialog.new()
	dlg.title = "%s ×%s" % [str(c.get("name", "")), HashMapView.fmt_value(c.get("units", 0))]
	dlg.ok_button_text = "Close"
	var box := VBoxContainer.new()
	var tex := TextureRect.new()
	tex.texture = ImageTexture.create_from_image(img)
	tex.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	tex.custom_minimum_size = Vector2(360, 360)
	tex.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	tex.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	box.add_child(tex)
	var info := Label.new()
	info.text = "%s · %s · signed by %s… · %s" % [str(c.get("voucher", "")), str(c.get("def", "")), str(c.get("by", "")).substr(0, 14), gl(float(c.get("value", 0) if c.get("value") != null else 0) * float(c.get("units", 0)))]
	box.add_child(info)
	var uri := LineEdit.new()
	uri.text = str(card.get("uri", ""))
	uri.editable = false
	box.add_child(uri)
	var copy := Button.new()
	copy.text = "Copy the voucher text"
	copy.pressed.connect(func() -> void:
		DisplayServer.clipboard_set(uri.text)
		copy.text = "copied")
	box.add_child(copy)
	dlg.add_child(box)
	dlg.confirmed.connect(dlg.queue_free)
	dlg.canceled.connect(dlg.queue_free)
	add_child(dlg)
	dlg.popup_centered()


func _show_state(st: Dictionary) -> void:
	var lines := ["[b]ledger[/b] as of %s" % str(st.get("as_of", ""))]
	lines.append("persons %s · members %s · events %s · trades %s · open offers %s" % [HashMapView.fmt_value(st.get("persons")), HashMapView.fmt_value(st.get("members")), HashMapView.fmt_value(st.get("events")), HashMapView.fmt_value(st.get("trades")), HashMapView.fmt_value(st.get("open_offers"))])
	var inv: Dictionary = st.get("invariant", {})
	var drift := int(inv.get("drift", 0))
	lines.append("settlement: [b]%s[/b] · measured value of all vouchers %s" % [str(inv.get("settlement", "barter")), small(gl(inv.get("measured_value", inv.get("backing", 0))))])
	lines.append("ledger invariant drift %s" % ("[color=#6fcf97]0 ✓[/color]" if drift == 0 else "[color=#eb5757]%d[/color]" % drift))
	lines.append("\n[b]pools[/b] %s" % small("(common pool vouchers, measured)"))
	var pools: Dictionary = st.get("pools", {})
	for k in pools.keys():
		lines.append("  %s  %s" % [k, small(gl(pools[k]))])
	lines.append("\n[b]totals[/b] %s" % small("(measures)"))
	var t: Dictionary = st.get("totals", {})
	for k in t.keys():
		lines.append("  %s  %s" % [k, small(gl(t[k]))])
	var rej: Array = st.get("rejected", [])
	if not rej.is_empty():
		lines.append("\n[b]last rejected events[/b]")
		for r in rej.slice(-10):
			lines.append("  %s" % str(r.get("why", r)))
	state_txt.text = "\n".join(lines)


func _on_picked(obj: Dictionary) -> void:
	var lines := ["[b]%s[/b]  [color=#888](%s · %s)[/color]" % [str(obj.get("name", "")), str(obj.get("layer", "")), str(obj.get("type", ""))]]
	lines.append(small("clicked at %s" % str(obj.get("click_lat_lon", ""))))
	var pr: Dictionary = obj.get("props", {})
	for k in pr.keys():
		var v: Variant = pr[k]
		if k == "balance" and str(obj.get("type", "")) == "person":
			continue   # Lions are a measure, not a holding: a person is shown by vouchers (Wallet), never a balance
		if k in ["amount", "balance", "volume", "value"] and (v is int or v is float):
			lines.append("%s: %s" % ["measured" if k == "amount" else k, small(gl(v))])
		else:
			lines.append("%s: %s" % [k, HashMapView.fmt_value(v)])
	inspect.text = "\n".join(lines)
	tabs.current_tab = 0


func _reset_time() -> void:
	slider.set_value_no_signal(1000)
	map_view.set_until("")
	time_label.text = "all time (%d moments)" % map_view.times.size()


func _on_time(v: float) -> void:
	var ts := map_view.times
	if ts.is_empty() or v >= 1000:
		map_view.set_until("")
		time_label.text = "all time"
		return
	var i := clampi(int(v / 1000.0 * (ts.size() - 1)), 0, ts.size() - 1)
	map_view.set_until(ts[i])
	time_label.text = ts[i].substr(0, 16).replace("T", " ")


func _on_play_tick() -> void:
	slider.value = minf(slider.value + 4.0, 1000.0)
	if slider.value >= 1000.0:
		play_timer.stop()


func _toggle_play() -> void:
	if play_timer.is_stopped():
		if slider.value >= 1000:
			slider.value = 0
		play_timer.start()
	else:
		play_timer.stop()


static func _clear(n: Node) -> void:
	for c in n.get_children():
		c.queue_free()
