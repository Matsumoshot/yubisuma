import { randomBytes } from 'node:crypto'
import type { RoomSnapshot } from '../../../shared/src/events.js'
import type { GameId, PlayerId } from '../../../shared/src/game.js'
import type { RoomCode } from '../../../shared/src/room.js'

export const RECONNECT_TIMEOUT_MS = 60_000

export interface Session {
    readonly code: RoomCode
    readonly playerId: PlayerId
    readonly sessionToken: string
}

export function issueSession(code: RoomCode, playerId: PlayerId): Session {
    return { code, playerId, sessionToken: randomBytes(32).toString('base64url') }
}

interface PendingSession extends Session {
    readonly playingGameId: GameId | null
    readonly deadline: number
    timer: NodeJS.Timeout
}

// 接続中のセッションは各ソケットだけが保持する。切断中だけトークンで検索できる。
export class PendingSessions {
    readonly #byToken = new Map<string, PendingSession>()
    readonly #byRoom = new Map<RoomCode, Set<PendingSession>>()

    add(session: Session, playingGameId: GameId | null, onTimeout: (code: RoomCode) => void) {
        const deadline = Date.now() + RECONNECT_TIMEOUT_MS
        const check = () => {
            const remaining = deadline - Date.now()
            if (remaining > 0) {
                pending.timer = setTimeout(check, remaining)
            } else {
                onTimeout(session.code)
            }
        }
        const pending = {
            ...session,
            playingGameId,
            deadline,
            timer: setTimeout(check, RECONNECT_TIMEOUT_MS),
        }
        const group = this.#byRoom.get(session.code) ?? new Set<PendingSession>()
        group.add(pending)
        this.#byRoom.set(session.code, group)
        this.#byToken.set(session.sessionToken, pending)
    }

    find(token: string) {
        return this.#byToken.get(token)
    }

    expired(code: RoomCode) {
        const group = this.#byRoom.get(code)
        if (!group) return []
        const now = Date.now()
        const entries = [...group]
        const expired = entries.filter((entry) => entry.deadline <= now)
        // 対戦の中断時だけ、期限が残る切断者もまとめて退出する。
        return expired[0]?.playingGameId ? entries : expired
    }

    pause(code: RoomCode): RoomSnapshot['pause'] {
        const group = this.#byRoom.get(code)
        if (!group) return null
        const pending = [...group]
        return {
            disconnectedPlayerIds: pending.map((entry) => entry.playerId),
            deadline: Math.min(...pending.map((entry) => entry.deadline)),
        }
    }

    remove(entry: PendingSession) {
        clearTimeout(entry.timer)
        this.#byToken.delete(entry.sessionToken)
        const group = this.#byRoom.get(entry.code)
        group?.delete(entry)
        if (group?.size === 0) this.#byRoom.delete(entry.code)
    }

    close() {
        for (const entry of this.#byToken.values()) this.remove(entry)
    }
}
