import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { PlayingGameView } from '../../shared/src/game'
import { Match } from './Match'

const game: PlayingGameView = {
    id: 'test',
    phase: 'playing',
    players: [
        { id: 'A', name: 'そら', remainingHands: 1 },
        { id: 'B', name: 'あお', remainingHands: 2 },
    ],
    turn: { turnNumber: 2, declarerId: 'A', submittedPlayerIds: ['B'] },
    lastResult: null,
}

function render(id: string, view = game) {
    return renderToStaticMarkup(<Match game={view} id={id} host={false} disabled={false} />)
}
it('残り1本の宣言者が選べる親指は2通り、合計は0〜3本', () => {
    const html = render('A')
    expect(html.match(/aria-pressed/g)).toHaveLength(2)
    expect(html).toContain('value="3"')
    expect(html).not.toContain('value="4"')
})
it('確定後に操作できない', () => {
    expect(render('B')).not.toContain('<button')
})
it('解決済みの不正解と合計だけを結果画面に表示', () => {
    const html = render('B', {
        ...game,
        lastResult: {
            turnNumber: 1,
            declarerId: 'B',
            prediction: 2,
            totalThumbs: 1,
            isCorrect: false,
            finishedPlayerId: null,
            revealedThumbs: { A: 0, B: 1 },
        },
    })
    expect(html).toContain('不正解')
    expect(html).toContain('合計 1 本')
    expect(html).not.toContain('<button')
})
