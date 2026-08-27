extends Control

var state := PulseForgeState.new()
var status_label: Label
var feedback_label: Label
var telemetry_sequence := 0
var performance_elapsed := 0.0


func _ready() -> void:
	var background := ColorRect.new()
	background.color = Color("101827")
	background.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(background)

	var panel := VBoxContainer.new()
	panel.position = Vector2(190, 90)
	panel.size = Vector2(580, 360)
	panel.add_theme_constant_override("separation", 18)
	add_child(panel)

	var title := Label.new()
	title.text = "PULSE FORGE"
	title.add_theme_font_size_override("font_size", 42)
	panel.add_child(title)

	var promise := Label.new()
	promise.text = "Build pressure. Bank at the right moment. Stabilize three cycles."
	promise.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	panel.add_child(promise)

	status_label = Label.new()
	status_label.add_theme_font_size_override("font_size", 26)
	panel.add_child(status_label)

	feedback_label = Label.new()
	feedback_label.text = "SPACE: charge   ENTER: bank"
	panel.add_child(feedback_label)

	var charge_button := Button.new()
	charge_button.text = "CHARGE +1"
	charge_button.pressed.connect(_charge)
	panel.add_child(charge_button)

	var bank_button := Button.new()
	bank_button.text = "BANK ENERGY"
	bank_button.pressed.connect(_bank)
	panel.add_child(bank_button)
	_refresh()
	_emit_preview("log", {"level": "info", "message": "Pulse Forge preview started"})


func _process(delta: float) -> void:
	if not OS.has_feature("web"):
		return
	performance_elapsed += delta
	if performance_elapsed < 1.0:
		return
	performance_elapsed = 0.0
	_emit_preview("performance", {
		"fps": Engine.get_frames_per_second(),
		"frameTimeMs": delta * 1000.0,
	})


func _unhandled_key_input(event: InputEvent) -> void:
	if not event.pressed or event.echo:
		return
	if event.keycode == KEY_SPACE:
		_charge()
	elif event.keycode == KEY_ENTER:
		_bank()


func _charge() -> void:
	state.press_charge()
	feedback_label.text = "Pressure rising. Bank from 3 to 5."
	_emit_preview("log", {"level": "info", "message": "charge pressed"})
	_refresh()


func _bank() -> void:
	var accepted := state.bank()
	feedback_label.text = "Cycle stabilized." if accepted else "Need at least 3 charge."
	_emit_preview("log", {
		"level": "info" if accepted else "warn",
		"message": "bank accepted" if accepted else "bank rejected",
	})
	_refresh()


func _refresh() -> void:
	status_label.text = "CHARGE %d/5   BANKED %d   CYCLES %d/3" % [state.charge, state.banked_energy, state.cycles]
	if state.won:
		feedback_label.text = "FORGE STABLE — prototype loop complete."
	_emit_preview("state", {
		"tick": state.cycles,
		"stateHash": "%d:%d:%d:%s" % [state.charge, state.banked_energy, state.cycles, state.won],
		"snapshot": {
			"charge": state.charge,
			"bankedEnergy": state.banked_energy,
			"cycles": state.cycles,
			"won": state.won,
		},
	})


func _emit_preview(kind: String, fields: Dictionary) -> void:
	if not OS.has_feature("web"):
		return
	var message := {
		"protocol": "dsh-game-preview",
		"version": 1,
		"sequence": telemetry_sequence,
		"kind": kind,
	}
	telemetry_sequence += 1
	message.merge(fields)
	var encoded := JSON.stringify(message)
	JavaScriptBridge.eval("window.parent.postMessage(JSON.parse(%s), '*')" % JSON.stringify(encoded))
