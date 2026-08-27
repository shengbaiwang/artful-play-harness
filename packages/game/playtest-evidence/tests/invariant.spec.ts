import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import { describe, expect, it } from 'vitest'
import * as PlaytestEvidenceInvariant from '../src/invariant.ts'

describe('playtest evidence invariant companion', () => {
  it('reserves and releases package ownership', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry, { enabled: true })
    const fiber = ctx.plugin(PlaytestEvidenceInvariant)
    await fiber.await()
    expect(PlaytestEvidenceInvariant.name).toBe('playtest-evidence-invariant')
    expect(PlaytestEvidenceInvariant.inject).toEqual(['invariants'])
    await fiber.dispose()
  })
})
