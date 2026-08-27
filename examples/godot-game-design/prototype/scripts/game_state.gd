class_name PulseForgeState
extends RefCounted

const BANK_THRESHOLD := 3
const TARGET_CYCLES := 3
const MAX_CHARGE := 5

var charge := 0
var banked_energy := 0
var cycles := 0
var won := false


func press_charge() -> void:
	if won:
		return
	charge = mini(charge + 1, MAX_CHARGE)


func bank() -> bool:
	if won or charge < BANK_THRESHOLD:
		return false
	banked_energy += charge
	charge = 0
	cycles += 1
	won = cycles >= TARGET_CYCLES
	return true
