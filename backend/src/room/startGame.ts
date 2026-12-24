import { randomInt } from 'node:crypto'
import { createGame } from '../game/createGame.js'
import type { GameId, Participant, PlayingGameState } from '../game/types.js'

export function startGame(
    gameId: GameId,
    players: readonly Participant[],
    drawIndex: (count: number) => number = randomInt,
): PlayingGameState {
    if (players.length === 0) {
        throw new RangeError('宣言者の候補がいません。')
    }

    const firstDeclarer = players[drawIndex(players.length)]
    if (firstDeclarer === undefined) {
        throw new RangeError('抽選した位置に参加者がいません。')
    }

    return createGame({ gameId, players, firstDeclarerId: firstDeclarer.id })
}
