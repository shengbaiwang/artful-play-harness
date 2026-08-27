import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { execa } from 'execa'

const godotBin = process.env.GODOT_BIN
const projectPath = fileURLToPath(new URL('../prototype', import.meta.url))

describe.skipIf(godotBin === undefined)('Pulse Forge Godot behavior', () => {
  it('passes the deterministic three-cycle and early-bank scenarios', async () => {
    const result = await execa(godotBin!, [
      '--headless',
      '--path', projectPath,
      '--script', 'res://tests/playtest.gd',
    ], { reject: false, timeout: 30_000 })

    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stdout).toContain('pulse-forge-playtest: PASS')
  }, 45_000)
})
