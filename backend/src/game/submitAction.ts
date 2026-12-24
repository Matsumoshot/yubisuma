import { resolveTurn, type ResolvedGameState } from './resolveTurn.js'
import type { ActionRejection, GameState, PlayerId, PlayingGameState } from './types.js'
import { validateAction } from './validateAction.js'

export type SubmitActionResult =
    | { readonly ok: true; readonly state: PlayingGameState; readonly allSubmitted: false }
    | { readonly ok: true; readonly state: ResolvedGameState; readonly allSubmitted: true }
    | ActionRejection

export function allPlayersSubmitted(state: PlayingGameState): boolean {
    return state.players.every(
        (player) => player.remainingHands === 0 || Object.hasOwn(state.turn.actions, player.id),
    )
}

export function submitAction(
    state: GameState,
    playerId: PlayerId,
    request: unknown,
): SubmitActionResult {
    const result = validateAction(state, playerId, request)
    if (!result.ok) {
        return result
    }

    const { turn } = result.state
    const nextState: PlayingGameState = {
        ...result.state,
        turn: {
            ...turn,
            actions: { ...turn.actions, [playerId]: result.action },
        },
    }
    if (!allPlayersSubmitted(nextState)) {
        return { ok: true, state: nextState, allSubmitted: false }
    }

    const resolved = resolveTurn(nextState)
    return resolved.ok ? { ...resolved, allSubmitted: true } : resolved
}
