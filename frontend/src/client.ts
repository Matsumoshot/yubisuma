import { io, type Socket } from 'socket.io-client'
import type {
    ClientToServerEvents,
    ServerToClientEvents,
    RoomSnapshot,
    SessionReply,
    CommandReply,
} from '../../shared/src/events'
import type { SubmitActionRequest } from '../../shared/src/game'
import { messages } from './messages'

type Connection = Socket<ServerToClientEvents, ClientToServerEvents>
type State = {
    room: RoomSnapshot | null
    id: string | null
    connected: boolean
    busy: boolean
    error: string
}
const connectionError = 'サーバーに接続できません。再試行中です'
const key = 'yubisuma.session'

export function createClient(socket: Connection) {
    let state: State = { room: null, id: null, connected: false, busy: false, error: '' }
    let token: string | null = null
    try {
        token = sessionStorage.getItem(key)
    } catch {
        /* Storage may be blocked */
    }
    let notify = () => {}
    let generation = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    function update(patch: Partial<State>) {
        state = { ...state, ...patch }
        notify()
    }
    function save(value: string | null) {
        token = value
        try {
            if (value) sessionStorage.setItem(key, value)
            else sessionStorage.removeItem(key)
        } catch {
            update({ error: 'このブラウザでは再読み込み後の復帰ができません' })
        }
    }

    type Response = SessionReply | CommandReply
    type Ack = (error: Error | null, result: Response) => void
    function handleReply(result: Response, leave = false) {
        if (!result.ok) {
            if (result.error === 'INVALID_SESSION' || result.error === 'NOT_IN_ROOM') {
                save(null)
                update({ room: null, id: null })
            }
            update({ error: messages[result.error] })
        } else if ('sessionToken' in result) {
            save(result.sessionToken)
            update({ id: result.playerId })
        } else if (leave) {
            save(null)
            update({ room: null, id: null })
        }
    }

    function send(emit: (ack: Ack) => void, done: (result: Response) => void = handleReply) {
        if (!socket.connected || state.busy) return
        const request = ++generation
        update({ busy: true, error: '' })
        emit((error, result) => {
            if (request !== generation) return
            update({ busy: false })
            if (error) {
                update({ error: '応答がタイムアウトしました。再接続します' })
                socket.disconnect().connect()
                return
            }
            done(result)
        })
    }

    // Socket.IO の既定の死活監視（25秒 + 20秒）を待てるようにする。
    function prepare(sessionToken: string, previous?: string, waitUntil = Date.now() + 50_000) {
        send(
            (ack) => socket.timeout(8000).emit('session:prepare', { sessionToken }, ack),
            (result) => {
                if (!result.ok && result.error === 'SESSION_ACTIVE') {
                    if (Date.now() >= waitUntil) {
                        save(null)
                        update({
                            room: null,
                            id: null,
                            error: '前の接続が続いています。元の画面を確認してください',
                        })
                        return
                    }
                    update({ busy: true, error: messages.SESSION_ACTIVE })
                    retry = setTimeout(() => {
                        update({ busy: false })
                        prepare(sessionToken, previous, waitUntil)
                    }, 1000)
                    return
                }
                if (!result.ok && result.error === 'INVALID_SESSION' && previous) {
                    // 前回の復帰要求がサーバーに届いていなければ、元の席がまだ有効。
                    prepare(previous, undefined, waitUntil)
                    return
                }
                if (!result.ok || !('sessionToken' in result)) return handleReply(result)
                // Base64URL に含まれない区切りで新旧を一度に保存。応答時に新しい方だけを残す。
                save(result.sessionToken + '.' + sessionToken)
                send((ack) => socket.timeout(8000).emit('session:resume', { sessionToken }, ack))
            },
        )
    }
    function connect() {
        update({ connected: true, error: state.error === connectionError ? '' : state.error })
        if (token) {
            const [current, previous] = token.split('.', 2)
            prepare(current, previous)
        }
    }
    function disconnect() {
        clearTimeout(retry)
        generation++
        update({ connected: false, busy: false })
    }
    function receive(room: RoomSnapshot) {
        update({ room })
    }
    function failed() {
        update({ error: connectionError })
    }
    function subscribe(listener: () => void) {
        notify = listener
        socket
            .on('room:state', receive)
            .on('connect', connect)
            .on('disconnect', disconnect)
            .on('connect_error', failed)
        socket.connect()
        return () => {
            notify = () => {}
            socket
                .off('room:state', receive)
                .off('connect', connect)
                .off('disconnect', disconnect)
                .off('connect_error', failed)
            disconnect()
            socket.disconnect()
        }
    }
    return {
        subscribe,
        getSnapshot: () => state,
        create: (name: string) =>
            send((ack) => socket.timeout(8000).emit('room:create', { name }, ack)),
        join: (name: string, code: string) =>
            send((ack) => socket.timeout(8000).emit('room:join', { name, code }, ack)),
        command: (event: 'room:leave' | 'game:start' | 'game:rematch') =>
            send(
                (ack) => socket.timeout(8000).emit(event, ack),
                (reply) => handleReply(reply, event === 'room:leave'),
            ),
        submit: (request: SubmitActionRequest) =>
            send((ack) => socket.timeout(8000).emit('game:submit', request, ack)),
    }
}
export const client = createClient(
    io(import.meta.env.VITE_SERVER_URL || 'http://localhost:3000', { autoConnect: false }),
)
