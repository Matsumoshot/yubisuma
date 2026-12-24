import { useEffect, useState } from 'react'
import type { GameView, PlayingGameView, PublicTurnResult, ThumbCount } from '../../shared/src/game'
import { client } from './client'

const resultDuration = 3000
type Props = { game: GameView; id: string; disabled: boolean; host: boolean }

function Result({ game, result }: { game: GameView; result: PublicTurnResult }) {
    return (
        <section role="status">
            第{result.turnNumber}ターンの結果
            <h2>
                {game.players.find((p) => p.id === result.declarerId)?.name} の予想は
                {result.isCorrect ? '正解！' : '不正解'}
            </h2>
            <p>
                予想 {result.prediction} 本　／　合計 {result.totalThumbs} 本
            </p>
            {game.players.map((p) => {
                const count = result.revealedThumbs[p.id]
                return count === undefined ? null : (
                    <div className="row" key={p.id}>
                        {p.name}
                        {p.id === result.finishedPlayerId && ' · 勝ち抜け！'}
                        <b>
                            {'👍'.repeat(count)} {count}本
                        </b>
                    </div>
                )
            })}
        </section>
    )
}

function Controls({
    game,
    id,
    disabled,
}: {
    game: PlayingGameView
    id: string
    disabled: boolean
}) {
    const [thumbs, setThumbs] = useState<ThumbCount | null>(null)
    const [prediction, setPrediction] = useState<number | null>(null)
    const me = game.players.find((p) => p.id === id)
    const turn = game.turn
    const declare = turn.declarerId === id
    const max = game.players.reduce((sum, p) => sum + p.remainingHands, 0)
    if (!me?.remainingHands) return <p>勝ち抜け！ 観戦中です</p>
    if (turn.submittedPlayerIds.includes(id)) return <p>確定済み · 他の人を待っています</p>
    function confirm() {
        if (thumbs === null || disabled) return
        const request = { gameId: game.id, turnNumber: turn.turnNumber }
        if (!declare) client.submit({ ...request, action: { type: 'normal', thumbs } })
        else if (prediction !== null)
            client.submit({ ...request, action: { type: 'declare', thumbs, prediction } })
    }
    return (
        <fieldset disabled={disabled}>
            <legend>出す親指</legend>
            <div className="choices">
                {([0, 1, 2] as const).slice(0, me.remainingHands + 1).map((n) => (
                    <button key={n} aria-pressed={thumbs === n} onClick={() => setThumbs(n)}>
                        {'👍'.repeat(n) || '✊'} {n}本
                    </button>
                ))}
            </div>
            {declare && (
                <label>
                    全員の合計を予想
                    <select
                        value={prediction ?? ''}
                        onChange={(e) => setPrediction(Number(e.target.value))}
                    >
                        <option disabled value="">
                            選択してください
                        </option>
                        {Array.from({ length: max + 1 }, (_, n) => (
                            <option value={n} key={n}>
                                {n}本
                            </option>
                        ))}
                    </select>
                </label>
            )}
            <button
                disabled={thumbs === null || (declare && prediction === null)}
                onClick={confirm}
            >
                選択を確定
            </button>
        </fieldset>
    )
}

export function Match({ game, id, host, disabled }: Props) {
    const last = game.lastResult
    const [seen, setSeen] = useState(() => {
        try {
            return sessionStorage.getItem('yubisuma.result')
        } catch {
            return null
        }
    })
    const resultId = last ? game.id + '/' + last.turnNumber : null
    useEffect(() => {
        if (!resultId || resultId === seen || game.phase === 'finished') return
        try {
            sessionStorage.setItem('yubisuma.result', resultId)
        } catch {
            /* Keep the in-memory marker only. */
        }
        const timer = setTimeout(() => setSeen(resultId), resultDuration)
        return () => clearTimeout(timer)
    }, [resultId, seen, game.phase])
    if (game.phase === 'finished')
        return (
            <>
                <h2>敗者　{game.players.find((p) => p.id === game.loserId)?.name}</h2>
                <p>
                    勝ち抜け　
                    {game.players
                        .filter((p) => !p.remainingHands)
                        .map((p) => p.name + (p.id === id ? '（自分）' : ''))
                        .join('、')}
                </p>
                <Result game={game} result={game.lastResult} />
                {host ? (
                    <button disabled={disabled} onClick={() => client.command('game:rematch')}>
                        再戦する
                    </button>
                ) : (
                    <p>ホストの再戦を待っています</p>
                )}
            </>
        )
    if (last && seen !== resultId) return <Result game={game} result={last} />
    return (
        <>
            <h2>第{game.turn.turnNumber}ターン</h2>
            <section>
                {game.players.map((p) => (
                    <div className="row" key={p.id}>
                        <strong>
                            {p.name}
                            {id === p.id && '（自分）'}
                            {p.id === game.turn.declarerId && <b>宣言者</b>}
                        </strong>
                        <span>
                            {p.remainingHands > 0 && (
                                <>
                                    残り{p.remainingHands} {'✊'.repeat(p.remainingHands)}
                                </>
                            )}{' '}
                            {p.remainingHands
                                ? game.turn.submittedPlayerIds.includes(p.id)
                                    ? '確定済み'
                                    : '選択中'
                                : '勝ち抜け'}
                        </span>
                    </div>
                ))}
            </section>
            <section>
                <Controls key={game.turn.turnNumber} game={game} id={id} disabled={disabled} />
            </section>
        </>
    )
}
