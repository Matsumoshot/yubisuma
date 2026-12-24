import type { RoomCode, RoomErrorCode, RoomView } from '../../../shared/src/room.js'
import type { GameState, Participant, PlayerId } from '../game/types.js'

export type { RoomErrorCode }

export interface Room {
    readonly code: RoomCode
    readonly hostId: PlayerId
    readonly players: readonly Participant[]
    readonly game: GameState | null
}

export interface RoomRejection {
    readonly ok: false
    readonly error: RoomErrorCode
}

export type RoomResult<T extends RoomView | null = RoomView> =
    | { readonly ok: true; readonly room: T }
    | RoomRejection
