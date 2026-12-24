import { describe, expect, it } from 'vitest'
import type { PublicPlayer, PublicTurnResult } from '../../../shared/src/game.js'
import { createGameView } from '../../src/game/createGameView.js'
import { submitAction } from '../../src/game/submitAction.js'
import type { GameState, SubmitActionRequest } from '../../src/game/types.js'
import { startGame } from '../../src/room/startGame.js'

describe('対戦開始から終了までの公開状態', () => {
    it.each([2, 3, 4, 5, 6])('%i人で不正解、宣言順の一周、勝ち抜け、終了を確認する', (count) => {
        const seats = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `P${i}` }))
        const firstIndex = Math.floor(count / 2)
        const order = [...seats.slice(firstIndex), ...seats.slice(0, firstIndex)]
        const loserId = `p${firstIndex}`
        let state: GameState = startGame('match', seats, () => firstIndex)
        let players: PublicPlayer[] = seats.map((player) => ({ ...player, remainingHands: 2 }))
        let lastResult: PublicTurnResult | null = null

        // 最初の宣言者だけが毎回1本少なく予想し、他の人は2周目で順に勝ち抜ける。
        for (const [index, declarer] of [...order, ...order].entries()) {
            const turnNumber = index + 1
            const declarerId = declarer.id
            const active = players.filter((player) => player.remainingHands > 0)
            const totalThumbs = active.reduce((sum, player) => sum + player.remainingHands, 0)
            const isCorrect = declarerId !== loserId
            const prediction = isCorrect ? totalThumbs : totalThumbs - 1
            const submitted = new Set<string>()

            // 入室順と提出順が違う場合も、現在の選択と直前の結果が混ざらないことを確認する。
            for (const player of active.toReversed()) {
                expect(createGameView(state)).toStrictEqual({
                    id: 'match',
                    phase: 'playing',
                    players,
                    turn: {
                        turnNumber,
                        declarerId,
                        submittedPlayerIds: active
                            .filter(({ id }) => submitted.has(id))
                            .map(({ id }) => id),
                    },
                    lastResult,
                })

                const thumbs = player.remainingHands
                const input: SubmitActionRequest = {
                    gameId: 'match',
                    turnNumber,
                    action:
                        player.id === declarerId
                            ? { type: 'declare', thumbs, prediction }
                            : { type: 'normal', thumbs },
                }
                const result = submitAction(state, player.id, input)
                expect.assert(result.ok)
                submitted.add(player.id)
                expect(result.allSubmitted).toBe(submitted.size === active.length)
                state = result.state
            }

            const secondRound = index >= count
            lastResult = {
                turnNumber,
                declarerId,
                prediction,
                totalThumbs,
                isCorrect,
                revealedThumbs: Object.fromEntries(active.map((p) => [p.id, p.remainingHands])),
                finishedPlayerId: isCorrect && secondRound ? declarerId : null,
            }
            players = players.map((player) =>
                isCorrect && player.id === declarerId
                    ? { ...player, remainingHands: secondRound ? 0 : 1 }
                    : player,
            )
            expect(createGameView(state).lastResult).toStrictEqual(lastResult)
        }

        const finalView = createGameView(state)
        expect(finalView).toStrictEqual({
            id: 'match',
            phase: 'finished',
            players,
            loserId,
            lastResult,
        })
        expect(
            finalView.players.filter((player) => player.remainingHands > 0).map((p) => p.id),
        ).toEqual([loserId])
    })
})
