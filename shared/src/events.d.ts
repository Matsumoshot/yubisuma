import type { PlayerId, SubmitActionRequest } from './game.js'
import type { RoomCode, RoomErrorCode, RoomView } from './room.js'

export interface CreateRoomRequest {
    readonly name: string
}

export interface JoinRoomRequest extends CreateRoomRequest {
    readonly code: RoomCode
}

export interface ResumeSessionRequest {
    readonly sessionToken: string
}

export type RoomSnapshot = RoomView & {
    readonly pause: {
        readonly disconnectedPlayerIds: readonly PlayerId[]
        /** 最初に到来する復帰期限（Unix時刻、ミリ秒） */
        readonly deadline: number
    } | null
}

export interface CommandError {
    readonly ok: false
    readonly error:
        | RoomErrorCode
        | 'NOT_IN_ROOM'
        | 'INVALID_SESSION'
        | 'SESSION_ACTIVE'
        | 'GAME_PAUSED'
        | 'INTERNAL_ERROR'
}

export type CommandReply = { readonly ok: true } | CommandError

/** 作成・参加・復帰した本人への応答専用。ルームには配信しない。 */
export type SessionReply =
    | { readonly ok: true; readonly playerId: PlayerId; readonly sessionToken: string }
    | CommandError

export type Acknowledge = (result: CommandReply) => void
export type AcknowledgeSession = (result: SessionReply) => void

export interface ClientToServerEvents {
    'room:create': (request: CreateRoomRequest, ack: AcknowledgeSession) => void
    'room:join': (request: JoinRoomRequest, ack: AcknowledgeSession) => void
    'room:leave': (ack: Acknowledge) => void
    'game:start': (ack: Acknowledge) => void
    'game:submit': (request: SubmitActionRequest, ack: Acknowledge) => void
    'game:rematch': (ack: Acknowledge) => void
    /** 復帰成功時の新トークンを本人にだけ先に渡す。この時点では席を移さない。 */
    'session:prepare': (request: ResumeSessionRequest, ack: AcknowledgeSession) => void
    'session:resume': (request: ResumeSessionRequest, ack: AcknowledgeSession) => void
}

export interface ServerToClientEvents {
    'room:state': (room: RoomSnapshot) => void
}
