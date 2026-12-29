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

/** Minimal D1 typings so the project does not depend on global Workers types. */
export interface D1ResultLike {
  success?: boolean;
  meta?: { changes?: number };
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<D1ResultLike>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<D1ResultLike[]>;
}

function changesOf(result: D1ResultLike | undefined): number {
  return Number(result?.meta?.changes ?? 0);
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS rooms (
    room_code TEXT PRIMARY KEY,
    seed TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'quick',
    status TEXT NOT NULL DEFAULT 'lobby',
    stage INTEGER NOT NULL DEFAULT 1,
    mistakes INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER,
    finished_elapsed_sec INTEGER,
    outcome TEXT,
    finish_reason TEXT,
    state_json TEXT NOT NULL DEFAULT '{}',
    version INTEGER NOT NULL DEFAULT 1,
    commit_id TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS players (
    room_code TEXT NOT NULL,
    id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT,
    token TEXT NOT NULL UNIQUE,
    is_host INTEGER NOT NULL DEFAULT 0,
    joined_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    connected INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (room_code, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_players_room ON players (room_code)`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code TEXT NOT NULL,
    timestamp_sec INTEGER NOT NULL,
    stage INTEGER NOT NULL,
    role TEXT NOT NULL,
    op TEXT NOT NULL,
    accepted INTEGER NOT NULL,
    detail TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_room ON audit_log (room_code, id)`,
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code TEXT NOT NULL,
    player_id TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    text TEXT NOT NULL,
    elapsed_sec INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_chat_room ON chat_messages (room_code, id)`,
];

let schemaPromise: Promise<void> | null = null;

async function ensureSchema(db: D1DatabaseLike): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      for (const statement of SCHEMA) {
        await db.prepare(statement).run();
      }
      // Migration for databases created before commit_id existed.
      const columns = await db.prepare('PRAGMA table_info(rooms)').all<{ name: string }>();
      if (!(columns.results ?? []).some((column) => column.name === 'commit_id')) {
        await db
          .prepare("ALTER TABLE rooms ADD COLUMN commit_id TEXT NOT NULL DEFAULT ''")
          .run();
      }
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
}

/**
 * D1-backed store. Every mutation and its side effects commit in one transactional
 * batch. The batch starts with an optimistic UPDATE guarded by version = expected;
 * every later statement is guarded by the unique commit_id written by that UPDATE.
 * If the UPDATE loses a race, version may already equal expected+1 because another
 * action won, but commit_id will not match, so no player/audit side effect can land.
 */
export class D1Store implements GameStore {
  constructor(private readonly db: D1DatabaseLike) {}

  async getRoom(roomCode: string): Promise<RoomRecord | null> {
    await ensureSchema(this.db);
    const row = await this.db
      .prepare('SELECT * FROM rooms WHERE room_code = ?')
      .bind(roomCode)
      .first<RoomRecord>();
    return row ?? null;
  }

  async createRoom(room: RoomRecord): Promise<boolean> {
    await ensureSchema(this.db);
    const result = await this.db
      .prepare(
        `INSERT OR IGNORE INTO rooms
          (room_code, seed, mode, status, stage, mistakes, started_at, finished_elapsed_sec,
           outcome, finish_reason, state_json, version, commit_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        room.room_code,
        room.seed,
        room.mode,
        room.status,
        room.stage,
        room.mistakes,
        room.started_at,
        room.finished_elapsed_sec,
        room.outcome,
        room.finish_reason,
        room.state_json,
        room.version,
        room.commit_id,
        room.created_at,
        room.updated_at,
      )
      .run();
    return changesOf(result) > 0;
  }

  async listPlayers(roomCode: string): Promise<PlayerRecord[]> {
    await ensureSchema(this.db);
    const result = await this.db
      .prepare('SELECT * FROM players WHERE room_code = ? ORDER BY joined_at ASC, id ASC')
      .bind(roomCode)
      .all<PlayerRecord>();
    return result.results ?? [];
  }

  async addPlayer(
    roomCode: string,
    expectedVersion: number,
    player: PlayerRecord,
    now: number,
  ): Promise<boolean> {
    await ensureSchema(this.db);
    const newVersion = expectedVersion + 1;
    const commitId = crypto.randomUUID();
    const update = this.db
      .prepare(
        `UPDATE rooms SET version = version + 1, commit_id = ?, updated_at = ?
         WHERE room_code = ? AND version = ?
           AND (SELECT COUNT(*) FROM players WHERE room_code = ?) < 5`,
      )
      .bind(commitId, now, roomCode, expectedVersion, roomCode);
    const insert = this.db
      .prepare(
        `INSERT INTO players
          (room_code, id, display_name, role, token, is_host, joined_at, last_seen, connected)
         SELECT ?, ?, ?, NULL, ?,
                CASE WHEN EXISTS (SELECT 1 FROM players WHERE room_code = ? AND is_host = 1) THEN 0 ELSE 1 END,
                ?, ?, 1
         WHERE EXISTS (
           SELECT 1 FROM rooms WHERE room_code = ? AND version = ? AND commit_id = ?
         )`,
      )
      .bind(
        roomCode,
        player.id,
        player.display_name,
        player.token,
        roomCode,
        player.joined_at,
        now,
        roomCode,
        newVersion,
        commitId,
      );
    const results = await this.db.batch([update, insert]);
    return changesOf(results[0]) > 0 && changesOf(results[1]) > 0;
  }

  async touchPlayer(roomCode: string, playerId: string, now: number): Promise<void> {
    await ensureSchema(this.db);
    await this.db
      .prepare(
        'UPDATE players SET last_seen = ?, connected = 1 WHERE room_code = ? AND id = ?',
      )
      .bind(now, roomCode, playerId)
      .run();
  }

  async leavePlayer(params: LeaveParams): Promise<boolean> {
    await ensureSchema(this.db);
    const { room, expectedVersion, actorId, remove, newHostId, now } = params;
    const roomCode = room.room_code;
    const newVersion = expectedVersion + 1;
    const commitId = crypto.randomUUID();
    const won = `EXISTS (
      SELECT 1 FROM rooms WHERE room_code = ? AND version = ? AND commit_id = ?
    )`;
    const statements = [
      this.db
        .prepare(
          `UPDATE rooms SET version = version + 1, commit_id = ?, updated_at = ?
           WHERE room_code = ? AND version = ?`,
        )
        .bind(commitId, now, roomCode, expectedVersion),
      this.db
        .prepare(
          `UPDATE players SET is_host = 0 WHERE room_code = ? AND id = ? AND ${won}`,
        )
        .bind(roomCode, actorId, roomCode, newVersion, commitId),
    ];

    if (remove) {
      statements.push(
        this.db
          .prepare(`DELETE FROM players WHERE room_code = ? AND id = ? AND ${won}`)
          .bind(roomCode, actorId, roomCode, newVersion, commitId),
      );
    } else {
      statements.push(
        this.db
          .prepare(
            `UPDATE players SET connected = 0 WHERE room_code = ? AND id = ? AND ${won}`,
          )
          .bind(roomCode, actorId, roomCode, newVersion, commitId),
      );
    }

    if (newHostId) {
      statements.push(
        this.db
          .prepare(
            `UPDATE players SET is_host = 1 WHERE room_code = ? AND id = ? AND ${won}`,
          )
          .bind(roomCode, newHostId, roomCode, newVersion, commitId),
      );
    }

    const results = await this.db.batch(statements);
    return changesOf(results[0]) > 0;
  }

  async startRoom(params: StartRoomParams): Promise<boolean> {
    await ensureSchema(this.db);
    const { newRoom, expectedVersion, assignments, cutoff, now, clearChat } = params;
    const roomCode = newRoom.room_code;
    const newVersion = expectedVersion + 1;
    const commitId = newRoom.commit_id;
    const won = `EXISTS (
      SELECT 1 FROM rooms WHERE room_code = ? AND version = ? AND commit_id = ?
    )`;

    const statements = [
      this.db
        .prepare(
          `UPDATE rooms SET
             seed = ?, mode = ?, status = ?, stage = ?, mistakes = ?, started_at = ?,
             finished_elapsed_sec = ?, outcome = ?, finish_reason = ?, state_json = ?,
             version = version + 1, commit_id = ?, updated_at = ?
           WHERE room_code = ? AND version = ?`,
        )
        .bind(
          newRoom.seed,
          newRoom.mode,
          newRoom.status,
          newRoom.stage,
          newRoom.mistakes,
          newRoom.started_at,
          newRoom.finished_elapsed_sec,
          newRoom.outcome,
          newRoom.finish_reason,
          newRoom.state_json,
          commitId,
          now,
          roomCode,
          expectedVersion,
        ),
      this.db
        .prepare(`DELETE FROM audit_log WHERE room_code = ? AND ${won}`)
        .bind(roomCode, roomCode, newVersion, commitId),
      this.db
        .prepare(
          `DELETE FROM players WHERE room_code = ? AND (connected = 0 OR last_seen < ?) AND ${won}`,
        )
        .bind(roomCode, cutoff, roomCode, newVersion, commitId),
    ];

    if (clearChat) {
      statements.push(
        this.db
          .prepare(`DELETE FROM chat_messages WHERE room_code = ? AND ${won}`)
          .bind(roomCode, roomCode, newVersion, commitId),
      );
    }

    for (const assignment of assignments) {
      statements.push(
        this.db
          .prepare(
            `UPDATE players SET role = ? WHERE room_code = ? AND id = ? AND ${won}`,
          )
          .bind(assignment.role, roomCode, assignment.id, roomCode, newVersion, commitId),
      );
    }

    const results = await this.db.batch(statements);
    return changesOf(results[0]) > 0;
  }

  async commit(
    room: RoomRecord,
    expectedVersion: number,
    audits: AuditEvent[],
  ): Promise<boolean> {
    await ensureSchema(this.db);
    const newVersion = expectedVersion + 1;
    const commitId = room.commit_id;
    const statements = [
      this.db
        .prepare(
          `UPDATE rooms SET
             seed = ?, mode = ?, status = ?, stage = ?, mistakes = ?, started_at = ?,
             finished_elapsed_sec = ?, outcome = ?, finish_reason = ?, state_json = ?,
             version = version + 1, commit_id = ?, updated_at = ?
           WHERE room_code = ? AND version = ?`,
        )
        .bind(
          room.seed,
          room.mode,
          room.status,
          room.stage,
          room.mistakes,
          room.started_at,
          room.finished_elapsed_sec,
          room.outcome,
          room.finish_reason,
          room.state_json,
          commitId,
          room.updated_at,
          room.room_code,
          expectedVersion,
        ),
    ];

    for (const event of audits) {
      // Only the transaction whose UPDATE wrote this unique commit_id may append audit rows.
      statements.push(
        this.db
          .prepare(
            `INSERT INTO audit_log
              (room_code, timestamp_sec, stage, role, op, accepted, detail)
             SELECT ?, ?, ?, ?, ?, ?, ?
             WHERE EXISTS (
               SELECT 1 FROM rooms WHERE room_code = ? AND version = ? AND commit_id = ?
             )`,
          )
          .bind(
            room.room_code,
            event.timestamp_sec,
            event.stage,
            event.role,
            event.op,
            event.accepted ? 1 : 0,
            event.detail,
            room.room_code,
            newVersion,
            commitId,
          ),
      );
    }

    const results = await this.db.batch(statements);
    return changesOf(results[0]) > 0;
  }

  async listAudit(roomCode: string): Promise<AuditEvent[]> {
    await ensureSchema(this.db);
    const result = await this.db
      .prepare(
        `SELECT timestamp_sec, stage, role, op, accepted, detail
         FROM audit_log WHERE room_code = ? ORDER BY id ASC`,
      )
      .bind(roomCode)
      .all<{
        timestamp_sec: number;
        stage: number;
        role: AuditEvent['role'];
        op: string;
        accepted: number;
        detail: string;
      }>();
    return (result.results ?? []).map((row) => ({
      timestamp_sec: Number(row.timestamp_sec),
      stage: Number(row.stage),
      role: row.role,
      op: row.op,
      accepted: Boolean(row.accepted),
      detail: row.detail,
    }));
  }

  async addChatMessage(message: NewChatMessage): Promise<void> {
    await ensureSchema(this.db);
    await this.db
      .prepare(
        `INSERT INTO chat_messages
          (room_code, player_id, sender_name, text, elapsed_sec, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        message.room_code,
        message.player_id,
        message.sender_name,
        message.text,
        message.elapsed_sec,
        message.created_at,
      )
      .run();
  }

  async listChat(roomCode: string): Promise<ChatRecord[]> {
    await ensureSchema(this.db);
    const result = await this.db
      .prepare(
        `SELECT id, room_code, player_id, sender_name, text, elapsed_sec, created_at
         FROM (
           SELECT id, room_code, player_id, sender_name, text, elapsed_sec, created_at
           FROM chat_messages WHERE room_code = ? ORDER BY id DESC LIMIT ?
         )
         ORDER BY id ASC`,
      )
      .bind(roomCode, CHAT_HISTORY_LIMIT)
      .all<ChatRecord>();
    return (result.results ?? []).map((row) => ({
      id: Number(row.id),
      room_code: row.room_code,
      player_id: row.player_id,
      sender_name: row.sender_name,
      text: row.text,
      elapsed_sec: Number(row.elapsed_sec),
      created_at: Number(row.created_at),
    }));
  }
}
