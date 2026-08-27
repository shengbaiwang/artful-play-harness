/** Package-owned invariant companion for game-design validation. */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-experimental-tool-game-design'

/** Cordis companion plugin name. */
export const name = 'tool-game-design-invariant'
/** Invariant registry dependency. */
export const inject = ['invariants']

/** No runtime invariant: this tool reads files and owns no durable records. */
const install: InvariantInstaller = () => {}

/** Register this package's invariant ownership. */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
