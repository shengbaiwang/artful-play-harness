/** Package-owned invariant companion for the Team workbench. */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-client-ui-game-team'

/** Cordis companion plugin name. */
export const name = 'client-ui-game-team-invariant'
/** Service required before reserving package ownership. */
export const inject = ['invariants']

/** No runtime invariant: the slot ledger and settings owner provide the authoritative runtime records. */
const install: InvariantInstaller = () => {}

/**
 * Register this package's empty invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns registration disposer.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
