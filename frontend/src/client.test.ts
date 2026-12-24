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
