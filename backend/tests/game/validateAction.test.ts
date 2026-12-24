import { describe, expect, it } from 'vitest'
import { createGame } from '../../src/game/createGame.js'
import type { PlayingGameState } from '../../src/game/types.js'
import { validateAction } from '../../src/game/validateAction.js'

const game: PlayingGameState = {
    id: 'game-1',
    phase: 'playing',
    players: [
        { id: 'a', name: 'A', remainingHands: 1 },
        { id: 'b', name: 'B', remainingHands: 2 },
        { id: 'c', name: 'C', remainingHands: 0 },
    ],
    turn: { turnNumber: 5, declarerId: 'a', actions: {} },
    lastResult: {
        turnNumber: 4,
        declarerId: 'c',
        prediction: 1,
        totalThumbs: 1,
        isCorrect: true,
        revealedThumbs: { a: 0, b: 1, c: 0 },
        finishedPlayerId: 'c',
    },
}

function validate(playerId: string, action: unknown) {
    return validateAction(game, playerId, {
        gameId: game.id,
        turnNumber: game.turn.turnNumber,
        action,
    })
}

describe('validateAction', () => {
    it.each([0, 1, 2])('残り2本の通常プレイヤーは親指%i本を選べる', (thumbs) => {
        const action = { type: 'normal', thumbs }
        expect(validate('b', action)).toStrictEqual({ ok: true, state: game, action })
    })

    it.each([
        { thumbs: 0, prediction: 0 },
        { thumbs: 1, prediction: 3 },
    ])('宣言者は親指$thumbs本、予想$prediction本を確定できる', (selection) => {
        const action = { type: 'declare', ...selection }
        expect(validate('a', action)).toStrictEqual({ ok: true, state: game, action })
    })

    it('残り1本の宣言者は親指2本を選べない', () => {
        expect(validate('a', { type: 'declare', thumbs: 2, prediction: 2 })).toEqual({
            ok: false,
            error: 'INVALID_THUMBS',
        })
    })

    it.each([-1, 3, 0.5, NaN, Infinity, '1', true, null, undefined])(
        '親指の本数として %s を拒否する',
        (thumbs) => {
            expect(validate('b', { type: 'normal', thumbs })).toEqual({
                ok: false,
                error: 'INVALID_THUMBS',
            })
        },
    )

    it.each([-1, 4, 1.5, NaN, Infinity, '2', false, null, undefined])(
        '残り合計3本のとき予想数 %s を拒否する',
        (prediction) => {
            expect(validate('a', { type: 'declare', thumbs: 0, prediction })).toEqual({
                ok: false,
                error: 'INVALID_PREDICTION',
            })
        },
    )

    it('6人対戦の初期状態では12本まで予想できる', () => {
        const initial = createGame({
            gameId: 'game-2',
            players: Array.from({ length: 6 }, (_, i) => ({ id: String(i), name: String(i) })),
            firstDeclarerId: '0',
        })
        const request = {
            gameId: initial.id,
            turnNumber: 1,
            action: { type: 'declare', thumbs: 2, prediction: 12 },
        }
        expect(validateAction(initial, '0', request).ok).toBe(true)
        expect(
            validateAction(initial, '0', {
                ...request,
                action: { ...request.action, prediction: 13 },
            }),
        ).toEqual({ ok: false, error: 'INVALID_PREDICTION' })
    })

    it.each([
        { type: 'normal', thumbs: 1 },
        { type: 'declare', thumbs: 1 },
    ])('宣言者は予想のない $type を送信できない', (action) => {
        expect(validate('a', action)).toEqual({ ok: false, error: 'PREDICTION_REQUIRED' })
    })

    it.each([
        { type: 'declare', thumbs: 0, prediction: 0 },
        { type: 'normal', thumbs: 0, prediction: 0 },
        { type: 'normal', thumbs: 0, prediction: undefined },
    ])('通常プレイヤーは予想付きの選択 %j を送信できない', (action) => {
        expect(validate('b', action)).toEqual({ ok: false, error: 'NOT_DECLARER' })
    })

    it.each([
        null,
        undefined,
        1,
        'normal',
        [],
        { thumbs: 1 },
        { type: 'other', thumbs: 1 },
        { type: 'normal', thumbs: 1, playerId: 'a' },
    ])('選択形式が不正な %j を拒否する', (action) => {
        expect(validate('b', action)).toEqual({ ok: false, error: 'INVALID_ACTION' })
    })

    it.each([
        { type: 'normal', thumbs: 1, prediction: 0 },
        { type: 'declare', thumbs: 1, prediction: 0, extra: 2 },
    ])('宣言者の入力形式が不正な %j を拒否する', (action) => {
        expect(validate('a', action)).toEqual({ ok: false, error: 'INVALID_ACTION' })
    })
})
