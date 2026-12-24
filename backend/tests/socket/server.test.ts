import { io, type Socket } from 'socket.io-client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
    ClientToServerEvents,
    RoomSnapshot,
    ServerToClientEvents,
    SessionReply,
} from '../../../shared/src/events.js'
import type { PlayerAction, SubmitActionRequest } from '../../../shared/src/game.js'
import { RoomManager } from '../../src/room/roomManager.js'
import { createGameServer } from '../../src/socket/server.js'

type Client = Socket<ServerToClientEvents, ClientToServerEvents>
let server: ReturnType<typeof createGameServer>
let rooms: RoomManager
let url: string
const clients = new Set<Client>()
const clientOrigin = 'http://localhost:5174'

beforeEach(async () => {
    // 招待コードは英字を含む値、宣言者は先頭に固定する。
    rooms = new RoomManager((limit) => (limit > 6 ? 35 : 0))
    server = createGameServer({ rooms, clientOrigin })
    await new Promise<void>((resolve, reject) => {
        server.http.once('error', reject)
        server.http.listen(0, '127.0.0.1', resolve)
    })
    const address = server.http.address()
    expect.assert(address && typeof address !== 'string')
    url = `http://127.0.0.1:${address.port}`
})

afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    for (const client of clients) client.disconnect()
    clients.clear()
    await server.close()
})

async function connect(transport: 'websocket' | 'polling' = 'websocket', origin?: string) {
    const socket: Client = io(url, {
        transports: [transport],
        extraHeaders: origin ? { Origin: origin } : {},
        forceNew: true,
        reconnection: false,
        ackTimeout: 2000,
    })
    clients.add(socket)
    const states: RoomSnapshot[] = []
    socket.on('room:state', (state) => states.push(state))
    await new Promise<void>((resolve, reject) => {
        socket.once('connect_error', reject)
        socket.once('connect', resolve)
    })
    return {
        socket,
        states,
        latest() {
            const state = states.at(-1)
            expect.assert(state)
            return state
        },
        next: () => new Promise<RoomSnapshot>((resolve) => socket.once('room:state', resolve)),
    }
}

function accepted(reply: SessionReply) {
    expect.assert(reply.ok)
    expect(reply).toStrictEqual({
        ok: true,
        playerId: expect.any(String),
        sessionToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    })
    return reply
}

async function enter(name: string, code?: string) {
    const client = await connect()
    const response =
        code === undefined
            ? await client.socket.emitWithAck('room:create', { name })
            : await client.socket.emitWithAck('room:join', { name, code })
    return { ...client, ...accepted(response) }
}

async function startDuel() {
    const host = await enter('明')
    const { code } = host.latest()
    const guest = await enter('文', code)
    const started = guest.next()
    expect(await host.socket.emitWithAck('game:start')).toStrictEqual({ ok: true })
    const room = host.latest()
    expect.assert(room.phase === 'playing')
    expect(await started).toStrictEqual(room)
    return { host, guest, code, game: room.game }
}

function input(gameId: string, turnNumber: number, action: PlayerAction): SubmitActionRequest {
    return { gameId, turnNumber, action }
}

const declaration = { type: 'declare', thumbs: 2, prediction: 3 } as const
const normal = { type: 'normal', thumbs: 1 } as const
const invalidSession = { ok: false, error: 'INVALID_SESSION' }
const invalidRequest = { ok: false, error: 'INVALID_REQUEST' }

// 接続済みクライアントのハートビート期限を越えないよう、仮想時刻を過去から進める。
function useReconnectClock() {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.now() - 120_000 })
    return Date.now()
}

