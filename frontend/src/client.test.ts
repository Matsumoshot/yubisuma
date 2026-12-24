import { afterEach, expect, it, vi } from 'vitest'
import { io } from 'socket.io-client'
import { createClient } from './client'

afterEach(() => vi.unstubAllGlobals())

function setup() {
    const socket = io('http://localhost:3000', { autoConnect: false, forceNew: true })
    vi.spyOn(socket, 'connect').mockReturnValue(socket)
    vi.spyOn(socket, 'disconnect').mockReturnValue(socket)
    Object.defineProperty(socket, 'connected', { value: true })
    const emit = vi.spyOn(socket, 'emit').mockReturnValue(socket)
    const storage = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
        getItem: storage.get.bind(storage),
        setItem: storage.set.bind(storage),
        removeItem: storage.delete.bind(storage),
    })
    const client = createClient(socket)
    const stop = client.subscribe(() => {})
    function fire(event: string, data?: unknown) {
        for (const listener of socket.listeners(event)) listener(data)
    }
    function reply(result: unknown) {
        const ack = emit.mock.calls.at(-1)?.at(-1)
        if (typeof ack !== 'function') throw Error('応答先なし')
        ack(null, result)
    }
    return { client, socket, emit, storage, fire, reply, stop }
}

it('再購読でもリスナーは各1件', () => {
    const { client, socket, stop } = setup()
    stop()
    const unsubscribe = client.subscribe(() => {})
    for (const event of ['room:state', 'connect', 'disconnect', 'connect_error'])
        expect(socket.listeners(event)).toHaveLength(1)
    unsubscribe()
    expect(socket.listeners('room:state')).toHaveLength(0)
})
it('先行配信を保持し、二重送信を防ぐ', () => {
    const { client, fire, reply, emit } = setup()
    client.create('あ')
    client.create('あ')
    expect(emit).toHaveBeenCalledTimes(1)
    fire('room:state', { code: 'ABC123' })
    expect(client.getSnapshot().id).toBeNull()
    reply({ ok: true, playerId: 'a', sessionToken: 'first' })
    expect(client.getSnapshot()).toMatchObject({ id: 'a', room: { code: 'ABC123' } })
})
it('復帰で更新し、期限切れで破棄', () => {
    const { client, fire, reply, storage, emit } = setup()
    client.join('あ', 'ABC123')
    reply({ ok: true, playerId: 'a', sessionToken: 'first' })
    fire('disconnect')
    fire('connect')
    expect(emit).toHaveBeenLastCalledWith(
        'session:prepare',
        { sessionToken: 'first' },
        expect.any(Function),
    )
    reply({ ok: true, playerId: 'a', sessionToken: 'second' })
    expect(emit).toHaveBeenLastCalledWith(
        'session:resume',
        { sessionToken: 'first' },
        expect.any(Function),
    )
    reply({ ok: true, playerId: 'a', sessionToken: 'second' })
    expect([...storage.values()]).toEqual(['second'])
    fire('disconnect')
    fire('connect')
    reply({ ok: false, error: 'INVALID_SESSION' })
    expect(storage.size).toBe(0)
    expect(client.getSnapshot().error).toContain('復帰期限')
})

it('復帰要求が届く前に切れたら元のトークンで準備し直し、遅れて届いた応答を無視する', () => {
    const { client, fire, reply, storage, emit } = setup()
    client.create('あ')
    reply({ ok: true, playerId: 'a', sessionToken: 'first' })
    fire('disconnect')
    fire('connect')
    reply({ ok: true, playerId: 'a', sessionToken: 'second' })
    const stale = emit.mock.calls.at(-1)?.at(-1)
    fire('disconnect')
    fire('connect')
    expect(emit).toHaveBeenLastCalledWith(
        'session:prepare',
        { sessionToken: 'second' },
        expect.any(Function),
    )
    reply({ ok: false, error: 'INVALID_SESSION' })
    expect(emit).toHaveBeenLastCalledWith(
        'session:prepare',
        { sessionToken: 'first' },
        expect.any(Function),
    )
    reply({ ok: true, playerId: 'a', sessionToken: 'third' })
    reply({ ok: true, playerId: 'a', sessionToken: 'third' })
    if (typeof stale !== 'function') throw Error('応答先なし')
    stale(null, { ok: false, error: 'INVALID_SESSION' })
    expect([...storage.values()]).toEqual(['third'])
    expect(client.getSnapshot()).toMatchObject({ id: 'a', busy: false, error: '' })
})

it('サーバー内部エラーは日本語で知らせ、操作を自動再送しない', () => {
    const { client, reply, emit } = setup()
    client.create('あ')
    reply({ ok: false, error: 'INTERNAL_ERROR' })
    expect(client.getSnapshot().error).toContain('サーバー')
    expect(emit).toHaveBeenCalledTimes(1)
})

it('前の接続を待つ間は操作できず、切断後は再試行を止める', () => {
    vi.useFakeTimers()
    try {
        const { client, reply, fire, emit, stop } = setup()
        client.create('あ')
        reply({ ok: true, playerId: 'a', sessionToken: 'first' })
        fire('disconnect')
        fire('connect')
        reply({ ok: false, error: 'SESSION_ACTIVE' })
        expect(client.getSnapshot().busy).toBe(true)
        client.command('game:start')
        expect(emit).toHaveBeenCalledTimes(2)
        vi.advanceTimersByTime(1000)
        expect(emit).toHaveBeenCalledTimes(3)
        expect(emit.mock.calls.at(-1)?.[0]).toBe('session:prepare')
        reply({ ok: false, error: 'SESSION_ACTIVE' })
        stop()
        vi.advanceTimersByTime(50000)
        expect(emit).toHaveBeenCalledTimes(3)
    } finally {
        vi.useRealTimers()
    }
})

it('元の画面が接続中のままなら待ち続けず、別の席の操作に移らない', () => {
    vi.useFakeTimers()
    try {
        const { client, fire, reply, storage } = setup()
        client.create('あ')
        reply({ ok: true, playerId: 'a', sessionToken: 'first' })
        fire('disconnect')
        fire('connect')
        vi.setSystemTime(Date.now() + 50_000)
        reply({ ok: false, error: 'SESSION_ACTIVE' })
        expect(client.getSnapshot()).toMatchObject({ busy: false, room: null, id: null })
        expect(client.getSnapshot().error).toContain('元の画面')
        expect(storage.size).toBe(0)
    } finally {
        vi.useRealTimers()
    }
})
