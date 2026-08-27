import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-runtime/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import { apply, inject } from '../src/client/index.ts'
import { en, zh } from '../src/client/locales.ts'
import { apply as applyHostMarker } from '../src/index.ts'

describe('ui-game-design plugin', () => {
  it('registers and disposes one localized Game view entry', async () => {
    const ctx = new Context()
    const slots = new SlotRegistry(ctx)
    const disposeDictionary = vi.fn()
    ctx.provide('locale', {
      register: vi.fn(() => disposeDictionary),
      bind: vi.fn(() => (key: string) => key === 'view.game' ? 'Game' : key),
    } as never)
    slots.register({
      name: 'root',
      children: { 'conversation.view': { kind: 'list', scope: 'session' } },
    }, (_props: { renderSlot?: unknown }) => null)

    expect(inject).toEqual(['slots', 'locale'])
    const fiber = ctx.plugin({ inject, apply })
    await fiber.await()
    const [entry] = slots.entries('conversation.view')
    expect(entry?.options).toMatchObject({ id: 'game', order: 20 })
    expect(entry?.locale).toBe('gameDesign')
    expect(entry?.store).toBeUndefined()
    expect(entry?.inject).toBeTypeOf('function')
    const face = entry?.inject?.({} as never) as {
      buildPreview?: unknown
      saveEvidence?: unknown
      saveCapture?: unknown
      captureScreenshot?: unknown
      startRecording?: unknown
    } | undefined
    expect(face?.buildPreview).toBeTypeOf('function')
    expect(face?.saveEvidence).toBeTypeOf('function')
    expect(face?.saveCapture).toBeTypeOf('function')
    expect(face?.captureScreenshot).toBeTypeOf('function')
    expect(face?.startRecording).toBeTypeOf('function')
    expect(resolveSlotLabel(entry?.options.label)).toBe('Game')

    await fiber.dispose()
    expect(slots.entries('conversation.view')).toHaveLength(0)
    expect(disposeDictionary).toHaveBeenCalledTimes(1)
  })

  it('keeps locale dictionaries key-identical', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    applyHostMarker()
  })

})
