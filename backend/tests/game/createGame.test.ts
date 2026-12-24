import { describe, expect, it } from 'vitest'
import { createGame } from '../../src/game/createGame.js'

function participants(count: number) {
    return Array.from({ length: count }, (_, index) => ({
        id: `p${index + 1}`,
        name: `参加者${index + 1}`,
    }))
}

describe('createGame', () => {
    it.each([2, 3, 4, 5, 6])('%i人で入室順を保ち、全員が手を2本持って開始する', (count) => {
        const players = participants(count)
        const firstDeclarerId = `p${count}`

        const game = createGame({ gameId: 'game-1', players, firstDeclarerId })

        expect(game).toStrictEqual({
            id: 'game-1',
            phase: 'playing',
            players: players.map(({ id, name }) => ({ id, name, remainingHands: 2 })),
            turn: { turnNumber: 1, declarerId: firstDeclarerId, actions: {} },
            lastResult: null,
        })
    })

    it.each([0, 1, 7])('%i人では開始できない', (count) => {
        expect(() =>
            createGame({ gameId: 'game-1', players: participants(count), firstDeclarerId: 'p1' }),
        ).toThrow(RangeError)
    })

    it('宣言者以外のプレイヤーIDが重複していても開始できない', () => {
        const players = [...participants(2), { id: 'p2', name: '別の参加者' }]

        expect(() => createGame({ gameId: 'game-1', players, firstDeclarerId: 'p1' })).toThrow(
            'プレイヤーIDが重複しています。',
        )
    })

    it('参加者にいない人を宣言者にできない', () => {
        expect(() =>
            createGame({ gameId: 'game-1', players: participants(2), firstDeclarerId: 'p3' }),
        ).toThrow('最初の宣言者が参加者に含まれていません。')
    })

    it('入力を変更せず、同じ入力から独立した同一内容の状態を作る', () => {
        const players = participants(3)
        const input = { gameId: 'game-1', players, firstDeclarerId: 'p2' }
        const first = createGame(input)
        const second = createGame(input)

        expect(players).toStrictEqual(participants(3))
        expect(first).toStrictEqual(second)
        expect(first.players).not.toBe(second.players)
        expect(first.turn.actions).not.toBe(second.turn.actions)
        for (const [index, player] of first.players.entries()) {
            expect(player).not.toBe(players[index])
            expect(player).not.toBe(second.players[index])
        }
    })
})
