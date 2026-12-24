import { describe, expect, it } from 'vitest'
import { resolveTurn } from '../../src/game/resolveTurn.js'
import type { HandCount, PlayerAction, PlayingGameState, ThumbCount } from '../../src/game/types.js'

function readyTurn(
    hands: Record<string, HandCount>,
    declarerId: string,
    prediction = 0,
    thumbs: Record<string, ThumbCount> = {},
): PlayingGameState {
    const players = Object.entries(hands).map(([id, remainingHands]) => ({
        id,
        name: id,
        remainingHands,
    }))
    const actions: Record<string, PlayerAction> = {}
    for (const { id, remainingHands } of players) {
        if (remainingHands === 0) continue
        const count = thumbs[id] ?? 0
        actions[id] =
            id === declarerId
                ? { type: 'declare', thumbs: count, prediction }
                : { type: 'normal', thumbs: count }
    }
    return {
        id: 'game-1',
        phase: 'playing',
        players,
        turn: { turnNumber: 1, declarerId, actions },
        lastResult: null,
    }
}

describe('resolveTurn', () => {
    it('6人が全員2本を出すと合計12本で正解し、宣言者の手だけが減る', () => {
        const hands = { a: 2, b: 2, c: 2, d: 2, e: 2, f: 2 } as const
        const game = readyTurn(hands, 'c', 12, hands)
        const before = structuredClone(game)
        const result = resolveTurn(game)

        expect.assert(result.ok && result.state.phase === 'playing')
        expect(result.state.lastResult).toStrictEqual({
            turnNumber: 1,
            declarerId: 'c',
            prediction: 12,
            totalThumbs: 12,
            isCorrect: true,
            revealedThumbs: hands,
            finishedPlayerId: null,
        })
        expect(result.state.players.map((p) => p.remainingHands)).toEqual([2, 2, 1, 2, 2, 2])
        expect(result.state.turn).toStrictEqual({ turnNumber: 2, declarerId: 'd', actions: {} })
        expect(game).toStrictEqual(before)
    })

    it('不正解なら全員の手を保ち、末尾から先頭の参加者へ交代する', () => {
        const game = readyTurn({ a: 0, b: 2, c: 1 }, 'c', 2, { b: 2, c: 1 })
        const result = resolveTurn(game)
        expect.assert(result.ok && result.state.phase === 'playing')
        expect(result.state.players).toStrictEqual(game.players)
        expect(result.state.lastResult).toStrictEqual({
            turnNumber: 1,
            declarerId: 'c',
            prediction: 2,
            totalThumbs: 3,
            isCorrect: false,
            revealedThumbs: { b: 2, c: 1 },
            finishedPlayerId: null,
        })
        expect(result.state.turn).toStrictEqual({ turnNumber: 2, declarerId: 'b', actions: {} })
    })

    it('宣言者が勝ち抜けても今回の親指は集計し、連続した勝ち抜け済みの人を飛ばす', () => {
        const game = readyTurn({ a: 2, b: 1, c: 0, d: 0, e: 1 }, 'b', 2, { b: 1, e: 1 })
        const result = resolveTurn(game)
        expect.assert(result.ok && result.state.phase === 'playing')
        expect(result.state.lastResult.finishedPlayerId).toBe('b')
        expect(result.state.lastResult.revealedThumbs).toStrictEqual({ a: 0, b: 1, e: 1 })
        expect(result.state.players.map((p) => p.remainingHands)).toEqual([2, 0, 0, 0, 1])
        expect(result.state.turn.declarerId).toBe('e')
    })

    it('残り2人で手が1本の宣言者が正解すると、残った人が敗者になる', () => {
        const game = readyTurn({ a: 0, b: 2, c: 0, d: 1 }, 'd')
        const before = structuredClone(game)
        const result = resolveTurn(game)
        expect.assert(result.ok && result.state.phase === 'finished')
        expect(result.state.loserId).toBe('b')
        expect(result.state.players.map((p) => p.remainingHands)).toEqual([0, 2, 0, 0])
        expect(result.state.lastResult).toStrictEqual({
            turnNumber: 1,
            declarerId: 'd',
            prediction: 0,
            totalThumbs: 0,
            isCorrect: true,
            revealedThumbs: { b: 0, d: 0 },
            finishedPlayerId: 'd',
        })
        expect(result.state).not.toHaveProperty('turn')
        expect(resolveTurn(result.state)).toEqual({ ok: false, error: 'GAME_ALREADY_FINISHED' })
        expect(game).toStrictEqual(before)
    })

    it('1人でも未提出なら解決せず状態を保つ', () => {
        const game = readyTurn({ a: 2, b: 2 }, 'a')
        const incomplete: PlayingGameState = {
            ...game,
            turn: { ...game.turn, actions: { b: { type: 'normal', thumbs: 0 } } },
        }
        const before = structuredClone(incomplete)
        expect(resolveTurn(incomplete)).toEqual({ ok: false, error: 'TURN_NOT_READY' })
        expect(incomplete).toStrictEqual(before)
    })

    it('解決後の空のターンや、結果が保存済みのターンを再解決できない', () => {
        const game = readyTurn({ a: 2, b: 2 }, 'a')
        const result = resolveTurn(game)
        expect.assert(result.ok && result.state.phase === 'playing')
        expect(resolveTurn(result.state)).toEqual({ ok: false, error: 'TURN_NOT_READY' })

        const duplicate = { ...result.state, turn: game.turn }
        const before = structuredClone(duplicate)
        expect(resolveTurn(duplicate)).toEqual({ ok: false, error: 'TURN_ALREADY_RESOLVED' })
        expect(duplicate).toStrictEqual(before)
    })

    it.each(['a', 'unknown'])('宣言者 %s が参加中でなければ解決できない', (id) => {
        const game = readyTurn({ a: 0, b: 1, c: 2 }, id)
        expect(resolveTurn(game)).toEqual({ ok: false, error: 'INVALID_TURN' })
    })

    it('すでに1人しか残っていない状態では手を減らさない', () => {
        const game = readyTurn({ a: 1, b: 0 }, 'a')
        expect(resolveTurn(game)).toEqual({ ok: false, error: 'INVALID_TURN' })
    })

    it('保存済みの親指が残りの手を超えていたら、合計が予想と一致しても解決しない', () => {
        const game = readyTurn({ a: 1, b: 1 }, 'a', 2, { b: 2 })
        const before = structuredClone(game)
        expect(resolveTurn(game)).toEqual({ ok: false, error: 'INVALID_THUMBS' })
        expect(game).toStrictEqual(before)
    })

    it('保存済みの予想が残りの手の合計を超えていたら解決しない', () => {
        const game = readyTurn({ a: 1, b: 2, c: 0 }, 'a', 4)
        expect(resolveTurn(game)).toEqual({ ok: false, error: 'INVALID_PREDICTION' })
    })

    it('宣言者の予想が欠けている場合は解決しない', () => {
        const game = readyTurn({ a: 2, b: 2 }, 'a')
        const actions = { ...game.turn.actions, a: { type: 'normal', thumbs: 0 } } as const
        expect(resolveTurn({ ...game, turn: { ...game.turn, actions } })).toEqual({
            ok: false,
            error: 'PREDICTION_REQUIRED',
        })
    })

    it('複数人が宣言している場合は解決しない', () => {
        const game = readyTurn({ a: 2, b: 2 }, 'a')
        const actions = {
            ...game.turn.actions,
            b: { type: 'declare', thumbs: 0, prediction: 0 },
        } as const
        expect(resolveTurn({ ...game, turn: { ...game.turn, actions } })).toEqual({
            ok: false,
            error: 'NOT_DECLARER',
        })
    })
})
