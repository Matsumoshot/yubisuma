import type { GameId, HandCount, PlayerId, ThumbCount } from '../../../shared/src/game.js'

export type { GameId, HandCount, PlayerId, ThumbCount }

export interface Participant {
    readonly id: PlayerId
    readonly name: string
}

export interface Player extends Participant {
    readonly remainingHands: HandCount
}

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

export interface ActionRejection {
    readonly ok: false
    readonly error: ActionErrorCode
}

export interface TurnState {
    readonly turnNumber: number
    readonly declarerId: PlayerId
    readonly actions: Readonly<Partial<Record<PlayerId, PlayerAction>>>
}

export interface TurnResult {
    readonly turnNumber: number
    readonly declarerId: PlayerId
    readonly prediction: number
    readonly totalThumbs: number
    readonly isCorrect: boolean
    readonly revealedThumbs: Readonly<Record<PlayerId, ThumbCount>>
    readonly finishedPlayerId: PlayerId | null
}

interface BaseGameState {
    readonly id: GameId
    readonly players: readonly Player[]
}

export interface PlayingGameState extends BaseGameState {
    readonly phase: 'playing'
    readonly turn: TurnState
    readonly lastResult: TurnResult | null
}

export interface FinishedGameState extends BaseGameState {
    readonly phase: 'finished'
    readonly loserId: PlayerId
    readonly lastResult: TurnResult
}

export type GameState = PlayingGameState | FinishedGameState
