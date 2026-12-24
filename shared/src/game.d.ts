export type GameId = string
export type PlayerId = string
export type HandCount = 0 | 1 | 2
export type ThumbCount = 0 | 1 | 2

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
