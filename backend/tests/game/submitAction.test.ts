import { describe, expect, it } from 'vitest'
import { createGame } from '../../src/game/createGame.js'
import { allPlayersSubmitted, submitAction } from '../../src/game/submitAction.js'
import type {
    ActionErrorCode,
    GameState,
    PlayingGameState,
    SubmitActionRequest,
} from '../../src/game/types.js'

const current: PlayingGameState = {
    id: 'game-1',
    phase: 'playing',
    players: [
        { id: 'a', name: 'A', remainingHands: 0 },
        { id: 'c', name: 'C', remainingHands: 2 },
        { id: 'b', name: 'B', remainingHands: 1 },
    ],
    turn: { turnNumber: 5, declarerId: 'c', actions: {} },
    lastResult: {
        turnNumber: 4,
        declarerId: 'a',
        prediction: 2,
        totalThumbs: 2,
        isCorrect: true,
        revealedThumbs: { a: 1, b: 1, c: 0 },
        finishedPlayerId: 'a',
    },
}

const request: SubmitActionRequest = {
    gameId: current.id,
    turnNumber: current.turn.turnNumber,
    action: { type: 'normal', thumbs: 0 },
}

function rejectionCode(state: GameState, playerId: string, input: unknown): ActionErrorCode {
    const before = structuredClone(state)
    const result = submitAction(state, playerId, input)
    expect.assert(!result.ok)
    expect(state).toStrictEqual(before)
    return result.error
}

