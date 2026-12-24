import type {
    ActionRejection,
    GameState,
    Player,
    PlayerId,
    PlayingGameState,
    ThumbCount,
    TurnResult,
} from './types.js'
import { validateSelection } from './validateAction.js'

export type ResolvedGameState = GameState & { readonly lastResult: TurnResult }

type ResolveTurnResult = { readonly ok: true; readonly state: ResolvedGameState } | ActionRejection

function collectResult(
    state: PlayingGameState,
    participants: readonly Player[],
    declarer: Player,
): TurnResult | ActionRejection {
    const { turn } = state
    const thumbs: [PlayerId, ThumbCount][] = []
    let totalThumbs = 0
    let prediction: number | undefined

    for (const player of participants) {
        if (!Object.hasOwn(turn.actions, player.id)) {
            return { ok: false, error: 'TURN_NOT_READY' }
        }
        const validated = validateSelection(state, player, turn.actions[player.id])
        if (!validated.ok) {
            return validated
        }
        const { action } = validated
        if (action.type === 'declare') {
            prediction = action.prediction
        }
        thumbs.push([player.id, action.thumbs])
        totalThumbs += action.thumbs
    }

    if (prediction === undefined) {
        return { ok: false, error: 'PREDICTION_REQUIRED' }
    }
    const isCorrect = totalThumbs === prediction
    return {
        turnNumber: turn.turnNumber,
        declarerId: declarer.id,
        prediction,
        totalThumbs,
        isCorrect,
        revealedThumbs: Object.fromEntries(thumbs),
        finishedPlayerId: isCorrect && declarer.remainingHands === 1 ? declarer.id : null,
    }
}

export function resolveTurn(state: GameState): ResolveTurnResult {
    if (state.phase === 'finished') {
        return { ok: false, error: 'GAME_ALREADY_FINISHED' }
    }
    const { id, turn, lastResult } = state
    if (lastResult && lastResult.turnNumber >= turn.turnNumber) {
        return { ok: false, error: 'TURN_ALREADY_RESOLVED' }
    }

    // 今回勝ち抜ける宣言者の位置も使うため、手を減らす前の参加順を基準にする。
    const participants = state.players.filter((player) => player.remainingHands > 0)
    const index = participants.findIndex((player) => player.id === turn.declarerId)
    const declarer = participants[index]
    const next = participants[(index + 1) % participants.length]
    if (participants.length < 2 || !declarer || !next) {
        return { ok: false, error: 'INVALID_TURN' }
    }

    const result = collectResult(state, participants, declarer)
    if ('error' in result) {
        return result
    }
    const players = state.players.map((player): Player => {
        if (!result.isCorrect || player.id !== declarer.id) {
            return player
        }
        return { ...player, remainingHands: player.remainingHands === 2 ? 1 : 0 }
    })

    if (result.finishedPlayerId !== null && participants.length === 2) {
        return {
            ok: true,
            state: { id, phase: 'finished', players, loserId: next.id, lastResult: result },
        }
    }
    return {
        ok: true,
        state: {
            id,
            phase: 'playing',
            players,
            turn: { turnNumber: turn.turnNumber + 1, declarerId: next.id, actions: {} },
            lastResult: result,
        },
    }
}
