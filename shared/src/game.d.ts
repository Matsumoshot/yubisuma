export type GameId = string
export type PlayerId = string
export type HandCount = 0 | 1 | 2
export type ThumbCount = 0 | 1 | 2

export type PlayerAction =
    | { readonly type: 'normal'; readonly thumbs: ThumbCount }
    | { readonly type: 'declare'; readonly thumbs: ThumbCount; readonly prediction: number }

export interface SubmitActionRequest {
    readonly gameId: GameId
    readonly turnNumber: number
    readonly action: PlayerAction
}

export type ActionErrorCode =
    | 'GAME_ALREADY_FINISHED'
    | 'INVALID_REQUEST'
    | 'INVALID_GAME'
    | 'INVALID_TURN'
    | 'TURN_NOT_READY'
    | 'TURN_ALREADY_RESOLVED'
    | 'PLAYER_NOT_FOUND'
    | 'PLAYER_ALREADY_FINISHED'
    | 'ALREADY_SUBMITTED'
    | 'INVALID_ACTION'
    | 'INVALID_THUMBS'
    | 'NOT_DECLARER'
    | 'PREDICTION_REQUIRED'
    | 'INVALID_PREDICTION'

export interface PublicPlayer {
    readonly id: PlayerId
    readonly name: string
    readonly remainingHands: HandCount
}

export interface PublicTurnState {
    readonly turnNumber: number
    readonly declarerId: PlayerId
    readonly submittedPlayerIds: readonly PlayerId[]
}

export interface PublicTurnResult {
    readonly turnNumber: number
    readonly declarerId: PlayerId
    readonly prediction: number
    readonly totalThumbs: number
    readonly isCorrect: boolean
    readonly revealedThumbs: Readonly<Partial<Record<PlayerId, ThumbCount>>>
    readonly finishedPlayerId: PlayerId | null
}

interface BaseGameView {
    readonly id: GameId
    readonly players: readonly PublicPlayer[]
}

export interface PlayingGameView extends BaseGameView {
    readonly phase: 'playing'
    readonly turn: PublicTurnState
    readonly lastResult: PublicTurnResult | null
}

export interface FinishedGameView extends BaseGameView {
    readonly phase: 'finished'
    readonly loserId: PlayerId
    readonly lastResult: PublicTurnResult
}

export type GameView = PlayingGameView | FinishedGameView
