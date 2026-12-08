# Thin JSON client for the local cryptoAnarchy node (src/server.mjs). One HTTPRequest per call, freed afterwards.
# get_json / post_json return the parsed body, or null when the node is unreachable or answers an error
# (last_error then says why).
class_name Api
extends Node

var base_url := "http://127.0.0.1:7457"
var last_error := ""
var timeout_s := 8.0


func get_json(path: String) -> Variant:
	return await _call(path, HTTPClient.METHOD_GET, "")


func post_json(path: String, data: Dictionary) -> Variant:
	return await _call(path, HTTPClient.METHOD_POST, JSON.stringify(data))


## The body as text (e.g. an SVG), or null.
func get_text(path: String) -> Variant:
	return await _call(path, HTTPClient.METHOD_GET, "", true)


func _call(path: String, method: int, body: String, raw_text := false) -> Variant:
	var req := HTTPRequest.new()
	req.timeout = timeout_s
	req.body_size_limit = 64 * 1024 * 1024
	add_child(req)
	var headers := PackedStringArray(["Content-Type: application/json", "Accept: application/json"])
	var err := req.request(base_url.rstrip("/") + path, headers, method, body)
	if err != OK:
		req.queue_free()
		last_error = "request failed to start (%d)" % err
		return null
	var res: Array = await req.request_completed
	req.queue_free()
	var result: int = res[0]
	var code: int = res[1]
	var raw: PackedByteArray = res[3]
	if result != HTTPRequest.RESULT_SUCCESS:
		last_error = "node unreachable (result %d)" % result
		return null
	if raw_text and code == 200:
		last_error = ""
		return raw.get_string_from_utf8()
	var parsed: Variant = JSON.parse_string(raw.get_string_from_utf8())
	if code != 200:
		last_error = str(parsed.get("error", "HTTP %d" % code)) if parsed is Dictionary else "HTTP %d" % code
		return null
	last_error = ""
	return parsed