describe('submitAction', () => {
    it.each([2, 3, 4, 5, 6])('%i人全員が確定した時点でのみ次のターンへ進む', (count) => {
        const players = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `P${i}` }))
        let state = createGame({ gameId: 'game-2', players, firstDeclarerId: 'p0' })
        expect(allPlayersSubmitted(state)).toBe(false)

        for (const [index, player] of players.slice(0, -1).entries()) {
            const before = structuredClone(state)
            const input: SubmitActionRequest = {
                gameId: state.id,
                turnNumber: 1,
                action:
                    index === 0
                        ? { type: 'declare', thumbs: 0, prediction: 0 }
                        : { type: 'normal', thumbs: 0 },
            }
            const result = submitAction(state, player.id, input)
            expect.assert(result.ok && !result.allSubmitted)
            expect(result.state.turn.actions).toStrictEqual({
                ...before.turn.actions,
                [player.id]: input.action,
            })
            expect(result.state.turn.turnNumber).toBe(1)
            expect(result.state.lastResult).toBeNull()
            expect(result.state.players).toStrictEqual(before.players)
            expect(state).toStrictEqual(before)
            state = result.state
        }

        const before = structuredClone(state)
        const last = submitAction(state, `p${count - 1}`, {
            gameId: state.id,
            turnNumber: 1,
            action: { type: 'normal', thumbs: 0 },
        })
        expect.assert(last.ok && last.allSubmitted && last.state.phase === 'playing')
        expect(state).toStrictEqual(before)
        state = last.state
        expect(state.turn).toStrictEqual({ turnNumber: 2, declarerId: 'p1', actions: {} })
        expect(allPlayersSubmitted(state)).toBe(false)
        expect(state.lastResult).toStrictEqual({
            turnNumber: 1,
            declarerId: 'p0',
            prediction: 0,
            totalThumbs: 0,
            isCorrect: true,
            revealedThumbs: Object.fromEntries(players.map(({ id }) => [id, 0])),
            finishedPlayerId: null,
        })
        expect(state.players.map((player) => player.remainingHands)).toEqual(
            players.map((_, index) => (index === 0 ? 1 : 2)),
        )
    })

    it('勝ち抜けた人を待たずに解決し、最後の宣言が再送されても手を二度減らさない', () => {
        const first = submitAction(current, 'b', request)
        expect.assert(first.ok && !first.allSubmitted)
        expect(first.state.lastResult).toStrictEqual(current.lastResult)

        const action = { type: 'declare', thumbs: 1, prediction: 1 }
        const last = submitAction(first.state, 'c', { ...request, action })
        expect.assert(last.ok && last.allSubmitted && last.state.phase === 'playing')
        expect(last.state.players.map((player) => player.remainingHands)).toEqual([0, 1, 1])
        expect(last.state.turn).toStrictEqual({ turnNumber: 6, declarerId: 'b', actions: {} })
        expect(last.state.lastResult).toStrictEqual({
            turnNumber: 5,
            declarerId: 'c',
            prediction: 1,
            totalThumbs: 1,
            isCorrect: true,
            revealedThumbs: { c: 1, b: 0 },
            finishedPlayerId: null,
        })
        expect(first.state.turn.actions).toStrictEqual({ b: request.action })
        expect(rejectionCode(last.state, 'c', { ...request, action })).toBe('INVALID_TURN')
    })

    it.each([2, 3, 4, 5, 6])(
        '%i人対戦を開始から終了まで進め、最終入力の再送を拒否する',
        (count) => {
            const players = Array.from({ length: count }, (_, i) => ({
                id: `p${i}`,
                name: `P${i}`,
            }))
            let state: GameState = createGame({ gameId: 'match', players, firstDeclarerId: 'p0' })
            // 全員が毎回0本で正解し、2周目は宣言した順に勝ち抜ける。
            const order = [...players, ...players.slice(0, -1)]
            for (const [index, declarer] of order.entries()) {
                expect.assert(state.phase === 'playing')
                expect(state.turn).toStrictEqual({
                    turnNumber: index + 1,
                    declarerId: declarer.id,
                    actions: {},
                })
                const participants = players.slice(Math.max(0, index - count))
                for (const player of participants) {
                    const input: SubmitActionRequest = {
                        gameId: 'match',
                        turnNumber: index + 1,
                        action:
                            player.id === declarer.id
                                ? { type: 'declare', thumbs: 0, prediction: 0 }
                                : { type: 'normal', thumbs: 0 },
                    }
                    const result = submitAction(state, player.id, input)
                    expect.assert(result.ok)
                    expect(result.allSubmitted).toBe(player === participants.at(-1))
                    state = result.state
                }
                expect(state.lastResult?.turnNumber).toBe(index + 1)
                expect(state.lastResult?.finishedPlayerId).toBe(index < count ? null : declarer.id)
            }

            expect.assert(state.phase === 'finished')
            const loserId = `p${count - 1}`
            expect(state.loserId).toBe(loserId)
            expect(
                state.players.filter((player) => player.remainingHands > 0).map((p) => p.id),
            ).toEqual([loserId])
            expect(state.lastResult.revealedThumbs).toStrictEqual({
                [`p${count - 2}`]: 0,
                [loserId]: 0,
            })
            const replay = { ...request, gameId: 'match', turnNumber: order.length }
            expect(rejectionCode(state, loserId, replay)).toBe('GAME_ALREADY_FINISHED')
        },
    )

    it('送信後に入力オブジェクトを変更しても確定済みの値は変わらない', () => {
        const action = { type: 'declare', thumbs: 2, prediction: 3 }
        const result = submitAction(current, 'c', { ...request, action })
        expect.assert(result.ok && !result.allSubmitted)
        action.thumbs = 0
        action.prediction = 0
        expect(result.state.turn.actions.c).toStrictEqual({
            type: 'declare',
            thumbs: 2,
            prediction: 3,
        })
    })

    it('二重送信で0本の選択を上書きできない', () => {
        const first = submitAction(current, 'b', request)
        expect.assert(first.ok)
        const change = { ...request, action: { type: 'normal', thumbs: 1 } }
        expect(rejectionCode(first.state, 'b', change)).toBe('ALREADY_SUBMITTED')
    })

    it('残り1本で2本を出そうとした後も有効な入力を受け付ける', () => {
        const invalid = { ...request, action: { type: 'normal', thumbs: 2 } }
        expect(rejectionCode(current, 'b', invalid)).toBe('INVALID_THUMBS')
        expect(submitAction(current, 'b', request).ok).toBe(true)
    })

    it('不正な予想では親指だけを確定せず、正しい宣言で再送できる', () => {
        const first = submitAction(current, 'b', request)
        expect.assert(first.ok && !first.allSubmitted)
        const action = { type: 'declare', thumbs: 1, prediction: 4 }
        expect(rejectionCode(first.state, 'c', { ...request, action })).toBe('INVALID_PREDICTION')
        expect(allPlayersSubmitted(first.state)).toBe(false)

        const retry = submitAction(first.state, 'c', {
            ...request,
            action: { ...action, prediction: 3 },
        })
        expect.assert(retry.ok)
        expect(retry.allSubmitted).toBe(true)
    })

    it.each([4, 6, '5', 5.5])('現在のターンと異なる %s を拒否する', (turnNumber) => {
        expect(rejectionCode(current, 'b', { ...request, turnNumber })).toBe('INVALID_TURN')
    })

    it('別のゲームへの入力を拒否する', () => {
        expect(rejectionCode(current, 'b', { ...request, gameId: 'other' })).toBe('INVALID_GAME')
    })

    it('参加していない人の入力を拒否する', () => {
        expect(rejectionCode(current, 'unknown', request)).toBe('PLAYER_NOT_FOUND')
    })

    it('勝ち抜けた人は親指0本でも送信できない', () => {
        expect(rejectionCode(current, 'a', request)).toBe('PLAYER_ALREADY_FINISHED')
    })

    it.each([null, undefined, 0, {}, { ...request, playerId: 'c' }])(
        '要求の形式が不正な %j を拒否する',
        (input) => expect(rejectionCode(current, 'b', input)).toBe('INVALID_REQUEST'),
    )

    it('対戦終了後は受け付けない', () => {
        const finished: GameState = {
            id: current.id,
            phase: 'finished',
            players: current.players.map((player) =>
                player.id === 'b' ? { ...player, remainingHands: 0 } : player,
            ),
            loserId: 'c',
            lastResult: {
                turnNumber: 6,
                declarerId: 'b',
                prediction: 0,
                totalThumbs: 0,
                isCorrect: true,
                revealedThumbs: { b: 0, c: 0 },
                finishedPlayerId: 'b',
            },
        }
        expect(rejectionCode(finished, 'c', request)).toBe('GAME_ALREADY_FINISHED')
    })

    it('オブジェクトの組み込みプロパティと同じIDでも本人の提出だけを数える', () => {
        const state = createGame({
            gameId: 'game-3',
            players: [
                { id: 'constructor', name: 'A' },
                { id: '__proto__', name: 'B' },
            ],
            firstDeclarerId: 'constructor',
        })
        const input = { gameId: state.id, turnNumber: 1, action: request.action }
        const first = submitAction(state, '__proto__', input)
        expect.assert(first.ok)
        expect(first.allSubmitted).toBe(false)
        expect(rejectionCode(first.state, '__proto__', input)).toBe('ALREADY_SUBMITTED')
        const last = submitAction(first.state, 'constructor', {
            ...input,
            action: { type: 'declare', thumbs: 0, prediction: 0 },
        })
        expect.assert(last.ok && last.allSubmitted)
        expect(last.state.lastResult.revealedThumbs).toStrictEqual({
            constructor: 0,
            ['__proto__']: 0,
        })
    })
})
