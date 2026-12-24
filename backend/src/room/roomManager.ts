import { randomInt, randomUUID } from 'node:crypto'
import type { RoomCode, RoomView } from '../../../shared/src/room.js'
import { MAX_PLAYERS, MIN_PLAYERS } from '../game/createGame.js'
import { createGameView } from '../game/createGameView.js'
import { submitAction } from '../game/submitAction.js'
import type { GameId, Participant, PlayerId } from '../game/types.js'
import { startGame } from './startGame.js'
import type { Room, RoomRejection, RoomResult } from './types.js'

const CODE_LENGTH = 6
const CODE_SPACE = 36 ** CODE_LENGTH

function isValidPlayer(player: Participant): boolean {
    return (
        typeof player?.id === 'string' &&
        player.id.trim().length > 0 &&
        typeof player.name === 'string' &&
        player.name.trim().length > 0
    )
}

function createRoomView(room: Room): RoomView {
    const base = {
        code: room.code,
        hostId: room.hostId,
        players: room.players.map(({ id, name }) => ({ id, name })),
    }
    if (!room.game) {
        return { ...base, phase: 'waiting', game: null }
    }
    const game = createGameView(room.game)
    return game.phase === 'playing'
        ? { ...base, phase: 'playing', game }
        : { ...base, phase: 'finished', game }
}

export class RoomManager {
    readonly #rooms = new Map<RoomCode, Room>()
    readonly #drawIndex: (limit: number) => number

    constructor(drawIndex: (limit: number) => number = randomInt) {
        this.#drawIndex = drawIndex
    }

    #allocateCode(): RoomCode {
        const start = this.#drawIndex(CODE_SPACE)
        if (!Number.isInteger(start) || start < 0 || start >= CODE_SPACE) {
            throw new RangeError('招待コードの抽選値が範囲外です。')
        }
        // 衝突時は次の候補を順に調べる。使用中の件数 + 1 個で空きが見つかる。
        for (let offset = 0; offset <= this.#rooms.size; offset++) {
            const value = (start + offset) % CODE_SPACE
            const code = value.toString(36).toUpperCase().padStart(CODE_LENGTH, '0')
            if (!this.#rooms.has(code)) return code
        }
        throw new Error('利用可能な招待コードがありません。')
    }

    #findRoom(code: RoomCode): Room | RoomRejection {
        if (typeof code !== 'string' || !/^[a-zA-Z0-9]{6}$/.test(code.trim())) {
            return { ok: false, error: 'INVALID_ROOM_CODE' }
        }
        return this.#rooms.get(code.trim().toUpperCase()) ?? { ok: false, error: 'ROOM_NOT_FOUND' }
    }

    #memberRoom(code: RoomCode, playerId: PlayerId): Room | RoomRejection {
        const room = this.#findRoom(code)
        if ('error' in room) return room
        if (!room.players.some((player) => player.id === playerId)) {
            return { ok: false, error: 'PLAYER_NOT_FOUND' }
        }
        return room
    }

    #save(room: Room): RoomResult {
        const view = createRoomView(room)
        this.#rooms.set(room.code, room)
        return { ok: true, room: view }
    }

    createRoom(host: Participant): RoomResult {
        if (!isValidPlayer(host)) return { ok: false, error: 'INVALID_PLAYER' }
        return this.#save({
            code: this.#allocateCode(),
            hostId: host.id,
            players: [{ id: host.id, name: host.name }],
            game: null,
        })
    }

    getRoom(code: RoomCode, playerId: PlayerId): RoomResult {
        const room = this.#memberRoom(code, playerId)
        if ('error' in room) return room
        return { ok: true, room: createRoomView(room) }
    }

    joinRoom(code: RoomCode, player: Participant): RoomResult {
        const room = this.#findRoom(code)
        if ('error' in room) return room
        if (room.game) return { ok: false, error: 'ROOM_NOT_WAITING' }
        if (!isValidPlayer(player)) return { ok: false, error: 'INVALID_PLAYER' }
        if (room.players.some(({ id }) => id === player.id)) {
            return { ok: false, error: 'ALREADY_JOINED' }
        }
        if (room.players.length >= MAX_PLAYERS) return { ok: false, error: 'ROOM_FULL' }

        const players = [...room.players, { id: player.id, name: player.name }]
        return this.#save({ ...room, players })
    }

    leaveRoom(code: RoomCode, playerId: PlayerId): RoomResult<RoomView | null> {
        const room = this.#memberRoom(code, playerId)
        if ('error' in room) return room
        if (room.game) return { ok: false, error: 'ROOM_NOT_WAITING' }
        return this.#returnToWaiting(room, [playerId])
    }

    // 通信層が切断を確定した場合だけ使う。古いタイマーで次の対戦を中断させない。
    removeDisconnectedPlayers(
        code: RoomCode,
        playingGameId: GameId | null,
        playerIds: readonly PlayerId[],
    ): RoomResult<RoomView | null> {
        const room = this.#findRoom(code)
        if ('error' in room) return room
        const currentGameId = room.game?.phase === 'playing' ? room.game.id : null
        if (currentGameId !== playingGameId) return { ok: false, error: 'INVALID_GAME' }
        const members = new Set(room.players.map((player) => player.id))
        if (playerIds.length === 0 || playerIds.some((id) => !members.has(id))) {
            return { ok: false, error: 'PLAYER_NOT_FOUND' }
        }
        return this.#returnToWaiting(room, playerIds)
    }

    #returnToWaiting(room: Room, removed: readonly PlayerId[]): RoomResult<RoomView | null> {
        const players = room.players.filter((player) => !removed.includes(player.id))
        const first = players[0]
        if (!first) {
            this.#rooms.delete(room.code)
            return { ok: true, room: null }
        }
        return this.#save({ ...room, hostId: first.id, players, game: null })
    }

    startGame(code: RoomCode, playerId: PlayerId): RoomResult {
        return this.#beginMatch(code, playerId, 'start')
    }

    rematch(code: RoomCode, playerId: PlayerId): RoomResult {
        return this.#beginMatch(code, playerId, 'rematch')
    }

    #beginMatch(code: RoomCode, playerId: PlayerId, mode: 'start' | 'rematch'): RoomResult {
        const room = this.#memberRoom(code, playerId)
        if ('error' in room) return room
        if (room.hostId !== playerId) return { ok: false, error: 'NOT_HOST' }
        if (mode === 'start' && room.game) return { ok: false, error: 'ROOM_NOT_WAITING' }
        if (mode === 'rematch' && room.game?.phase !== 'finished') {
            return { ok: false, error: 'GAME_NOT_FINISHED' }
        }
        if (room.players.length < MIN_PLAYERS) return { ok: false, error: 'NOT_ENOUGH_PLAYERS' }

        const game = startGame(randomUUID(), room.players, this.#drawIndex)
        return this.#save({ ...room, game })
    }

    submitAction(code: RoomCode, playerId: PlayerId, request: unknown): RoomResult {
        const room = this.#memberRoom(code, playerId)
        if ('error' in room) return room
        if (!room.game) return { ok: false, error: 'GAME_NOT_STARTED' }

        const result = submitAction(room.game, playerId, request)
        if (!result.ok) return result
        return this.#save({ ...room, game: result.state })
    }
}
