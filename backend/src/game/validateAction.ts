import type {
    ActionRejection,
    GameState,
    Player,
    PlayerAction,
    PlayerId,
    PlayingGameState,
    ThumbCount,
} from './types.js'

type ValidationResult =
    | { readonly ok: true; readonly state: PlayingGameState; readonly action: PlayerAction }
    | ActionRejection

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
    return (
        Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
    )
}

function isThumbCount(value: unknown): value is ThumbCount {
    return value === 0 || value === 1 || value === 2
}

export function validateAction(
    state: GameState,
    playerId: PlayerId,
    request: unknown,
): ValidationResult {
    if (state.phase !== 'playing') {
        return { ok: false, error: 'GAME_ALREADY_FINISHED' }
    }
    if (!isRecord(request) || !hasExactKeys(request, ['gameId', 'turnNumber', 'action'])) {
        return { ok: false, error: 'INVALID_REQUEST' }
    }
    if (request.gameId !== state.id) {
        return { ok: false, error: 'INVALID_GAME' }
    }
    if (request.turnNumber !== state.turn.turnNumber) {
        return { ok: false, error: 'INVALID_TURN' }
    }

    const player = state.players.find(({ id }) => id === playerId)
    if (!player) {
        return { ok: false, error: 'PLAYER_NOT_FOUND' }
    }
    if (player.remainingHands === 0) {
        return { ok: false, error: 'PLAYER_ALREADY_FINISHED' }
    }
    if (Object.hasOwn(state.turn.actions, playerId)) {
        return { ok: false, error: 'ALREADY_SUBMITTED' }
    }

    return validateSelection(state, player, request.action)
}

export function validateSelection(
    state: PlayingGameState,
    player: Player,
    action: unknown,
): ValidationResult {
    if (!isRecord(action) || (action.type !== 'normal' && action.type !== 'declare')) {
        return { ok: false, error: 'INVALID_ACTION' }
    }
    const { type, thumbs } = action
    if (!isThumbCount(thumbs) || thumbs > player.remainingHands) {
        return { ok: false, error: 'INVALID_THUMBS' }
    }

    if (player.id !== state.turn.declarerId) {
        if (type !== 'normal' || Object.hasOwn(action, 'prediction')) {
            return { ok: false, error: 'NOT_DECLARER' }
        }
        if (!hasExactKeys(action, ['type', 'thumbs'])) {
            return { ok: false, error: 'INVALID_ACTION' }
        }
        return { ok: true, state, action: { type, thumbs } }
    }

    if (!Object.hasOwn(action, 'prediction')) {
        return { ok: false, error: 'PREDICTION_REQUIRED' }
    }
    if (type !== 'declare' || !hasExactKeys(action, ['type', 'thumbs', 'prediction'])) {
        return { ok: false, error: 'INVALID_ACTION' }
    }
    const { prediction } = action
    const maxPrediction = state.players.reduce((sum, { remainingHands }) => sum + remainingHands, 0)
    if (
        typeof prediction !== 'number' ||
        !Number.isInteger(prediction) ||
        prediction < 0 ||
        prediction > maxPrediction
    ) {
        return { ok: false, error: 'INVALID_PREDICTION' }
    }
    return { ok: true, state, action: { type, thumbs, prediction } }
}
