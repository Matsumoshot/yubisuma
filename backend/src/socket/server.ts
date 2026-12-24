import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Server } from 'socket.io'
import type {
    ClientToServerEvents,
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
type Reply = (result: CommandReply | SessionReply) => void

// 型のないクライアントからも受け取るため、引数の数と応答先を実行時に検証する。
function command(count: 0 | 1, handle: (data: unknown, reply: Reply) => void) {
    return (...args: unknown[]) => {
        const ack = args.pop()
        if (typeof ack !== 'function') return
        if (args.length !== count) return ack(invalidRequest)
        handle(args[0], (result) => ack(result))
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
    const queues = new Map<RoomCode, Array<() => void>>()
    let closing = false

    // 標準のメモリアダプターで、検証・更新・配信をルームごとの受信順に完了させる。
    function enqueue(code: RoomCode, update?: () => void) {
        const queue = queues.get(code)
        if (queue) {
            if (update) queue.push(update)
            return
        }
        const tasks = update ? [update] : []
        queues.set(code, tasks)
        queueMicrotask(() => {
            try {
                if (closing) return
                // タイマーの実行が遅れた場合も、復帰や参加の受付前に期限を判定する。
                expire(code)
                for (const task of tasks) task()
            } finally {
                queues.delete(code)
            }
        })
    }

    function publish(room: RoomView | null) {
        if (room) {
            io.to(channel(room.code)).emit('room:state', {
                ...room,
                pause: pending.pause(room.code),
            })
        }
    }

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
        const result = rooms.getRoom(code, playerId)
        if (!result.ok) return
        const room = result.room
        pending.add(session, room.phase === 'playing' ? room.game.id : null, enqueue)
        publish(room)
    }

    io.on('connection', (socket) => {
        let session: Session | undefined

        function bind(room: RoomView, playerId: PlayerId, reply: Reply) {
            session = issueSession(room.code, playerId)
            socket.join(channel(room.code))
            publish(room)
            reply({ ok: true, playerId, sessionToken: session.sessionToken })
        }

        function enter(name: string, reply: Reply, code?: RoomCode) {
            if (!socket.connected) return
            if (session) return reply({ ok: false, error: 'ALREADY_JOINED' })
            const player = { id: randomUUID(), name }
            const result =
                code === undefined ? rooms.createRoom(player) : rooms.joinRoom(code, player)
            if (!result.ok) return reply(result)
            bind(result.room, player.id, reply)
        }

        socket.on(
            'room:create',
            command(1, (request, reply) => {
                if (!hasStrings(request, 'name')) return reply(invalidRequest)
                enter(request.name, reply)
            }),
        )
        socket.on(
            'room:join',
            command(1, (request, reply) => {
                if (!hasStrings(request, 'code', 'name')) return reply(invalidRequest)
                enqueue(request.code.trim().toUpperCase(), () =>
                    enter(request.name, reply, request.code),
                )
            }),
        )
        socket.on(
            'session:resume',
            command(1, (request, reply) => {
                if (!hasStrings(request, 'sessionToken')) return reply(invalidRequest)
                const entry = pending.find(request.sessionToken)
                if (!entry) return reply(invalidSession)
                const { code, playerId } = entry
                enqueue(code, () => {
                    if (!socket.connected) return
                    if (session) return reply({ ok: false, error: 'ALREADY_JOINED' })
                    if (pending.find(request.sessionToken) !== entry) return reply(invalidSession)
                    const result = rooms.getRoom(code, playerId)
                    if (!result.ok) return reply(invalidSession)
                    pending.remove(entry)
                    bind(result.room, playerId, reply)
                })
            }),
        )

        function onMemberCommand(
            event: 'room:leave' | 'game:start' | 'game:submit' | 'game:rematch',
            update: (code: RoomCode, id: PlayerId, data: unknown) => RoomResult<RoomView | null>,
        ) {
            const handler = command(event === 'game:submit' ? 1 : 0, (data, reply) => {
                const current = session
                if (!current) return reply({ ok: false, error: 'NOT_IN_ROOM' })
                const { code, playerId } = current
                enqueue(code, () => {
                    if (session !== current) return reply(invalidSession)
                    if (event !== 'room:leave' && pending.pause(code)) {
                        return reply({ ok: false, error: 'GAME_PAUSED' })
                    }
                    const result = update(code, playerId, data)
                    if (!result.ok) return reply(result)
                    if (event === 'room:leave') {
                        socket.leave(channel(code))
                        session = undefined
                    }
                    publish(result.room)
                    reply({ ok: true })
                })
            })
            socket.on(event, handler)
        }

        onMemberCommand('room:leave', (code, id) => rooms.leaveRoom(code, id))
        onMemberCommand('game:start', (code, id) => rooms.startGame(code, id))
        onMemberCommand('game:submit', (code, id, data) => rooms.submitAction(code, id, data))
        onMemberCommand('game:rematch', (code, id) => rooms.rematch(code, id))
        socket.on('disconnect', () => {
            const current = session
            if (!current || closing) return
            enqueue(current.code, () => {
                if (session === current) disconnect(current)
            })
        })
    })

    return {
        http,
        async close() {
            closing = true
            pending.close()
            await io.close()
        },
    }
}