describe('対戦中の切断と復帰', () => {
    it('最初の期限切れで未復帰者を全員除き、接続中の参加者だけを待機に戻す', async () => {
        const host = await enter('明')
        const { code } = host.latest()
        const guest = await enter('文', code)
        const third = await enter('千夏', code)
        const fourth = await enter('大輔', code)
        const late = await connect()
        const started = fourth.next()
        expect(await host.socket.emitWithAck('game:start')).toEqual({ ok: true })
        await started
        useReconnectClock()
        const first = fourth.next()
        host.socket.disconnect()
        await first
        vi.advanceTimersByTime(40_000)
        const second = fourth.next()
        third.socket.disconnect()
        await second
        const aborted = fourth.next()
        vi.advanceTimersByTime(20_000)
        expect(await aborted).toStrictEqual({
            code,
            phase: 'waiting',
            hostId: guest.playerId,
            pause: null,
            game: null,
            players: [
                { id: guest.playerId, name: '文' },
                { id: fourth.playerId, name: '大輔' },
            ],
        })
        expect(
            await late.socket.emitWithAck('session:resume', { sessionToken: third.sessionToken }),
        ).toEqual(invalidSession)
        expect(await guest.socket.emitWithAck('game:start')).toEqual({ ok: true })
        vi.advanceTimersByTime(40_000)
        const current = guest.latest()
        expect.assert(current.phase === 'playing')
        expect(
            await guest.socket.emitWithAck('game:submit', input(current.game.id, 1, declaration)),
        ).toStrictEqual({ ok: true })
    })

    it('確定内容を伏せて停止し、59,999ms後の復帰で同じターンを再開する', async () => {
        const { host, guest, game } = await startDuel()
        const returning = await connect()
        const outsider = await connect()
        const request = input(game.id, 1, declaration)
        const submitted = guest.next()
        expect(await host.socket.emitWithAck('game:submit', request)).toStrictEqual({ ok: true })
        const before = await submitted
        const now = useReconnectClock()
        const paused = guest.next()
        host.socket.io.engine.close()
        expect(await paused).toStrictEqual({
            ...before,
            pause: { disconnectedPlayerIds: [host.playerId], deadline: now + 60_000 },
        })
        const last = input(game.id, 1, normal)
        expect(await guest.socket.emitWithAck('game:submit', last)).toEqual({
            ok: false,
            error: 'GAME_PAUSED',
        })
        expect(
            await outsider.socket.emitWithAck('session:resume', { sessionToken: host.playerId }),
        ).toEqual(invalidSession)
        vi.advanceTimersByTime(59_999)
        const resumed = guest.next()
        const token = { sessionToken: host.sessionToken }
        const response = accepted(await returning.socket.emitWithAck('session:resume', token))
        expect(response.playerId).toBe(host.playerId)
        expect(response.sessionToken).not.toBe(host.sessionToken)
        expect(await resumed).toStrictEqual(before)
        expect(returning.latest()).toStrictEqual(before)
        expect(JSON.stringify(guest.states)).not.toMatch(/sessionToken|prediction|thumbs|actions/)
        expect(JSON.stringify(guest.states)).not.toContain(response.sessionToken)
        vi.advanceTimersByTime(1)
        expect(await outsider.socket.emitWithAck('session:resume', token)).toEqual(invalidSession)
        expect(await returning.socket.emitWithAck('game:submit', request)).toEqual({
            ok: false,
            error: 'ALREADY_SUBMITTED',
        })
        expect(await guest.socket.emitWithAck('game:submit', last)).toStrictEqual({ ok: true })
        expect(guest.latest().game?.lastResult).toMatchObject({
            prediction: 3,
            totalThumbs: 3,
            isCorrect: true,
        })
        const again = guest.next()
        returning.socket.disconnect()
        await again
        expect(await outsider.socket.emitWithAck('session:resume', token)).toEqual(invalidSession)
        const fresh = { sessionToken: response.sessionToken }
        expect(accepted(await outsider.socket.emitWithAck('session:resume', fresh)).playerId).toBe(
            host.playerId,
        )
    })

    it('準備だけでは席を移さず、復帰を確定した接続の新トークンだけが次回有効になる', async () => {
        const { host, guest } = await startDuel()
        const first = await connect()
        const second = await connect()
        const token = { sessionToken: guest.sessionToken }
        expect(await first.socket.emitWithAck('session:prepare', token)).toEqual({
            ok: false,
            error: 'SESSION_ACTIVE',
        })
        const paused = host.next()
        guest.socket.disconnect()
        const before = await paused
        const a = accepted(await first.socket.emitWithAck('session:prepare', token))
        const b = accepted(await second.socket.emitWithAck('session:prepare', token))
        expect(a.sessionToken).not.toBe(b.sessionToken)
        expect(b.sessionToken).not.toBe(guest.sessionToken)
        expect(
            await first.socket.emitWithAck('session:resume', { sessionToken: b.sessionToken }),
        ).toEqual(invalidSession)
        expect(await first.socket.emitWithAck('game:start')).toEqual({
            ok: false,
            error: 'NOT_IN_ROOM',
        })
        expect(host.latest()).toEqual(before)
        expect(second.states).toHaveLength(0)
        const resumed = host.next()
        expect(await second.socket.emitWithAck('session:resume', token)).toEqual(b)
        expect((await resumed).pause).toBeNull()
        const stopped = host.next()
        second.socket.disconnect()
        await stopped
        for (const sessionToken of [a.sessionToken, guest.sessionToken]) {
            expect(await first.socket.emitWithAck('session:resume', { sessionToken })).toEqual(
                invalidSession,
            )
        }
        expect(first.states).toHaveLength(0)
        const returned = accepted(
            await first.socket.emitWithAck('session:resume', { sessionToken: b.sessionToken }),
        )
        expect(returned.playerId).toBe(guest.playerId)
        expect(returned.sessionToken).not.toBe(b.sessionToken)
        expect(JSON.stringify(host.states)).not.toMatch(/sessionToken/)
    })

    it('復帰準備で60秒の期限を延長せず、期限後は予約済みの接続でも復帰できない', async () => {
        const { host, guest } = await startDuel()
        const other = await connect()
        const token = { sessionToken: guest.sessionToken }
        useReconnectClock()
        const paused = host.next()
        guest.socket.disconnect()
        await paused
        vi.advanceTimersByTime(59_999)
        const next = accepted(await other.socket.emitWithAck('session:prepare', token))
        const expired = host.next()
        vi.advanceTimersByTime(1)
        expect((await expired).phase).toBe('waiting')
        expect(await other.socket.emitWithAck('session:prepare', token)).toEqual(invalidSession)
        expect(await other.socket.emitWithAck('session:resume', token)).toEqual(invalidSession)
        expect(
            await other.socket.emitWithAck('session:resume', { sessionToken: next.sessionToken }),
        ).toEqual(invalidSession)
    })

    it('同じトークンで同時に復帰できるのは1接続だけ', async () => {
        const { host, guest } = await startDuel()
        const clients = await Promise.all([connect(), connect()])
        const paused = host.next()
        guest.socket.disconnect()
        await paused
        const replies = await Promise.all(
            clients.map(({ socket }) =>
                socket.emitWithAck('session:resume', { sessionToken: guest.sessionToken }),
            ),
        )
        expect(replies.filter((reply) => reply.ok)).toMatchObject([{ playerId: guest.playerId }])
        expect(replies.filter((reply) => !reply.ok)).toEqual([invalidSession])
        expect(clients.map((client) => client.states.length).sort()).toEqual([0, 1])
    })

    it('60秒で中断し、ホストを引き継いで新しい対戦を開始できる', async () => {
        const { host, guest, code, game } = await startDuel()
        const other = await startDuel()
        const late = await connect()
        useReconnectClock()
        const paused = guest.next()
        host.socket.disconnect()
        await paused
        vi.advanceTimersByTime(59_999)
        expect(await guest.socket.emitWithAck('game:start')).toEqual({
            ok: false,
            error: 'GAME_PAUSED',
        })
        const aborted = guest.next()
        vi.advanceTimersByTime(1)
        expect(await aborted).toStrictEqual({
            code,
            phase: 'waiting',
            hostId: guest.playerId,
            players: [{ id: guest.playerId, name: '文' }],
            game: null,
            pause: null,
        })
        expect(
            await late.socket.emitWithAck('session:resume', { sessionToken: host.sessionToken }),
        ).toEqual(invalidSession)
        expect(late.states).toHaveLength(0)
        const joined = accepted(await late.socket.emitWithAck('room:join', { code, name: '明' }))
        expect(joined.playerId).not.toBe(host.playerId)
        expect(await guest.socket.emitWithAck('game:start')).toStrictEqual({ ok: true })
        expect(guest.latest().game?.id).not.toBe(game.id)
        expect(await guest.socket.emitWithAck('game:submit', input(game.id, 1, normal))).toEqual({
            ok: false,
            error: 'INVALID_GAME',
        })
        expect(
            await other.host.socket.emitWithAck(
                'game:submit',
                input(other.game.id, 1, declaration),
            ),
        ).toStrictEqual({ ok: true })
        expect(other.host.latest().pause).toBeNull()
    })

    it('タイマーの実行が遅れても期限切れの復帰を受け付けない', async () => {
        const { host, guest } = await startDuel()
        const late = await connect()
        const now = useReconnectClock()
        const paused = host.next()
        guest.socket.disconnect()
        await paused
        vi.setSystemTime(now + 60_000)
        const aborted = host.next()
        expect(
            await late.socket.emitWithAck('session:resume', { sessionToken: guest.sessionToken }),
        ).toEqual(invalidSession)
        expect(await aborted).toMatchObject({ phase: 'waiting', pause: null, game: null })
    })

    it('複数人の切断後は最後の1人が戻るまで停止し、復帰済みの期限では中断しない', async () => {
        const host = await enter('明')
        const { code } = host.latest()
        const guest = await enter('文', code)
        const third = await enter('千夏', code)
        const firstBack = await connect()
        const lastBack = await connect()
        expect(await host.socket.emitWithAck('game:start')).toStrictEqual({ ok: true })
        const before = host.latest()
        const now = useReconnectClock()
        const first = host.next()
        guest.socket.disconnect()
        await first
        vi.advanceTimersByTime(10_000)
        const second = host.next()
        third.socket.disconnect()
        expect((await second).pause).toStrictEqual({
            disconnectedPlayerIds: [guest.playerId, third.playerId],
            deadline: now + 60_000,
        })
        const partial = host.next()
        accepted(
            await firstBack.socket.emitWithAck('session:resume', {
                sessionToken: guest.sessionToken,
            }),
        )
        expect((await partial).pause).toStrictEqual({
            disconnectedPlayerIds: [third.playerId],
            deadline: now + 70_000,
        })
        vi.advanceTimersByTime(50_000)
        expect(await firstBack.socket.emitWithAck('game:rematch')).toEqual({
            ok: false,
            error: 'GAME_PAUSED',
        })
        const resumed = host.next()
        accepted(
            await lastBack.socket.emitWithAck('session:resume', {
                sessionToken: third.sessionToken,
            }),
        )
        expect(await resumed).toStrictEqual(before)
        expect(lastBack.latest()).toStrictEqual(before)
    })
})

