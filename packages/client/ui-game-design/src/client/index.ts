/** Browser plugin contributing the current Godot Web build to conversation sessions. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { GameView } from './GameView.tsx'
import { en, NS, zh } from './locales.ts'
import { requestGamePreviewBuild, requestGamePreviewCapture, requestGamePreviewEvidence } from './preview-api.ts'
import { captureGameScreenshot, startGameScreenRecording } from './screen-capture.ts'

/** Required services: the conversation view slot and locale registry. */
export const inject = ['slots', 'locale']

/**
 * Register the Game tab, build callback, and translations.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-game-design: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view',
    id: 'game',
    order: 20,
    locale: NS,
    label: () => t('view.game'),
    inject: () => ({
      buildPreview: requestGamePreviewBuild,
      saveEvidence: requestGamePreviewEvidence,
      saveCapture: requestGamePreviewCapture,
      captureScreenshot: captureGameScreenshot,
      startRecording: startGameScreenRecording,
    }),
  }, GameView))
}
