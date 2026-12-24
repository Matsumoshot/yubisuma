import { describe, expect, expectTypeOf, it } from 'vitest'
import type { FinishedGameView, PlayingGameView } from '../../../shared/src/game.js'
import { createGame } from '../../src/game/createGame.js'
import { createGameView } from '../../src/game/createGameView.js'
import type { PlayingGameState, TurnResult } from '../../src/game/types.js'

const initial = createGame({
    gameId: 'game-1',
    players: [
        { id: 'a', name: 'A' },
        { id: 'b', name: 'B' },
        { id: 'c', name: 'C' },
    ],
    firstDeclarerId: 'a',
})

const previous: TurnResult = {
    turnNumber: 1,
    declarerId: 'a',
    prediction: 4,
    totalThumbs: 3,
    isCorrect: false,
    revealedThumbs: { a: 1, b: 2, c: 0 },
    finishedPlayerId: null,
}

describe('createGameView', () => {
    it('開始時は全員が未確定で、公開型から内部の選択を参照できない', () => {
        expectTypeOf<PlayingGameView['turn']>().not.toHaveProperty('actions')
        expectTypeOf<PlayingGameView>().not.toHaveProperty('loserId')
        expectTypeOf<FinishedGameView>().not.toHaveProperty('turn')
        expect(createGameView(initial)).toStrictEqual({
            id: 'game-1',
            phase: 'playing',
            players: initial.players,
            turn: { turnNumber: 1, declarerId: 'a', submittedPlayerIds: [] },
            lastResult: null,
        })
    })

    it('親指・予想・提出順が違っても確定者が同じなら公開JSONは一致する', () => {
        const first: PlayingGameState = {
            ...initial,
            turn: {
                ...initial.turn,
                actions: {
                    c: { type: 'normal', thumbs: 0 },
                    a: { type: 'declare', thumbs: 0, prediction: 0 },
                },
            },
        }
        const second: PlayingGameState = {
            ...initial,
            turn: {
                ...initial.turn,
                actions: {
                    a: { type: 'declare', thumbs: 2, prediction: 6 },
                    c: { type: 'normal', thumbs: 2 },
                },
            },
        }

        const view = createGameView(first)
        expect(view).toStrictEqual({
            id: 'game-1',
            phase: 'playing',
            players: initial.players,
            turn: { turnNumber: 1, declarerId: 'a', submittedPlayerIds: ['a', 'c'] },
            lastResult: null,
        })
        expect(JSON.stringify(createGameView(second))).toBe(JSON.stringify(view))
    })

    it('直前の結果だけを公開し、現在の選択や内部専用の追加項目を含めない', () => {
        const state = {
            ...initial,
            privateKey: 'private',
            players: initial.players.map((player) => ({ ...player, cards: ['private'] })),
            turn: {
                turnNumber: 2,
                declarerId: 'b',
                actions: { b: { type: 'declare', thumbs: 0, prediction: 6 } },
                internalNote: 'private',
            },
            lastResult: {
                ...previous,
                internalNote: 'private',
                revealedThumbs: { ...previous.revealedThumbs, private: 1 },
            },
        } as const
        const before = structuredClone(state)
        const view = createGameView(state)
        expect(view).toStrictEqual({
            id: 'game-1',
            phase: 'playing',
            players: initial.players,
            turn: { turnNumber: 2, declarerId: 'b', submittedPlayerIds: ['b'] },
            lastResult: previous,
        })
        expect(JSON.stringify(view)).not.toContain('private')
        expect(view.players).not.toBe(state.players)
        for (const [index, player] of view.players.entries()) {
            expect(player).not.toBe(state.players[index])
        }
        expect(view.lastResult).not.toBe(state.lastResult)
        expect(view.lastResult?.revealedThumbs).not.toBe(state.lastResult.revealedThumbs)
        expect(state).toStrictEqual(before)
    })

    it.each([1, 2])('未解決のターン番号 %i が結果に紛れ込んでも公開しない', (turnNumber) => {
        const view = createGameView({ ...initial, lastResult: { ...previous, turnNumber } })
        expect(view.lastResult).toBeNull()
    })

    it('終了時は最終ターンの参加者の親指と敗者を公開し、入力用のターンを含めない', () => {
        const players = [
            { id: 'a', name: 'A', remainingHands: 0 },
            { id: 'b', name: 'B', remainingHands: 0 },
            { id: 'c', name: 'C', remainingHands: 1 },
        ] as const
        const lastResult: TurnResult = {
            turnNumber: 7,
            declarerId: 'b',
            prediction: 1,
            totalThumbs: 1,
            isCorrect: true,
            revealedThumbs: { b: 1, c: 0 },
            finishedPlayerId: 'b',
        }
        const state = {
            id: 'game-1',
            phase: 'finished',
            players: players.map((player) => ({ ...player, privateKey: 'private' })),
            loserId: 'c',
            lastResult: { ...lastResult, privateKey: 'private' },
            privateKey: 'private',
        } as const

        const view = createGameView(state)
        expect(view).toStrictEqual({
            id: 'game-1',
            phase: 'finished',
            players,
            loserId: 'c',
            lastResult,
        })
        expect(JSON.stringify(view)).not.toContain('private')
        expect(view.lastResult?.revealedThumbs).not.toBe(state.lastResult.revealedThumbs)
    })

    it('勝ち抜けた人や未参加者のID、継承したプロパティを確定者に含めない', () => {
        const state: PlayingGameState = {
            ...initial,
            players: [
                { id: 'a', name: 'A', remainingHands: 0 },
                { id: 'constructor', name: 'B', remainingHands: 2 },
                { id: '__proto__', name: 'C', remainingHands: 1 },
            ],
            turn: {
                turnNumber: 5,
                declarerId: 'constructor',
                actions: {
                    a: { type: 'normal', thumbs: 0 },
                    unknown: { type: 'normal', thumbs: 2 },
                    ['__proto__']: { type: 'normal', thumbs: 0 },
                },
            },
        }
        const view = createGameView(state)
        expect.assert(view.phase === 'playing')
        expect(view.turn.submittedPlayerIds).toEqual(['__proto__'])
    })
})