describe('待機中と終了後の席の保持', () => {
    it('待機中は空席への参加と退出を認め、期限切れの人だけを入室順から外す', async () => {
        const host = await enter('明')
        const { code } = host.latest()
        const guest = await enter('文', code)
        const third = await enter('千夏', code)
        const returning = await connect()
        const extra = await connect()
        const now = useReconnectClock()
        const first = third.next()
        host.socket.disconnect()
        expect(await first).toMatchObject({
            phase: 'waiting',
            hostId: host.playerId,
            pause: { deadline: now + 60_000 },
        })
        const joined = third.next()
        accepted(await extra.socket.emitWithAck('room:join', { name: '大輔', code }))
        expect((await joined).players).toHaveLength(4)
        const left = third.next()
        expect(await extra.socket.emitWithAck('room:leave')).toStrictEqual({ ok: true })
        expect((await left).players).toHaveLength(3)
        vi.advanceTimersByTime(10_000)
        const second = third.next()
        guest.socket.disconnect()
        await second
        const expired = third.next()
        vi.advanceTimersByTime(50_000)
        expect(await expired).toMatchObject({
            phase: 'waiting',
            hostId: guest.playerId,
            players: [{ id: guest.playerId }, { id: third.playerId }],
            pause: { disconnectedPlayerIds: [guest.playerId], deadline: now + 70_000 },
        })
        expect(
            await returning.socket.emitWithAck('session:resume', {
                sessionToken: host.sessionToken,
            }),
        ).toEqual(invalidSession)
        const session = accepted(
            await returning.socket.emitWithAck('session:resume', {
                sessionToken: guest.sessionToken,
            }),
        )
        expect(session.playerId).toBe(guest.playerId)
        expect(returning.latest().pause).toBeNull()
        expect(await returning.socket.emitWithAck('game:start')).toStrictEqual({ ok: true })
    })

    it('待機中の切断者を上限に含め、全員が戻るまで開始を拒否する', async () => {
        const host = await enter('明')
        const { code } = host.latest()
        const guest = await enter('文', code)
        const extra = await Promise.all(Array.from({ length: 5 }, () => connect()))
        const results = await Promise.all(
            extra.map(({ socket }, i) =>
                socket.emitWithAck('room:join', { code, name: `参加者${i}` }),
            ),
        )
        expect(results.filter((reply) => reply.ok)).toHaveLength(4)
        expect(results.filter((reply) => !reply.ok)).toEqual([{ ok: false, error: 'ROOM_FULL' }])
        expect(await host.socket.emitWithAck('game:rematch')).toEqual({
            ok: false,
            error: 'GAME_NOT_FINISHED',
        })
        const paused = host.next()
        guest.socket.disconnect()
        expect((await paused).players).toHaveLength(6)
        const returning = await connect()
        expect(await returning.socket.emitWithAck('room:join', { code, name: '追加' })).toEqual({
            ok: false,
            error: 'ROOM_FULL',
        })
        expect(await host.socket.emitWithAck('game:start')).toEqual({
            ok: false,
            error: 'GAME_PAUSED',
        })
        accepted(
            await returning.socket.emitWithAck('session:resume', {
                sessionToken: guest.sessionToken,
            }),
        )
        expect(await host.socket.emitWithAck('game:start')).toEqual({ ok: true })
        expect(host.latest().game?.players).toHaveLength(6)
    })

    it('終了後の復帰では最終結果を保ち、60秒を過ぎた場合は残った参加者を待機に戻す', async () => {
        const { host, guest, game } = await startDuel()
        const returning = await connect()
        for (const turn of [1, 2, 3]) {
            const [declarer, opponent] = turn === 2 ? [guest, host] : [host, guest]
            const declare = input(game.id, turn, { type: 'declare', thumbs: 0, prediction: 0 })
            const zero = input(game.id, turn, { type: 'normal', thumbs: 0 })
            expect(await opponent.socket.emitWithAck('game:submit', zero)).toEqual({ ok: true })
            expect(await declarer.socket.emitWithAck('game:submit', declare)).toEqual({ ok: true })
        }
        const before = host.latest()
        expect(before.phase).toBe('finished')
        useReconnectClock()
        const paused = host.next()
        guest.socket.disconnect()
        expect((await paused).game).toStrictEqual(before.game)
        expect(await host.socket.emitWithAck('game:rematch')).toEqual({
            ok: false,
            error: 'GAME_PAUSED',
        })
        vi.advanceTimersByTime(59_999)
        const resumed = host.next()
        accepted(
            await returning.socket.emitWithAck('session:resume', {
                sessionToken: guest.sessionToken,
            }),
        )
        expect(await resumed).toStrictEqual(before)
        expect(returning.latest()).toStrictEqual(before)
        const again = host.next()
        returning.socket.disconnect()
        await again
        const expired = host.next()
        vi.advanceTimersByTime(60_000)
        expect(await expired).toMatchObject({
            phase: 'waiting',
            pause: null,
            game: null,
            players: [{ id: host.playerId }],
        })
    })
})

