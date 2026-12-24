import type { FinishedGameView, PlayerId, PlayingGameView } from './game.js'

export type RoomCode = string

export interface RoomPlayer {
    readonly id: PlayerId
    readonly name: string
}

interface BaseRoomView {
    readonly code: RoomCode
    readonly hostId: PlayerId
    readonly players: readonly RoomPlayer[]
}

export type RoomView = BaseRoomView &
    (
        | { readonly phase: 'waiting'; readonly game: null }
        | { readonly phase: 'playing'; readonly game: PlayingGameView }
        | { readonly phase: 'finished'; readonly game: FinishedGameView }
    )
