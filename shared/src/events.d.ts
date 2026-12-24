import type { PlayerId, SubmitActionRequest } from './game.js'
import type { RoomCode, RoomErrorCode, RoomView } from './room.js'

export type RoomSnapshot = RoomView & {
    readonly pause: {
        readonly disconnectedPlayerIds: readonly PlayerId[]
        /** 最初に到来する復帰期限（Unix時刻、ミリ秒） */
        readonly deadline: number
    } | null
}

export interface CommandError {
    readonly ok: false
    readonly error: RoomErrorCode | 'NOT_IN_ROOM' | 'INVALID_SESSION' | 'GAME_PAUSED'
}

export type CommandReply = { readonly ok: true } | CommandError

/** 作成・参加・復帰した本人への応答専用。ルームには配信しない。 */
export type SessionReply =
    | { readonly ok: true; readonly playerId: PlayerId; readonly sessionToken: string }
    | CommandError

type Acknowledge = (result: CommandReply) => void
type AcknowledgeSession = (result: SessionReply) => void

export interface ClientToServerEvents {
    'room:create': (request: { readonly name: string }, ack: AcknowledgeSession) => void
    'room:join': (
        request: { readonly code: RoomCode; readonly name: string },
        ack: AcknowledgeSession,
    ) => void
    'room:leave': (ack: Acknowledge) => void
    'game:start': (ack: Acknowledge) => void
    'game:submit': (request: SubmitActionRequest, ack: Acknowledge) => void
    'game:rematch': (ack: Acknowledge) => void
    'session:resume': (request: { readonly sessionToken: string }, ack: AcknowledgeSession) => void
}

export interface ServerToClientEvents {
    'room:state': (room: RoomSnapshot) => void
}