describe('接続と参加者の対応付け', () => {
    it.each(['websocket', 'polling'] as const)(
        '%s で指定した接続元だけを許可する',
        async (transport) => {
            await expect(connect(transport, 'http://localhost:5173')).rejects.toThrow(
                /websocket error|xhr poll error/,
            )
            const { socket } = await connect(transport, clientOrigin)
            const session = accepted(await socket.emitWithAck('room:create', { name: '明' }))
            expect(session.playerId).not.toBe(socket.id)
        },
    )

    it('同じ接続の退出と新規作成を受信順に処理し、元のルームからの配信を止める', async () => {
        const host = await enter('明')
        const { code } = host.latest()
        const guest = await connect('polling')
        const first = accepted(await guest.socket.emitWithAck('room:join', { code, name: '文' }))

        // 先行する送信中に次の2操作を送り、同じpollingリクエストにまとめる。
        const [denied, left, created] = await Promise.all([
            guest.socket.emitWithAck('game:start'),
            guest.socket.emitWithAck('room:leave'),
            guest.socket.emitWithAck('room:create', { name: '文' }),
        ])
        expect(denied).toEqual({ ok: false, error: 'NOT_HOST' })
        expect(left).toStrictEqual({ ok: true })
        expect(accepted(created).playerId).not.toBe(first.playerId)
        const nextRoom = guest.latest()
        expect(nextRoom.code).not.toBe(code)
        await enter('千夏', code)
        expect(await host.socket.emitWithAck('game:start')).toStrictEqual({ ok: true })
        expect(await guest.socket.emitWithAck('game:start')).toEqual({
            ok: false,
            error: 'NOT_ENOUGH_PLAYERS',
        })
        expect(guest.states.map((room) => room.code)).toEqual([code, nextRoom.code])
    })

    it('招待コードで参加し、待機中の退出でホストを引き継ぎ、退出者の配信と権限を止める', async () => {
        const host = await enter('明')
        const { code } = host.latest()
        const guest = await enter('文', ` ${code.toLowerCase()} `)
        expect(guest.latest()).toStrictEqual({
            code,
            hostId: host.playerId,
            phase: 'waiting',
            game: null,
            pause: null,
            players: [
                { id: host.playerId, name: '明' },
                { id: guest.playerId, name: '文' },
            ],
        })
        expect(guest.sessionToken).not.toBe(host.sessionToken)
        expect(await guest.socket.emitWithAck('game:start')).toEqual({
            ok: false,
            error: 'NOT_HOST',
        })
        expect(await guest.socket.emitWithAck('room:create', { name: '別名' })).toEqual({
            ok: false,
            error: 'ALREADY_JOINED',
        })
        const changed = guest.next()
        expect(await host.socket.emitWithAck('room:leave')).toStrictEqual({ ok: true })
        expect(await changed).toMatchObject({
            hostId: guest.playerId,
            players: [{ id: guest.playerId }],
        })
        const third = await enter('千夏', code)
        expect(await guest.socket.emitWithAck('game:start')).toStrictEqual({ ok: true })
        expect(await host.socket.emitWithAck('game:start')).toEqual({
            ok: false,
            error: 'NOT_IN_ROOM',
        })
        expect(
            await host.socket.emitWithAck('session:resume', { sessionToken: host.sessionToken }),
        ).toEqual(invalidSession)
        expect(await host.socket.emitWithAck('room:join', { code, name: '明' })).toEqual({
            ok: false,
            error: 'ROOM_NOT_WAITING',
        })
        expect(host.states).toHaveLength(2)
        expect(third.states.at(0)?.players.map((p) => p.id)).toEqual([
            guest.playerId,
            third.playerId,
        ])
    })

    it('不正な形式、自己申告のID、使用中のトークンで操作できない', async () => {
        const { host, guest, code, game } = await startDuel()
        const outsider = await connect()
        const playerId = host.playerId
        const forged = { ...input(game.id, 1, declaration), playerId }
        expect(await guest.socket.emitWithAck('game:submit', forged)).toEqual(invalidRequest)
        expect(
            await guest.socket.emitWithAck('game:submit', input(game.id, 1, declaration)),
        ).toEqual({
            ok: false,
            error: 'NOT_DECLARER',
        })
        // @ts-expect-error 型定義を使わないクライアントの余分な引数
        expect(await guest.socket.emitWithAck('game:start', { playerId })).toEqual(invalidRequest)
        const join = { code, name: '明', playerId }
        expect(await outsider.socket.emitWithAck('room:join', join)).toEqual(invalidRequest)
        // @ts-expect-error 応答先がない要求は無視し、参加者を残さない
        outsider.socket.emit('room:create', { name: '未登録' })
        // @ts-expect-error null は実行時にも拒否する
        expect(await outsider.socket.emitWithAck('room:create', null)).toEqual(invalidRequest)
        expect(await outsider.socket.emitWithAck('game:submit', forged)).toEqual({
            ok: false,
            error: 'NOT_IN_ROOM',
        })
        for (const sessionToken of [playerId, host.sessionToken, 'invalid']) {
            expect(await outsider.socket.emitWithAck('session:resume', { sessionToken })).toEqual(
                invalidSession,
            )
        }
        expect(outsider.states).toHaveLength(0)
        expect(guest.latest().game).toStrictEqual(game)
    })

    it('内部例外の詳細を応答に含めず、同じ接続で次の操作を処理する', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        const { host, guest, game } = await startDuel()
        const request = input(game.id, 1, declaration)
        vi.spyOn(rooms, 'submitAction').mockImplementationOnce(() => {
            throw new Error(`内部例外 ${host.sessionToken}`)
        })
        const count = host.states.length
        expect(await host.socket.emitWithAck('game:submit', request)).toStrictEqual({
            ok: false,
            error: 'INTERNAL_ERROR',
        })
        expect(log).toHaveBeenCalledTimes(1)
        expect(log).toHaveBeenCalledWith(expect.stringContaining('game:submit'))
        expect(log.mock.calls[0]?.[0]).not.toContain(host.sessionToken)
        expect(host.states).toHaveLength(count)
        const submitted = guest.next()
        expect(await host.socket.emitWithAck('game:submit', request)).toStrictEqual({ ok: true })
        expect((await submitted).game).toStrictEqual({
            ...game,
            turn: { ...game.turn, submittedPlayerIds: [host.playerId] },
        })
    })
})

