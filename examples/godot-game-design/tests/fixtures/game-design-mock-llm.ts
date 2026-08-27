import type { Context } from '@deepseek-ai/cordis'
import { CallId, LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'

function scalarText(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value) ?? 'undefined'
}

function* toolCall(name: string, idValue: string, argumentsValue: object): Iterable<StreamChunk> {
  const id = CallId(idValue)
  const argumentsJson = JSON.stringify(argumentsValue)
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: argumentsJson }
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: argumentsJson } }
  yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 3 } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

/** Keyless adapter that reads one requested Godot-project artifact through the assembled tools. */
class GameDesignMockAdapter extends LlmAdapter {
  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const prompt = options.messages.flatMap(message => message.content)
      .flatMap(block => block.type === 'text' ? [block.text] : [])
      .join('\n')
    const toolResult = options.messages.toReversed()
      .flatMap(message => message.content)
      .find(block => block.type === 'tool-result')
    if (toolResult === undefined) {
      if (prompt.includes('Your primary shared task is') || prompt.includes('Your shared intake task is')) {
        const text = 'ROLE_READY'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'usage', usage: { inputTokens: 5, outputTokens: 1 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      const startsIdea = /start.*game.*idea/iu.test(prompt)
      const startsTeam = /start.*game.*team/iu.test(prompt)
      const startsRelease = /prepare.*game.*release/iu.test(prompt)
      const readsCapture = /capture evidence/iu.test(prompt)
      const readsPlaytest = /playtest evidence/iu.test(prompt)
      const name = startsRelease
        ? 'game_team_start'
        : startsIdea
          ? 'game_idea_start'
          : startsTeam
            ? 'game_team_start'
            : readsCapture
              ? 'game_capture_read'
              : readsPlaytest
                ? 'game_playtest_read'
                : 'game_design_validate'
      const readsEvidence = readsPlaytest || readsCapture
      const argumentsJson = startsIdea
        ? JSON.stringify({ idea: 'A cooperative garden game about restoring signals.' })
        : readsEvidence ? '{}' : JSON.stringify({ file_path: 'game-design.json' })
      const callId = startsIdea
        ? 'start-godot-idea'
        : readsCapture ? 'read-godot-capture' : readsPlaytest ? 'read-godot-playtest' : 'validate-godot-design'
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield {
        type: 'tool-call-delta',
        index: 0,
        id: CallId(callId),
        name,
        argumentsDelta: argumentsJson,
      }
      yield {
        type: 'block-end',
        index: 0,
        block: {
          type: 'tool-call',
          id: CallId(callId),
          name,
          arguments: argumentsJson,
        },
      }
      yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 3 } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }

    const resultText = toolResult.content
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('')
    const result = JSON.parse(resultText) as {
      valid?: unknown
      outcome?: unknown
      note?: unknown
      telemetry?: { tick?: unknown }
      createdMembers?: unknown[]
      finalTaskId?: unknown
      kind?: unknown
      width?: unknown
      height?: unknown
      action?: unknown
      correctionTaskId?: unknown
      verificationTaskId?: unknown
      taskId?: unknown
      designPath?: unknown
      nextTool?: unknown
      id?: unknown
      revision?: unknown
      status?: unknown
      tasks?: Array<{ id?: unknown; status?: unknown }>
      manifestPath?: unknown
      releaseVersion?: unknown
      rollbackRef?: unknown
    }
    if (/prepare.*game.*release/iu.test(prompt) && result.manifestPath === undefined) {
      if (result.createdMembers !== undefined) {
        const active = result.tasks?.find(task => task.status === 'in_progress')
        if (active?.id === 'task-5') {
          yield* toolCall('game_release_prepare', 'prepare-godot-release', {
            release_version: '1.0.0',
            artifact_paths: ['build.zip'],
            evidence_paths: ['evidence/playtests/latest.json'],
            rollback_ref: 'refs/tags/0.9.0',
            rollback_instructions: 'Restore refs/tags/0.9.0 and republish its Web build.',
          })
          return
        }
        yield* toolCall('team_task_get', `get-${scalarText(active?.id)}`, { task_id: active?.id })
        return
      }
      if (result.id !== undefined && result.status === 'in_progress') {
        yield* toolCall('team_task_update', `complete-${scalarText(result.id)}`, {
          task_id: result.id,
          expected_revision: result.revision,
          action: 'complete',
        })
        return
      }
      if (result.id === 'task-2' && result.status === 'completed') {
        yield* toolCall('team_task_get', 'get-task-3', { task_id: 'task-3' })
        return
      }
      if (result.id !== undefined && result.status === 'completed') {
        yield* toolCall('game_team_start', `advance-after-${scalarText(result.id)}`, {
          file_path: 'game-design.json',
        })
        return
      }
    }
    if (/route.*feedback/iu.test(prompt) && result.createdMembers !== undefined) {
      const name = 'game_feedback_route'
      const id = CallId('route-godot-feedback')
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: '{}' }
      yield {
        type: 'block-end',
        index: 0,
        block: { type: 'tool-call', id, name, arguments: '{}' },
      }
      yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 2 } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    let text: string
    if (result.createdMembers !== undefined) {
      text = `Game team started: ${result.createdMembers.length} members; final task: ${scalarText(result.finalTaskId)}`
    } else if (result.manifestPath !== undefined) {
      text = `Game release prepared: ${scalarText(result.action)}; manifest: ${scalarText(result.manifestPath)}; rollback: ${scalarText(result.rollbackRef)}`
    } else if (result.nextTool !== undefined) {
      text = `Game idea intake: ${scalarText(result.action)}; designer task: ${scalarText(result.taskId)}; design: ${scalarText(result.designPath)}`
    } else if (result.action !== undefined) {
      text = `Feedback routed: ${scalarText(result.action)}; correction: ${scalarText(result.correctionTaskId)}; verification: ${scalarText(result.verificationTaskId)}`
    } else if (result.kind !== undefined) {
      text = `Capture kind: ${scalarText(result.kind)}; dimensions: ${scalarText(result.width)}x${scalarText(result.height)}`
    } else if (result.outcome === undefined) {
      text = `Godot design valid: ${scalarText(result.valid)}`
    } else {
      text = `Playtest outcome: ${scalarText(result.outcome)}; note: ${scalarText(result.note)}; tick: ${scalarText(result.telemetry?.tick)}`
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 5, outputTokens: 4 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

export const name = 'game-design-mock-llm'
export const inject = ['llm']

/** Register the deterministic model used by the Godot Loader smoke. */
export function apply(ctx: Context): void {
  ctx.llm.registerAdapter(['game-design-mock'], new GameDesignMockAdapter())
}
