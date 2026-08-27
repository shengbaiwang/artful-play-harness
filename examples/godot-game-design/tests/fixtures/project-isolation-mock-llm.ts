import type { Context } from '@deepseek-ai/cordis'
import { CallId, LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'

const DESIGN_CALL = CallId('validate-project-design')
const IDENTITY_CALL = CallId('read-project-identity')

function toolCall(id: CallId, name: string, args: Record<string, unknown>): StreamChunk[] {
  const argumentsJson = JSON.stringify(args)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: argumentsJson },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: argumentsJson } },
    { type: 'usage', usage: { inputTokens: 8, outputTokens: 3 } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

function resultText(options: GenerateOptions, callId: CallId): string | undefined {
  for (const message of options.messages) {
    for (const block of message.content) {
      if (block.type !== 'tool-result' || block.toolCallId !== callId) continue
      return block.content
        .filter(content => content.type === 'text')
        .map(content => content.text)
        .join('')
    }
  }
  return undefined
}

/** Keyless adapter that proves design and MCP calls resolve against one project root. */
class ProjectIsolationMockAdapter extends LlmAdapter {
  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const validationText = resultText(options, DESIGN_CALL)
    if (validationText === undefined) {
      yield* toolCall(DESIGN_CALL, 'game_design_validate', { file_path: 'game-design.json' })
      return
    }
    const identityText = resultText(options, IDENTITY_CALL)
    if (identityText === undefined) {
      yield* toolCall(IDENTITY_CALL, 'mcp__godot__project_identity', {})
      return
    }

    const validation = JSON.parse(validationText) as { valid?: unknown }
    const identity = JSON.parse(identityText) as { cwd?: unknown; title?: unknown }
    const text = JSON.stringify({ valid: validation.valid, ...identity })
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 5, outputTokens: 4 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

export const name = 'game-project-isolation-mock-llm'
export const inject = ['llm']

/** Register the deterministic multi-project isolation model. */
export function apply(ctx: Context): void {
  ctx.llm.registerAdapter(['game-project-isolation-mock'], new ProjectIsolationMockAdapter())
}
