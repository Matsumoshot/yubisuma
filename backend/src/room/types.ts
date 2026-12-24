import type { RoomCode, RoomView } from '../../../shared/src/room.js'
import type { ActionErrorCode, GameState, Participant, PlayerId } from '../game/types.js'

export interface Room {
    readonly code: RoomCode
    readonly hostId: PlayerId
    readonly players: readonly Participant[]
    readonly game: GameState | null
}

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

export interface RoomRejection {
    readonly ok: false
    readonly error: RoomErrorCode
}

export type RoomResult<T extends RoomView | null = RoomView> =
    | { readonly ok: true; readonly room: T }
    | RoomRejection
