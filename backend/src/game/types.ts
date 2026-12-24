import type {
    ActionErrorCode,
    GameId,
    HandCount,
    PlayerAction,
    PlayerId,
    ThumbCount,
} from '../../../shared/src/game.js'

export type { ActionErrorCode, GameId, HandCount, PlayerAction, PlayerId, ThumbCount }
export type { SubmitActionRequest } from '../../../shared/src/game.js'

export interface Participant {
    readonly id: PlayerId
    readonly name: string
}

export interface Player extends Participant {
    readonly remainingHands: HandCount
}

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
