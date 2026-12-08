extends SceneTree
func _initialize() -> void:
	var main = load("res://scenes/Main.tscn").instantiate()
	root.add_child(main)
	print("probe: added")
	var wait := float(OS.get_environment("CA_WAIT")) if OS.get_environment("CA_WAIT") != "" else 4.0
	await create_timer(wait).timeout
	var mv = main.map_view
	print("SIZE ", main.size, " map ", mv.size)
	print("STATUS ", main.status.text)
	print("MAP heat=%d flows=%d events=%d pools=%d persons=%d times=%d zoom=%.3f" % [mv.heat.size(), mv.flows.size(), mv.events.size(), mv.pools.size(), mv.persons.size(), mv.times.size(), mv.zoom])
	print("HISTO buckets=%d" % main.histo.buckets.size())
	print("MARKET rows=%d RINGS rows=%d PROPOSALS rows=%d" % [main.market_box.get_child_count(), main.rings_box.get_child_count(), main.proposals_box.get_child_count()])
	for c in main.market_box.get_children().slice(1, 4):
		if c is HBoxContainer:
			print("OFFER ", c.get_child(0).get_parsed_text().replace("
", " | "), "  [", c.get_child(1).text, " disabled=", c.get_child(1).disabled, "]")
	for c in main.rings_box.get_children().slice(0, 6):
		if c is HBoxContainer:
			print("RING ", c.get_child(0).get_parsed_text().replace("
", " | ").substr(0, 260))
	var kinds := {}
	for fl in mv.flows:
		kinds[fl.type] = int(kinds.get(fl.type, 0)) + 1
	print("FLOW KINDS ", kinds)
	print("WALLET ", main.wallet.get_parsed_text().substr(0, 400).replace("\n", " | "))
	print("STATE ", main.state_txt.get_parsed_text().substr(0, 240).replace("\n", " | "))
	main._on_time(500.0)
	print("TIME ", main.time_label.text)
	if mv.persons.size():
		mv._pick(mv.to_screen(mv.persons[0].p))
	print("INSPECT ", main.inspect.get_parsed_text().substr(0, 300).replace("\n", " | "))
	if main.online:
		var ofs = await main.api.get_json("/api/market")
		var o = ofs.offers[0]
		await main._act("accept", { "offer": str(o.id), "units": 1 }, str(o.id))
		print("ACT ", main.status.text)
	main.histo.mode = "volume"
	main.histo.queue_redraw()
	await process_frame
	await process_frame
	quit()
