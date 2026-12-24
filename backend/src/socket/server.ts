import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Server } from 'socket.io'
import type {
    ClientToServerEvents,
    CommandError,
    CommandReply,
    ServerToClientEvents,
    SessionReply,
} from '../../../shared/src/events.js'
import type { PlayerId } from '../../../shared/src/game.js'
import type { RoomCode, RoomView } from '../../../shared/src/room.js'
import { RoomManager } from '../room/roomManager.js'
import type { RoomResult } from '../room/types.js'
import { issueSession, PendingSessions, type Session } from './sessions.js'

const invalidRequest = { ok: false, error: 'INVALID_REQUEST' } as const
const invalidSession = { ok: false, error: 'INVALID_SESSION' } as const

function safely<T>(event: string, handle: () => T): T | CommandError {
    try {
        return handle()
    } catch {
        // 要求本文やトークンを含み得る例外はログや応答に載せない。
        console.error(`Socket.IO の ${event} 処理中に内部エラーが発生しました。`)
        return { ok: false, error: 'INTERNAL_ERROR' }
    }
}

function hasStrings<K extends string>(value: unknown, ...keys: K[]): value is Record<K, string> {
    return (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        Object.keys(value).length === keys.length &&
        keys.every(
            (key) => Object.hasOwn(value, key) && typeof Reflect.get(value, key) === 'string',
        )
    )
}

function channel(code: RoomCode) {
    return `room:${code}`
}

