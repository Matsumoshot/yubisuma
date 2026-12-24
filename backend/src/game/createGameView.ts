import type { GameView, PublicPlayer, PublicTurnResult } from '../../../shared/src/game.js'
import type { GameState, TurnResult } from './types.js'

function createPublicResult(
    result: TurnResult,
    players: readonly PublicPlayer[],
): PublicTurnResult {
    // 今回勝ち抜けた人も、解決したターンには参加している。
    const participantIds = new Set(
        players
            .filter((player) => player.remainingHands > 0 || player.id === result.finishedPlayerId)
            .map((player) => player.id),
    )
    const revealedThumbs = Object.fromEntries(
        Object.entries(result.revealedThumbs).filter(([id]) => participantIds.has(id)),
    )
    return {
        turnNumber: result.turnNumber,
        declarerId: result.declarerId,
        prediction: result.prediction,
        totalThumbs: result.totalThumbs,
        isCorrect: result.isCorrect,
        revealedThumbs,
        finishedPlayerId: result.finishedPlayerId,
    }
}

export function createGameView(state: GameState): GameView {
    const players = state.players.map(({ id, name, remainingHands }) => ({
        id,
        name,
        remainingHands,
    }))

    if (state.phase === 'finished') {
        return {
            id: state.id,
            phase: 'finished',
            players,
            loserId: state.loserId,
            lastResult: createPublicResult(state.lastResult, players),
        }
    }

    const { id, lastResult } = state
    const { turnNumber, declarerId, actions } = state.turn
    const submittedPlayerIds = players
        .filter((player) => player.remainingHands > 0 && Object.hasOwn(actions, player.id))
        .map((player) => player.id)

    return {
        id,
        phase: 'playing',
        players,
        turn: { turnNumber, declarerId, submittedPlayerIds },
        lastResult:
            lastResult && lastResult.turnNumber < turnNumber
                ? createPublicResult(lastResult, players)
                : null,
    }
}