describe('ルームごとの配信とターン進行', () => {
    it('不正な選択を確定・配信せず、同じターンで正しい宣言を受け付ける', async () => {
        const { host, guest, game } = await startDuel()
        const request = input(game.id, 1, declaration)
        const count = host.states.length
        const cases = [
            [null, 'INVALID_ACTION'],
            [[], 'INVALID_ACTION'],
            [{ ...declaration, playerId: guest.playerId }, 'INVALID_ACTION'],
            [{ ...declaration, thumbs: '2' }, 'INVALID_THUMBS'],
            [{ ...declaration, prediction: -1 }, 'INVALID_PREDICTION'],
            [{ ...declaration, prediction: 4.5 }, 'INVALID_PREDICTION'],
            [{ ...declaration, prediction: 5 }, 'INVALID_PREDICTION'],
        ] as const
        for (const [action, error] of cases) {
            // @ts-expect-error 共有型を経由しない入力も通信先で検証する
            const reply = await host.socket.emitWithAck('game:submit', { ...request, action })
            expect(reply).toStrictEqual({ ok: false, error })
        }
        expect(host.states).toHaveLength(count)
        const submitted = guest.next()
        expect(await host.socket.emitWithAck('game:submit', request)).toStrictEqual({ ok: true })
        expect((await submitted).game).toStrictEqual({
            ...game,
            turn: { ...game.turn, submittedPlayerIds: [host.playerId] },
        })
    })

    it('3人対戦で勝ち抜けた人も確定状況と最終結果を観戦し、全員で再戦できる', async () => {
        const host = await enter('明')
        const { code } = host.latest()
        const guest = await enter('文', code)
        const third = await enter('千夏', code)
        expect(await host.socket.emitWithAck('game:start')).toStrictEqual({ ok: true })
        const initial = host.latest()
        expect.assert(initial.phase === 'playing')
        const gameId = initial.game.id
        const players = [host, guest, third]

        // 全員0本で4回正解し、最初の宣言者であるホストが勝ち抜ける。
        for (const [index, declarer] of [host, guest, third, host].entries()) {
            for (const player of players) {
                const action: PlayerAction =
                    player === declarer
                        ? { type: 'declare', thumbs: 0, prediction: 0 }
                        : { type: 'normal', thumbs: 0 }
                const request = input(gameId, index + 1, action)
                expect(await player.socket.emitWithAck('game:submit', request)).toEqual({
                    ok: true,
                })
            }
        }
        const last = input(gameId, 5, normal)
        expect(await host.socket.emitWithAck('game:submit', last)).toEqual({
            ok: false,
            error: 'PLAYER_ALREADY_FINISHED',
        })
        const spectator = host.latest()
        expect.assert(spectator.phase === 'playing')
        expect(spectator.game.lastResult?.finishedPlayerId).toBe(host.playerId)
        const submitted = host.next()
        const declare = input(gameId, 5, { type: 'declare', thumbs: 1, prediction: 2 })
        expect(await guest.socket.emitWithAck('game:submit', declare)).toEqual({ ok: true })
        expect(await submitted).toStrictEqual({
            ...spectator,
            game: {
                ...spectator.game,
                turn: {
                    turnNumber: 5,
                    declarerId: guest.playerId,
                    submittedPlayerIds: [guest.playerId],
                },
            },
        })
        const finished = host.next()
        expect(await third.socket.emitWithAck('game:submit', last)).toEqual({ ok: true })
        expect(await finished).toStrictEqual(third.latest())
        expect(host.latest().game).toMatchObject({
            phase: 'finished',
            loserId: third.playerId,
            lastResult: {
                turnNumber: 5,
                prediction: 2,
                totalThumbs: 2,
                finishedPlayerId: guest.playerId,
            },
        })
        expect(await third.socket.emitWithAck('game:submit', last)).toEqual({
            ok: false,
            error: 'GAME_ALREADY_FINISHED',
        })
        const replay = third.next()
        expect(await host.socket.emitWithAck('game:rematch')).toStrictEqual({ ok: true })
        const newGameId = (await replay).game?.id
        expect(newGameId).not.toBe(gameId)
        expect(host.latest()).toStrictEqual({
            ...initial,
            game: { ...initial.game, id: newGameId },
        })
        expect(await guest.socket.emitWithAck('game:submit', last)).toEqual({
            ok: false,
            error: 'INVALID_GAME',
        })
        for (const player of [guest, third]) {
            expect(player.states.filter((room) => room.game)).toStrictEqual(
                host.states.filter((room) => room.game),
            )
        }
    })

    it('本人を含む全員に公開項目だけを配信し、別ルームには送信しない', async () => {
        const { host, guest, game, code } = await startDuel()
        const other = await startDuel()
        const request = input(game.id, 1, declaration)
        expect(await host.socket.emitWithAck('game:submit', request)).toStrictEqual({ ok: true })
        expect(
            await guest.socket.emitWithAck('game:submit', input(other.game.id, 1, normal)),
        ).toEqual({
            ok: false,
            error: 'INVALID_GAME',
        })
        const turn = {
            turnNumber: 1,
            declarerId: host.playerId,
            submittedPlayerIds: [host.playerId],
        }
        expect(guest.latest()).toStrictEqual({
            code,
            phase: 'playing',
            hostId: host.playerId,
            pause: null,
            players: [
                { id: host.playerId, name: '明' },
                { id: guest.playerId, name: '文' },
            ],
            game: {
                id: game.id,
                phase: 'playing',
                turn,
                lastResult: null,
                players: [
                    { id: host.playerId, name: '明', remainingHands: 2 },
                    { id: guest.playerId, name: '文', remainingHands: 2 },
                ],
            },
        })
        expect(host.latest()).toStrictEqual(guest.latest())
        expect(
            await guest.socket.emitWithAck('game:submit', input(game.id, 1, normal)),
        ).toStrictEqual({ ok: true })
        expect(guest.latest().game?.lastResult).toMatchObject({
            prediction: 3,
            totalThumbs: 3,
            isCorrect: true,
            revealedThumbs: { [host.playerId]: 2, [guest.playerId]: 1 },
        })
        expect(await other.host.socket.emitWithAck('game:submit', request)).toEqual({
            ok: false,
            error: 'INVALID_GAME',
        })
        expect(other.host.latest().game).toStrictEqual(other.game)
        for (const client of [host, guest, other.host, other.guest]) {
            expect(client.states.every((state) => state.code === client.latest().code)).toBe(true)
            const json = JSON.stringify(client.states)
            expect(json).not.toMatch(/"(actions|sessionToken|socketId|thumbs)"\s*:/)
            for (const player of [host, guest, other.host, other.guest]) {
                expect(json).not.toContain(player.sessionToken)
            }
        }
    })

    it('同時送信と重複操作を順に処理し、終了後はホストだけが同じ参加者で再戦できる', async () => {
        const { host, guest, game } = await startDuel()
        const first = input(game.id, 1, { type: 'declare', thumbs: 0, prediction: 0 })
        const replies = await Promise.all([
            host.socket.emitWithAck('game:submit', first),
            host.socket.emitWithAck('game:submit', first),
        ])
        expect(replies).toStrictEqual([{ ok: true }, { ok: false, error: 'ALREADY_SUBMITTED' }])
        const last = input(game.id, 1, { type: 'normal', thumbs: 0 })
        expect(
            await Promise.all([
                guest.socket.emitWithAck('game:submit', last),
                guest.socket.emitWithAck('game:submit', last),
            ]),
        ).toStrictEqual([{ ok: true }, { ok: false, error: 'INVALID_TURN' }])
        for (const turn of [2, 3]) {
            const [declarer, opponent] = turn === 2 ? [guest, host] : [host, guest]
            const results = await Promise.all([
                declarer.socket.emitWithAck('game:submit', { ...first, turnNumber: turn }),
                opponent.socket.emitWithAck('game:submit', { ...last, turnNumber: turn }),
            ])
            expect(results).toStrictEqual([{ ok: true }, { ok: true }])
        }
        expect(await guest.socket.emitWithAck('game:rematch')).toEqual({
            ok: false,
            error: 'NOT_HOST',
        })
        expect(guest.latest().game).toMatchObject({
            phase: 'finished',
            loserId: guest.playerId,
            lastResult: { turnNumber: 3 },
        })
        expect(await host.socket.emitWithAck('game:rematch')).toStrictEqual({ ok: true })
        expect(await guest.socket.emitWithAck('game:submit', last)).toEqual({
            ok: false,
            error: 'INVALID_GAME',
        })
        const replay = host.latest()
        expect(replay.game?.id).not.toBe(game.id)
        expect(replay.game).toStrictEqual({ ...game, id: replay.game?.id })
        expect(guest.latest()).toStrictEqual(replay)
        const updates = host.states.filter((state) => state.game?.id === game.id)
        expect(updates).toHaveLength(7)
        expect(updates).toStrictEqual(guest.states.filter((state) => state.game?.id === game.id))
    })
})
