import { describe, expect, it, vi } from 'vitest'
import { startGame } from '../../src/room/startGame.js'

describe('startGame', () => {
    const players = [
        { id: 'c', name: '千夏' },
        { id: 'a', name: '明' },
        { id: 'b', name: '文' },
    ]

    it.each(players.map(({ id }, index) => ({ id, index })))(
        '抽選結果が $index のとき、入室順を保ったまま $id を宣言者にする',
        ({ id, index }) => {
            const drawIndex = vi.fn<(count: number) => number>(() => index)

            const game = startGame('game-1', players, drawIndex)

            expect(drawIndex).toHaveBeenCalledExactlyOnceWith(players.length)
            expect(game.turn.declarerId).toBe(id)
            expect(game.players.map((player) => player.id)).toEqual(['c', 'a', 'b'])
        },
    )

    it('既定の抽選でも参加者から宣言者を選ぶ', () => {
        const game = startGame('game-1', players)
        expect(players.map(({ id }) => id)).toContain(game.turn.declarerId)
    })

    it('候補がいなければ抽選しない', () => {
        const drawIndex = vi.fn<(count: number) => number>(() => 0)
        expect(() => startGame('game-1', [], drawIndex)).toThrow(RangeError)
        expect(drawIndex).not.toHaveBeenCalled()
    })

    it('範囲外の抽選結果では開始しない', () => {
        expect(() => startGame('game-1', players, () => players.length)).toThrow(RangeError)
    })
})
