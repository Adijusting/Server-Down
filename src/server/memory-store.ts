import { CHAT_HISTORY_LIMIT, type AuditEvent } from '../shared/types';
import type {
  ChatRecord,
  GameStore,
  LeaveParams,
  NewChatMessage,
  PlayerRecord,
  RoomRecord,
  StartRoomParams,
} from './store';

/** In-memory transactional store used by automated tests. */
export class MemoryStore implements GameStore {
  private rooms = new Map<string, RoomRecord>();
  private players = new Map<string, PlayerRecord[]>();
  private audit = new Map<string, AuditEvent[]>();
  private chat = new Map<string, ChatRecord[]>();
  private nextChatId = 1;

  async getRoom(roomCode: string): Promise<RoomRecord | null> {
    const room = this.rooms.get(roomCode);
    return room ? structuredClone(room) : null;
  }

  async createRoom(room: RoomRecord): Promise<boolean> {
    if (this.rooms.has(room.room_code)) return false;
    this.rooms.set(room.room_code, structuredClone(room));
    this.players.set(room.room_code, []);
    this.audit.set(room.room_code, []);
    this.chat.set(room.room_code, []);
    return true;
  }

  async listPlayers(roomCode: string): Promise<PlayerRecord[]> {
    return structuredClone(this.players.get(roomCode) ?? []);
  }

  async addPlayer(
    roomCode: string,
    expectedVersion: number,
    player: PlayerRecord,
    now: number,
  ): Promise<boolean> {
    const room = this.rooms.get(roomCode);
    if (!room || room.version !== expectedVersion) return false;
    const list = this.players.get(roomCode) ?? [];
    if (list.length >= 5) return false;

    const nextPlayer = structuredClone(player);
    nextPlayer.is_host = list.some((item) => item.is_host === 1) ? 0 : 1;
    nextPlayer.connected = 1;
    nextPlayer.last_seen = now;
    list.push(nextPlayer);
    this.players.set(roomCode, list);

    room.version = expectedVersion + 1;
    room.updated_at = now;
    return true;
  }

  async touchPlayer(roomCode: string, playerId: string, now: number): Promise<void> {
    const player = (this.players.get(roomCode) ?? []).find((item) => item.id === playerId);
    if (!player) return;
    player.last_seen = now;
    player.connected = 1;
  }

  async leavePlayer(params: LeaveParams): Promise<boolean> {
    const { room, expectedVersion, actorId, remove, newHostId, now } = params;
    const current = this.rooms.get(room.room_code);
    if (!current || current.version !== expectedVersion) return false;

    let list = this.players.get(room.room_code) ?? [];
    if (remove) {
      list = list.filter((item) => item.id !== actorId);
    } else {
      const actor = list.find((item) => item.id === actorId);
      if (actor) {
        actor.connected = 0;
        actor.is_host = 0;
      }
    }
    if (newHostId) {
      for (const item of list) item.is_host = 0;
      const nextHost = list.find((item) => item.id === newHostId);
      if (nextHost) nextHost.is_host = 1;
    }
    this.players.set(room.room_code, list);

    current.version = expectedVersion + 1;
    current.updated_at = now;
    return true;
  }

  async startRoom(params: StartRoomParams): Promise<boolean> {
    const { newRoom, expectedVersion, assignments, cutoff, now, clearChat } = params;
    const current = this.rooms.get(newRoom.room_code);
    if (!current || current.version !== expectedVersion) return false;

    const roleById = new Map(assignments.map((item) => [item.id, item.role]));
    const kept = (this.players.get(newRoom.room_code) ?? [])
      .filter((item) => item.connected === 1 && item.last_seen >= cutoff)
      .map((item) => ({ ...item, role: roleById.get(item.id) ?? null }));
    this.players.set(newRoom.room_code, kept);
    this.audit.set(newRoom.room_code, []);
    if (clearChat) this.chat.set(newRoom.room_code, []);
    this.rooms.set(newRoom.room_code, {
      ...structuredClone(newRoom),
      version: expectedVersion + 1,
      updated_at: now,
    });
    return true;
  }

  async commit(
    room: RoomRecord,
    expectedVersion: number,
    audits: AuditEvent[],
  ): Promise<boolean> {
    const current = this.rooms.get(room.room_code);
    if (!current || current.version !== expectedVersion) return false;

    this.rooms.set(room.room_code, {
      ...structuredClone(room),
      version: expectedVersion + 1,
    });
    if (audits.length > 0) {
      const list = this.audit.get(room.room_code) ?? [];
      list.push(...audits.map((event) => ({ ...event })));
      this.audit.set(room.room_code, list);
    }
    return true;
  }

  async listAudit(roomCode: string): Promise<AuditEvent[]> {
    return structuredClone(this.audit.get(roomCode) ?? []);
  }

  async addChatMessage(message: NewChatMessage): Promise<void> {
    const list = this.chat.get(message.room_code) ?? [];
    list.push({ ...message, id: this.nextChatId });
    this.nextChatId += 1;
    if (list.length > CHAT_HISTORY_LIMIT) list.splice(0, list.length - CHAT_HISTORY_LIMIT);
    this.chat.set(message.room_code, list);
  }

  async listChat(roomCode: string): Promise<ChatRecord[]> {
    return structuredClone(this.chat.get(roomCode) ?? []);
  }
}
