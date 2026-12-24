import { describe, expect, it } from 'vitest'
import type { RoomView } from '../../../shared/src/room.js'
import type { Participant, SubmitActionRequest } from '../../src/game/types.js'
import { RoomManager } from '../../src/room/roomManager.js'
import type { RoomResult } from '../../src/room/types.js'

const host = { id: 'a', name: '明' }
const guest = { id: 'b', name: '文' }
const third = { id: 'c', name: '千夏' }

function accepted(result: RoomResult): RoomView {
    expect.assert(result.ok)
    return result.room
}

function startDuel(manager: RoomManager, owner: Participant = host, opponent: Participant = guest) {
    const { code } = accepted(manager.createRoom(owner))
    accepted(manager.joinRoom(code, opponent))
    const room = accepted(manager.startGame(code, owner.id))
    expect.assert(room.phase === 'playing')
    return room
}

function playZeroTurn(manager: RoomManager, room: RoomView): RoomView {
    expect.assert(room.phase === 'playing')
    const game = room.game
    let updated: RoomView = room
    for (const player of game.players.filter((p) => p.remainingHands > 0)) {
        const input: SubmitActionRequest = {
            gameId: game.id,
            turnNumber: game.turn.turnNumber,
            action:
                player.id === game.turn.declarerId
                    ? { type: 'declare', thumbs: 0, prediction: 0 }
                    : { type: 'normal', thumbs: 0 },
        }
        updated = accepted(manager.submitAction(room.code, player.id, input))
    }
    return updated
}

describe('ルーム作成と招待コード', () => {
    it('作成者だけがいる待機ルームを作り、英数字6文字のコードを発行する', () => {
        const manager = new RoomManager()
        const room = accepted(manager.createRoom(host))
        expect(room).toStrictEqual({
            code: expect.stringMatching(/^[A-Z0-9]{6}$/),
            hostId: host.id,
            players: [host],
            phase: 'waiting',
            game: null,
        })
        expect(accepted(manager.getRoom(room.code, host.id))).toStrictEqual(room)
    })

    it('連続して衝突しても既存ルームを上書きせず、末尾から先頭に回り込む', () => {
        const manager = new RoomManager((limit) => limit - 1)
        const rooms = [host, guest, third].map((player) => accepted(manager.createRoom(player)))
        expect(rooms.map(({ code }) => code)).toEqual(['ZZZZZZ', '000000', '000001'])
        for (const room of rooms) {
            expect(accepted(manager.getRoom(room.code, room.hostId))).toStrictEqual(room)
        }
        expect(accepted(manager.joinRoom(' zzzzzz ', guest)).code).toBe('ZZZZZZ')
    })

    it.each(['', 'ABC12', 'ABC1234', 'ABC-12', 'あいうえおか'])(
        '形式が不正なコード「%s」を拒否する',
        (code) => {
            expect(new RoomManager().joinRoom(code, guest)).toEqual({
                ok: false,
                error: 'INVALID_ROOM_CODE',
            })
        },
    )

    it('存在しないルームの操作を拒否する', () => {
        const manager = new RoomManager()
        expect(manager.joinRoom('ABC123', guest)).toEqual({ ok: false, error: 'ROOM_NOT_FOUND' })
        expect(manager.getRoom('ABC123', host.id)).toEqual({ ok: false, error: 'ROOM_NOT_FOUND' })
    })

    it.each([
        { id: '', name: '名前' },
        { id: 'p', name: '   ' },
    ])('IDまたは名前が空の参加者 %j は作成・参加できない', (invalid) => {
        const manager = new RoomManager()
        expect(manager.createRoom(invalid)).toEqual({ ok: false, error: 'INVALID_PLAYER' })
        const room = accepted(manager.createRoom(host))
        expect(manager.joinRoom(room.code, invalid)).toEqual({ ok: false, error: 'INVALID_PLAYER' })
        expect(accepted(manager.getRoom(room.code, host.id))).toStrictEqual(room)
    })
})

