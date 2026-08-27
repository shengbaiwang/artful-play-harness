/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-client-ui-game-design`.
 * @module @deepseek-ai/dsh-client-ui-game-design/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-client-ui-game-design'

/** Cordis companion plugin name. */
export const name = 'client-ui-game-design-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the package owns one browser slot registration and
 * releases it with its plugin effect; no independent runtime authority exists
 * against which that registry entry can be checked.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
