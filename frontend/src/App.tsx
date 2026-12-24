import { useEffect, useState, useSyncExternalStore } from 'react'
import { client } from './client'
import { Match } from './Match'
import './App.css'

function Home({ disabled }: { disabled: boolean }) {
    const [name, setName] = useState('')
    const [code, setCode] = useState('')
    return (
        <>
            <h1>指スマ</h1>
            <p>親指の合計を当てよう！　2〜6人用</p>
            <section>
                <label>
                    プレイヤー名
                    <input
                        placeholder="名前を入力"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                    />
                </label>
                <button
                    disabled={disabled || !name.trim()}
                    onClick={() => client.create(name.trim())}
                >
                    ルームを作成
                </button>
                <hr />
                <label>
                    招待コード
                    <input
                        placeholder="英数字6文字"
                        autoCapitalize="characters"
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                    />
                </label>
                <button
                    className="secondary"
                    disabled={disabled || !name.trim() || !code.trim()}
                    onClick={() => client.join(name.trim(), code.trim())}
                >
                    ルームに参加
                </button>
            </section>
        </>
    )
}

function Invite({ code }: { code: string }) {
    const [message, setMessage] = useState('コピー')
    return (
        <section>
            招待コード
            <h2>
                <code>{code}</code>
            </h2>
            <button
                className="secondary"
                onClick={async () => {
                    try {
                        await navigator.clipboard.writeText(code)
                        setMessage('コピーしました')
                    } catch {
                        setMessage('コードを長押ししてコピーしてください')
                    }
                }}
            >
                {message}
            </button>
        </section>
    )
}

function Pause({ deadline }: { deadline: number }) {
    const [now, setNow] = useState(Date.now)
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 500)
        return () => clearInterval(timer)
    }, [])
    return (
        <aside>
            一時停止中 · 復帰期限まであと {Math.max(0, Math.ceil((deadline - now) / 1000))} 秒
        </aside>
    )
}

export default function App() {
    const { connected, busy, error, room, id } = useSyncExternalStore(
        client.subscribe,
        client.getSnapshot,
    )
    const disabled = !connected || busy
    const host = room?.hostId === id
    return (
        <main>
            <header>
                YUBISUMA <span>{connected ? (busy ? '送信中…' : '● 接続中') : '再接続中…'}</span>
            </header>
            {error && <aside role="alert">{error}</aside>}
            {room?.pause && <Pause deadline={room.pause.deadline} />}
            {!room || !id ? (
                <Home disabled={disabled} />
            ) : (
                <>
                    {room.pause &&
                        room.players
                            .filter((p) => room.pause?.disconnectedPlayerIds.includes(p.id))
                            .map((p) => <aside key={p.id}>{p.name} が切断中</aside>)}
                    {room.phase === 'waiting' ? (
                        <>
                            <Invite code={room.code} />
                            <section>
                                <h2>参加者　{room.players.length} / 6</h2>
                                {room.players.map((p) => (
                                    <div className="row" key={p.id}>
                                        <strong>
                                            {p.name}
                                            {p.id === id && '（自分）'}
                                        </strong>
                                        {p.id === room.hostId && <b>ホスト</b>}
                                    </div>
                                ))}
                                {host ? (
                                    <button
                                        disabled={
                                            disabled ||
                                            !!room.pause ||
                                            room.players.length < 2 ||
                                            room.players.length > 6
                                        }
                                        onClick={() => client.command('game:start')}
                                    >
                                        ゲーム開始
                                    </button>
                                ) : (
                                    <p>ホストの開始を待っています</p>
                                )}
                                <button
                                    className="secondary"
                                    disabled={disabled}
                                    onClick={() => client.command('room:leave')}
                                >
                                    退出
                                </button>
                            </section>
                        </>
                    ) : (
                        <Match
                            key={room.game.id}
                            game={room.game}
                            id={id}
                            host={host}
                            disabled={disabled || !!room.pause}
                        />
                    )}
                </>
            )}
        </main>
    )
}
