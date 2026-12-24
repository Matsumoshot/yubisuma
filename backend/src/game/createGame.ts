import type { GameId, Participant, PlayerId, PlayingGameState } from './types.js'

export const MIN_PLAYERS = 2
export const MAX_PLAYERS = 6

export interface CreateGameInput {
    readonly gameId: GameId
    readonly players: readonly Participant[]
    readonly firstDeclarerId: PlayerId
}

export function createGame({
    gameId,
    players,
    firstDeclarerId,
}: CreateGameInput): PlayingGameState {
    if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
        throw new RangeError(`参加人数は${MIN_PLAYERS}〜${MAX_PLAYERS}人にしてください。`)
    }

    const playerIds = new Set(players.map(({ id }) => id))
    if (playerIds.size !== players.length) {
        throw new Error('プレイヤーIDが重複しています。')
    }
    if (!playerIds.has(firstDeclarerId)) {
        throw new Error('最初の宣言者が参加者に含まれていません。')
    }

    return {
        id: gameId,
        phase: 'playing',
        players: players.map(({ id, name }) => ({ id, name, remainingHands: 2 })),
        turn: {
            turnNumber: 1,
            declarerId: firstDeclarerId,
            actions: {},
        },
        lastResult: null,
    }
}