describe('待機中の入退室と開始権限', () => {
    it('同じIDの重複参加を拒否し、ホストを含めて6人で開始できる', () => {
        const manager = new RoomManager(() => 0)
        const { code } = accepted(manager.createRoom(host))
        expect(manager.joinRoom(code, { ...host, name: '別名' })).toEqual({
            ok: false,
            error: 'ALREADY_JOINED',
        })
        const others = Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, name: `参加者${i}` }))
        for (const player of others) accepted(manager.joinRoom(code, player))
        expect(manager.joinRoom(code, guest)).toEqual({ ok: false, error: 'ROOM_FULL' })
        const room = accepted(manager.startGame(code, host.id))
        expect(room.players).toStrictEqual([host, ...others])
        expect(room.game?.players).toStrictEqual(
            [host, ...others].map((player) => ({ ...player, remainingHands: 2 })),
        )
    })

    it('参加者は退出後に末尾へ再参加でき、ホストが退出すると入室順で権限を引き継ぐ', () => {
        const manager = new RoomManager()
        const { code } = accepted(manager.createRoom(host))
        accepted(manager.joinRoom(code, guest))
        accepted(manager.joinRoom(code, third))
        expect(manager.leaveRoom(code, guest.id)).toMatchObject({
            ok: true,
            room: { hostId: host.id, players: [host, third] },
        })
        accepted(manager.joinRoom(code, guest))
        expect(manager.leaveRoom(code, host.id)).toMatchObject({
            ok: true,
            room: { hostId: third.id, players: [third, guest] },
        })
        expect(manager.startGame(code, host.id)).toEqual({ ok: false, error: 'PLAYER_NOT_FOUND' })
        expect(manager.startGame(code, guest.id)).toEqual({ ok: false, error: 'NOT_HOST' })
        expect(accepted(manager.startGame(code, third.id)).phase).toBe('playing')
    })

    it('最後の1人が退出するとルームを削除する', () => {
        const manager = new RoomManager(() => 0)
        const { code } = accepted(manager.createRoom(host))
        expect(manager.leaveRoom(code, host.id)).toEqual({ ok: true, room: null })
        expect(manager.joinRoom(code, guest)).toEqual({ ok: false, error: 'ROOM_NOT_FOUND' })
        expect(accepted(manager.createRoom(guest)).players).toStrictEqual([guest])
    })

    it('1人での開始、開始前の入力、未参加者の閲覧や退出を拒否する', () => {
        const manager = new RoomManager()
        const room = accepted(manager.createRoom(host))
        const { code } = room
        expect(manager.startGame(code, host.id)).toEqual({ ok: false, error: 'NOT_ENOUGH_PLAYERS' })
        expect(manager.submitAction(code, host.id, {})).toEqual({
            ok: false,
            error: 'GAME_NOT_STARTED',
        })
        expect(manager.rematch(code, host.id)).toEqual({ ok: false, error: 'GAME_NOT_FINISHED' })
        expect(manager.getRoom(code, guest.id)).toEqual({ ok: false, error: 'PLAYER_NOT_FOUND' })
        expect(manager.leaveRoom(code, guest.id)).toEqual({ ok: false, error: 'PLAYER_NOT_FOUND' })
        expect(accepted(manager.getRoom(code, host.id))).toStrictEqual(room)
    })

    it('引数や返却した公開情報が書き換わっても内部の参加者情報は変化しない', () => {
        const manager = new RoomManager()
        const owner = { ...host, privateValue: 'secret' }
        const member = { ...guest, privateValue: 'secret' }
        const { code } = accepted(manager.createRoom(owner))
        const joined = accepted(manager.joinRoom(code, member))
        expect(joined.players).toStrictEqual([host, guest])
        owner.id = 'other'
        member.name = '変更'
        for (const player of joined.players) Object.assign(player, { name: '変更' })
        expect(accepted(manager.startGame(code, host.id)).players).toStrictEqual([host, guest])
    })
})