export function createGameServer({
    rooms = new RoomManager(),
    clientOrigin = 'http://localhost:5173',
} = {}) {
    const http = createServer()
    const io = new Server<ClientToServerEvents, ServerToClientEvents>(http, {
        serveClient: false,
        cors: { origin: clientOrigin },
        allowRequest: (request, accept) => {
            const origin = request.headers.origin
            accept(null, origin === undefined || origin === clientOrigin)
        },
    })
    const pending = new PendingSessions()
    // 回線の切り替えで旧接続の切断検知が遅れている間は、席を渡さずに再試行を促す。
    const activeTokens = new Set<string>()
    let closing = false

    function publish(room: RoomView | null) {
        if (room) {
            io.to(channel(room.code)).emit('room:state', {
                ...room,
                pause: pending.pause(room.code),
            })
        }
    }

    // タイマーの実行が遅れても、各操作の受付前に期限を適用する。
    function expire(code: RoomCode) {
        const expired = pending.expired(code)
        const first = expired[0]
        if (!first) return
        const result = rooms.removeDisconnectedPlayers(
            code,
            first.playingGameId,
            expired.map((entry) => entry.playerId),
        )
        if (!result.ok) return
        for (const entry of expired) pending.remove(entry)
        publish(result.room)
    }

    function disconnect(session: Session) {
        const { code, playerId } = session
        expire(code)
        const result = rooms.getRoom(code, playerId)
        if (!result.ok) return
        const room = result.room
        pending.add(session, room.phase === 'playing' ? room.game.id : null, (roomCode) => {
            if (!closing) safely('timeout', () => expire(roomCode))
        })
        publish(room)
    }

    io.on('connection', (socket) => {
        let session: Session | undefined
        let prepared: { previous: string; next: Session } | undefined

        // 標準のメモリアダプターを使い、次のイベントを扱う前に検証・更新・配信を終える。
        function onCommand(
            event: keyof ClientToServerEvents,
            count: 0 | 1,
            handle: (data: unknown) => CommandReply | SessionReply,
        ) {
            socket.on(event, (...args: unknown[]) => {
                const ack = args.pop()
                if (closing || typeof ack !== 'function') return
                if (args.length !== count) return ack(invalidRequest)
                ack(safely(event, () => handle(args[0])))
            })
        }

        function bind(room: RoomView, playerId: PlayerId, next?: Session): SessionReply {
            session = next ?? issueSession(room.code, playerId)
            activeTokens.add(session.sessionToken)
            prepared = undefined
            socket.join(channel(room.code))
            publish(room)
            return { ok: true, playerId, sessionToken: session.sessionToken }
        }

        function enter(name: string, code?: RoomCode): SessionReply {
            if (session) return { ok: false, error: 'ALREADY_JOINED' }
            if (code !== undefined) expire(code.trim().toUpperCase())
            const player = { id: randomUUID(), name }
            const result =
                code === undefined ? rooms.createRoom(player) : rooms.joinRoom(code, player)
            return result.ok ? bind(result.room, player.id) : result
        }

        onCommand('room:create', 1, (request) => {
            if (!hasStrings(request, 'name')) return invalidRequest
            return enter(request.name)
        })
        onCommand('room:join', 1, (request) => {
            if (!hasStrings(request, 'code', 'name')) return invalidRequest
            return enter(request.name, request.code)
        })
        // 予約はこの接続だけで保持する。期限の延長、ルームへの参加、旧トークンの
        // 消費は行わず、実際の復帰時にもう一度本人と期限を検証する。
        onCommand('session:prepare', 1, (request) => {
            if (!hasStrings(request, 'sessionToken')) return invalidRequest
            if (session) return { ok: false, error: 'ALREADY_JOINED' }
            if (activeTokens.has(request.sessionToken))
                return { ok: false, error: 'SESSION_ACTIVE' }
            const entry = pending.find(request.sessionToken)
            if (!entry || entry.deadline <= Date.now()) return invalidSession
            const next = issueSession(entry.code, entry.playerId)
            prepared = { previous: entry.sessionToken, next }
            return { ok: true, playerId: next.playerId, sessionToken: next.sessionToken }
        })
        onCommand('session:resume', 1, (request) => {
            if (!hasStrings(request, 'sessionToken')) return invalidRequest
            const entry = pending.find(request.sessionToken)
            if (!entry) return invalidSession
            if (session) return { ok: false, error: 'ALREADY_JOINED' }
            const { code, playerId } = entry
            expire(code)
            if (pending.find(request.sessionToken) !== entry) return invalidSession
            const result = rooms.getRoom(code, playerId)
            if (!result.ok) return invalidSession
            pending.remove(entry)
            const next = prepared?.previous === entry.sessionToken ? prepared.next : undefined
            return bind(result.room, playerId, next)
        })

        function onMemberCommand(
            event: 'room:leave' | 'game:start' | 'game:submit' | 'game:rematch',
            update: (code: RoomCode, id: PlayerId, data: unknown) => RoomResult<RoomView | null>,
        ) {
            onCommand(event, event === 'game:submit' ? 1 : 0, (data) => {
                if (!session) return { ok: false, error: 'NOT_IN_ROOM' }
                const { code, playerId } = session
                expire(code)
                if (event !== 'room:leave' && pending.pause(code)) {
                    return { ok: false, error: 'GAME_PAUSED' }
                }
                const result = update(code, playerId, data)
                if (!result.ok) return result
                if (event === 'room:leave') {
                    socket.leave(channel(code))
                    activeTokens.delete(session.sessionToken)
                    session = undefined
                }
                publish(result.room)
                return { ok: true }
            })
        }

        onMemberCommand('room:leave', (code, id) => rooms.leaveRoom(code, id))
        onMemberCommand('game:start', (code, id) => rooms.startGame(code, id))
        onMemberCommand('game:submit', (code, id, data) => rooms.submitAction(code, id, data))
        onMemberCommand('game:rematch', (code, id) => rooms.rematch(code, id))
        socket.on('disconnect', () => {
            const current = session
            if (!current || closing) return
            activeTokens.delete(current.sessionToken)
            safely('disconnect', () => disconnect(current))
        })
    })

    return {
        http,
        async close() {
            closing = true
            activeTokens.clear()
            pending.close()
            await io.close()
        },
    }
}
