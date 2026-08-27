extends SceneTree

const PulseForgeStateScript := preload("res://scripts/game_state.gd")


func _init() -> void:
	var state := PulseForgeStateScript.new()
	assert(not state.bank())
	for cycle in range(3):
		state.press_charge()
		state.press_charge()
		state.press_charge()
		assert(state.bank())
		assert(state.cycles == cycle + 1)
	assert(state.won)
	assert(state.banked_energy == 9)
	print("pulse-forge-playtest: PASS")
	quit(0)
