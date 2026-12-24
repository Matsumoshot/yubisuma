import type { ActionErrorCode, FinishedGameView, PlayerId, PlayingGameView } from './game.js'

export type RoomCode = string

export type RoomErrorCode =
    | ActionErrorCode
    | 'INVALID_ROOM_CODE'
    | 'ROOM_NOT_FOUND'
    | 'INVALID_PLAYER'
    | 'ALREADY_JOINED'
    | 'ROOM_FULL'
    | 'ROOM_NOT_WAITING'
    | 'NOT_HOST'
    | 'NOT_ENOUGH_PLAYERS'
    | 'GAME_NOT_STARTED'
    | 'GAME_NOT_FINISHED'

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
