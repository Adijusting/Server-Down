import type {
  AuditEvent,
  Outcome,
  Role,
  SeedMode,
  RoomStatus,
} from '../shared/types';

export interface RoomRecord {
  room_code: string;
  seed: string;
  mode: SeedMode;
  status: RoomStatus;
  stage: number;
  mistakes: number;
  started_at: number | null;
  finished_elapsed_sec: number | null;
  outcome: Outcome | null;
  finish_reason: string | null;
  state_json: string;
  version: number;
  /** Unique id of the write that produced this row; guards batch side effects. */
  commit_id: string;
  created_at: number;
  updated_at: number;
}

export interface PlayerRecord {
  room_code: string;
  id: string;
  display_name: string;
  role: Role | null;
  token: string;
  is_host: number;
  joined_at: number;
  last_seen: number;
  connected: number;
}

export interface ChatRecord {
  id: number;
  room_code: string;
  player_id: string;
  sender_name: string;
  text: string;
  elapsed_sec: number;
  created_at: number;
}

export interface NewChatMessage {
  room_code: string;
  player_id: string;
  sender_name: string;
  text: string;
  elapsed_sec: number;
  created_at: number;
}

export interface RoleAssignment {
  id: string;
  role: Role;
}

export interface LeaveParams {
  room: RoomRecord;
  expectedVersion: number;
  actorId: string;
  remove: boolean;
  newHostId: string | null;
  now: number;
}

export interface StartRoomParams {
  newRoom: RoomRecord;
  expectedVersion: number;
  assignments: RoleAssignment[];
  cutoff: number;
  now: number;
  /** True for Play Again so no messages from the last outage can leak into the new one. */
  clearChat: boolean;
}

/**
 * Persistence boundary. Both implementations use compare-and-swap on rooms.version;
 * D1 does it in one transactional batch, the in-memory store does it synchronously.
 */
export interface GameStore {
  getRoom(roomCode: string): Promise<RoomRecord | null>;
  createRoom(room: RoomRecord): Promise<boolean>;
  listPlayers(roomCode: string): Promise<PlayerRecord[]>;
  addPlayer(
    roomCode: string,
    expectedVersion: number,
    player: PlayerRecord,
    now: number,
  ): Promise<boolean>;
  touchPlayer(roomCode: string, playerId: string, now: number): Promise<void>;
  leavePlayer(params: LeaveParams): Promise<boolean>;
  startRoom(params: StartRoomParams): Promise<boolean>;
  commit(room: RoomRecord, expectedVersion: number, audits: AuditEvent[]): Promise<boolean>;
  listAudit(roomCode: string): Promise<AuditEvent[]>;
  addChatMessage(message: NewChatMessage): Promise<void>;
  /** Returns the newest messages for a room, oldest first. */
  listChat(roomCode: string): Promise<ChatRecord[]>;
}