describe('ルーム単位の対戦と再戦', () => {
    it('切断時は対象の対戦と参加者を全員確認し、空になったルームを破棄する', () => {
        const manager = new RoomManager(() => 0)
        const room = startDuel(manager)
        const { code, game } = room
        for (const ids of [[], [host.id, 'unknown']]) {
            expect(manager.removeDisconnectedPlayers(code, game.id, ids)).toEqual({
                ok: false,
                error: 'PLAYER_NOT_FOUND',
            })
        }
        expect(manager.removeDisconnectedPlayers(code, null, [host.id])).toEqual({
            ok: false,
            error: 'INVALID_GAME',
        })
        expect(accepted(manager.getRoom(code, host.id))).toStrictEqual(room)
        expect(manager.removeDisconnectedPlayers(code, game.id, [guest.id, host.id])).toStrictEqual(
            {
                ok: true,
                room: null,
            },
        )
        expect(manager.getRoom(code, host.id)).toEqual({ ok: false, error: 'ROOM_NOT_FOUND' })
        const newer = startDuel(manager)
        expect(newer.code).toBe(code)
        expect(manager.removeDisconnectedPlayers(code, game.id, [host.id])).toEqual({
            ok: false,
            error: 'INVALID_GAME',
        })
        expect(accepted(manager.getRoom(code, host.id))).toStrictEqual(newer)
    })

    it('開始後の入退室、二重開始、対戦中の再戦を拒否する', () => {
        const manager = new RoomManager()
        const room = startDuel(manager)
        const { code } = room
        const locked = { ok: false, error: 'ROOM_NOT_WAITING' }
        expect(manager.joinRoom(code, third)).toEqual(locked)
        expect(manager.leaveRoom(code, guest.id)).toEqual(locked)
        expect(manager.startGame(code, host.id)).toEqual(locked)
        expect(manager.rematch(code, host.id)).toEqual({ ok: false, error: 'GAME_NOT_FINISHED' })
        expect(accepted(manager.getRoom(code, guest.id))).toStrictEqual(room)
    })

    it('宣言内容を伏せて保存し、最後の1人が確定したときだけ結果を返す', () => {
        const manager = new RoomManager(() => 0)
        const { code, game } = startDuel(manager)
        const declaration = {
            gameId: game.id,
            turnNumber: 1,
            action: { type: 'declare', thumbs: 2, prediction: 3 },
        }
        const pending = accepted(manager.submitAction(code, host.id, declaration))
        expect(pending.game).toStrictEqual({
            ...game,
            turn: { turnNumber: 1, declarerId: host.id, submittedPlayerIds: [host.id] },
        })
        expect(accepted(manager.getRoom(code, guest.id))).toStrictEqual(pending)
        expect(manager.submitAction(code, host.id, declaration)).toEqual({
            ok: false,
            error: 'ALREADY_SUBMITTED',
        })
        const invalid = { gameId: game.id, turnNumber: 1, action: { type: 'normal', thumbs: 3 } }
        expect(manager.submitAction(code, guest.id, invalid)).toEqual({
            ok: false,
            error: 'INVALID_THUMBS',
        })
        expect(accepted(manager.getRoom(code, host.id))).toStrictEqual(pending)

        const input = { ...invalid, action: { type: 'normal', thumbs: 1 } }
        const next = accepted(manager.submitAction(code, guest.id, input))
        expect.assert(next.phase === 'playing')
        expect(next.game.turn).toStrictEqual({
            turnNumber: 2,
            declarerId: guest.id,
            submittedPlayerIds: [],
        })
        expect(next.game.lastResult).toMatchObject({
            totalThumbs: 3,
            prediction: 3,
            isCorrect: true,
            revealedThumbs: { a: 2, b: 1 },
        })
        expect(next.game.players.map((p) => p.remainingHands)).toEqual([1, 2])
        expect(manager.submitAction(code, guest.id, input)).toEqual({
            ok: false,
            error: 'INVALID_TURN',
        })
        expect(accepted(manager.getRoom(code, host.id))).toStrictEqual(next)
    })

    it('別ルームの参加者や対戦IDを拒否し、一方の進行・終了・再戦が他方に影響しない', () => {
        const manager = new RoomManager(() => 0)
        const left = startDuel(manager)
        const right = startDuel(manager, third, { id: 'd', name: '大輔' })
        expect(left.code).not.toBe(right.code)
        expect(left.game.id).not.toBe(right.game.id)

        const input = {
            gameId: right.game.id,
            turnNumber: 1,
            action: { type: 'declare', thumbs: 1, prediction: 2 },
        }
        expect(manager.submitAction(right.code, host.id, input)).toEqual({
            ok: false,
            error: 'PLAYER_NOT_FOUND',
        })
        expect(manager.submitAction(left.code, host.id, input)).toEqual({
            ok: false,
            error: 'INVALID_GAME',
        })
        expect(accepted(manager.getRoom(right.code, third.id))).toStrictEqual(right)
        const pending = accepted(manager.submitAction(right.code, third.id, input))
        expect(accepted(manager.getRoom(left.code, host.id))).toStrictEqual(left)

        let current: RoomView = left
        for (let i = 0; i < 3; i++) current = playZeroTurn(manager, current)
        expect(current.phase).toBe('finished')
        const rematch = accepted(manager.rematch(left.code, host.id))
        expect(accepted(manager.getRoom(right.code, third.id))).toStrictEqual(pending)
        const secondTurn = accepted(
            manager.submitAction(right.code, 'd', {
                ...input,
                action: { type: 'normal', thumbs: 1 },
            }),
        )
        expect(secondTurn.game?.lastResult?.isCorrect).toBe(true)
        expect(accepted(manager.getRoom(left.code, host.id))).toStrictEqual(rematch)
    })

    it('同じコードでも別の管理インスタンスとは状態を共有しない', () => {
        const first = new RoomManager(() => 0)
        const second = new RoomManager(() => 0)
        const room = startDuel(first)
        const other = accepted(second.createRoom(third))
        expect(room.code).toBe(other.code)
        expect(accepted(first.getRoom(room.code, host.id))).toStrictEqual(room)
        expect(accepted(second.getRoom(other.code, third.id))).toStrictEqual(other)
    })

    it('ホストだけが同じメンバーで再戦でき、宣言者を再抽選して旧対戦の操作を拒否する', () => {
        const draws = [0, 0, 1]
        const manager = new RoomManager(() => draws.shift() ?? 0)
        const initial = startDuel(manager)
        const { code } = initial
        expect(initial.game.turn.declarerId).toBe(host.id)
        let current: RoomView = initial
        for (let i = 0; i < 3; i++) current = playZeroTurn(manager, current)
        expect.assert(current.phase === 'finished')
        expect(current.game.loserId).toBe(guest.id)
        expect(current.game.lastResult.finishedPlayerId).toBe(host.id)
        expect(manager.joinRoom(code, third)).toEqual({ ok: false, error: 'ROOM_NOT_WAITING' })
        expect(manager.leaveRoom(code, host.id)).toEqual({ ok: false, error: 'ROOM_NOT_WAITING' })
        expect(manager.startGame(code, host.id)).toEqual({ ok: false, error: 'ROOM_NOT_WAITING' })
        expect(manager.rematch(code, guest.id)).toEqual({ ok: false, error: 'NOT_HOST' })
        const old = {
            gameId: initial.game.id,
            turnNumber: 1,
            action: { type: 'normal', thumbs: 0 },
        }
        expect(manager.submitAction(code, guest.id, old)).toEqual({
            ok: false,
            error: 'GAME_ALREADY_FINISHED',
        })
        expect(accepted(manager.getRoom(code, host.id))).toStrictEqual(current)

        const replay = accepted(manager.rematch(code, host.id))
        expect.assert(replay.phase === 'playing')
        expect(replay.game.id).not.toBe(initial.game.id)
        expect(replay).toStrictEqual({
            ...initial,
            game: {
                ...initial.game,
                id: replay.game.id,
                turn: { turnNumber: 1, declarerId: guest.id, submittedPlayerIds: [] },
            },
        })
        expect(manager.submitAction(code, host.id, old)).toEqual({
            ok: false,
            error: 'INVALID_GAME',
        })
        expect(accepted(manager.getRoom(code, guest.id))).toStrictEqual(replay)
        expect(playZeroTurn(manager, replay).game?.lastResult?.declarerId).toBe(guest.id)
    })
})
