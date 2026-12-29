import {
  CHAT_MAX_LEN,
  MAX_MISTAKES,
  MAX_PLAYERS,
  MATCH_TIME_LIMIT_SEC,
  MIN_PLAYERS,
  PENALTY_SEC,
  PRESENCE_WINDOW_MS,
  TOTAL_STAGES,
  type AuditEvent,
  type ChatMessageView,
  type GameOverView,
  type LobbyPanel,
  type Outcome,
  type PenaltyView,
  type PlayerCount,
  type PlayerView,
  type Role,
  type RolePanel,
  type RoleState,
  type RoomStatus,
  type SeedMode,
  type WireView,
} from '../shared/types';
import {
  PORT_DEFS,
  ROLE_SETS,
  TOKEN_DEFS,
  applyShardTransform,
  copyCanonicalPorts,
  firewallPortsEqual,
  generatePuzzles,
  getApplyRoles,
  getOperatorTokens,
  getPushRoles,
  isValidSeed,
  normalizeSeed,
  projectRolePanel,
  type PuzzleSet,
} from './engine';
import type { GameStore, PlayerRecord, RoomRecord } from './store';

const ROOM_CODE_RE = /^[A-Z0-9-]{2,12}$/;
const SEED_RE = /^[A-Z0-9_-]{2,24}$/;
const QUICK_SEED_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_PREFIXES = ['OPS', 'NET', 'DNS', 'DB', 'TLS', 'API', 'LOG', 'CPU'] as const;
const TOUCH_INTERVAL_MS = 800;
/** Identical role+action payloads inside this window are treated as one tap. */
const DUPLICATE_ACTION_WINDOW_MS = 400;

type WireColor = WireView['color'];
const WIRE_COLORS: readonly WireColor[] = ['red', 'blue', 'green', 'amber'];

export class GameError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  /** Protocol and authorization errors never penalize the team. */
  readonly penalty: boolean;

  constructor(code: string, message: string, httpStatus = 400, penalty = false) {
    super(message);
    this.name = 'GameError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.penalty = penalty;
  }
}

interface StoredState {
  fw_ports: Record<string, boolean>;
  db_entered: string[];
  latest_penalty: PenaltyView | null;
  last_action: { fp: string; at: number } | null;
}

type ValidatedPayload =
  | { kind: 'cut_wire'; color: WireColor }
  | { kind: 'toggle_port'; port: number }
  | { kind: 'apply_firewall' }
  | { kind: 'push_token'; token: string };

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function assertExactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  code: string,
  label: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new GameError(code, `Unexpected field in ${label}: ${key}`, 400, false);
    }
  }
}

function normalizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new GameError('INVALID_ROOM_CODE', 'Room code must be 2–12 letters, numbers or hyphens.', 400);
  }
  const clean = raw.trim().toUpperCase();
  if (!ROOM_CODE_RE.test(clean)) {
    throw new GameError('INVALID_ROOM_CODE', 'Room code must be 2–12 letters, numbers or hyphens.', 400);
  }
  return clean;
}

function normalizeDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new GameError('INVALID_DISPLAY_NAME', 'Display name must be 1–20 characters.', 400);
  }
  const clean = raw.trim();
  const length = [...clean].length;
  if (length < 1 || length > 20 || /[\u0000-\u001f\u007f]/.test(clean)) {
    throw new GameError('INVALID_DISPLAY_NAME', 'Display name must be 1–20 characters.', 400);
  }
  return clean;
}

function normalizeChatText(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new GameError('INVALID_MESSAGE', 'Message must be 1–200 characters.', 400);
  }
  const clean = raw.replace(/\r\n?/g, '\n').trim();
  const length = [...clean].length;
  if (length < 1 || length > CHAT_MAX_LEN || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(clean)) {
    throw new GameError('INVALID_MESSAGE', 'Message must be 1–200 characters.', 400);
  }
  return clean;
}

function normalizeOptionalSeed(raw: unknown): string | null {
  if (raw === undefined) return null;
  if (typeof raw !== 'string') {
    throw new GameError('INVALID_SEED', 'Tournament seed must be 2–24 characters.', 400);
  }
  const clean = normalizeSeed(raw);
  if (clean.length === 0) return null;
  if (!SEED_RE.test(clean)) {
    throw new GameError(
      'INVALID_SEED',
      'Tournament seed must be 2–24 characters using A–Z, 0–9, hyphen or underscore.',
      400,
    );
  }
  return clean;
}

function parseToken(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length < 16 || raw.length > 128) {
    throw new GameError('SESSION_INVALID', 'Session expired. Join the room again.', 401);
  }
  return raw;
}

/** Constant-time string comparison for player session tokens. */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  const max = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < max; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

function authenticate(players: PlayerRecord[], token: string): PlayerRecord {
  let match: PlayerRecord | null = null;
  for (const player of players) {
    if (timingSafeEqualStr(player.token, token)) match = player;
  }
  if (!match) {
    throw new GameError('SESSION_INVALID', 'Session expired. Join the room again.', 401);
  }
  return match;
}

function isConnected(player: PlayerRecord, now: number): boolean {
  return player.connected === 1 && now - player.last_seen <= PRESENCE_WINDOW_MS;
}

function generateQuickSeed(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const byte of bytes) out += QUICK_SEED_ALPHABET[byte % QUICK_SEED_ALPHABET.length];
  return out;
}

function generateRoomCode(): string {
  const bytes = new Uint8Array(3);
  crypto.getRandomValues(bytes);
  const prefix = ROOM_CODE_PREFIXES[(bytes[0] as number) % ROOM_CODE_PREFIXES.length];
  const first = QUICK_SEED_ALPHABET[(bytes[1] as number) % QUICK_SEED_ALPHABET.length];
  const second = QUICK_SEED_ALPHABET[(bytes[2] as number) % QUICK_SEED_ALPHABET.length];
  return `${prefix}-${first}${second}`;
}

function generateToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function secureShuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    // Rejection sampling keeps every index equally likely.
    const limit = Math.floor(0x100000000 / (i + 1)) * (i + 1);
    let value = 0;
    const buf = new Uint32Array(1);
    do {
      crypto.getRandomValues(buf);
      value = buf[0] as number;
    } while (value >= limit);
    const j = value % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

function emptyStoredState(initialPorts: Record<string, boolean>): StoredState {
  return {
    fw_ports: copyCanonicalPorts(initialPorts),
    db_entered: [],
    latest_penalty: null,
    last_action: null,
  };
}

function readStoredState(room: RoomRecord, fallbackPorts?: Record<string, boolean>): StoredState {
  let parsed: Record<string, unknown> = {};
  try {
    const candidate = JSON.parse(room.state_json || '{}') as unknown;
    if (isPlainObject(candidate)) parsed = candidate;
  } catch {
    parsed = {};
  }

  let ports: Record<string, boolean> = {};
  if (isPlainObject(parsed.fw_ports)) {
    ports = copyCanonicalPorts(parsed.fw_ports as Record<string, boolean>);
  }
  const hasAllPorts = PORT_DEFS.every((def) => typeof ports[String(def.port)] === 'boolean');
  if (!hasAllPorts) ports = copyCanonicalPorts(fallbackPorts ?? {});

  const knownTokenIds = new Set(TOKEN_DEFS.map((token) => token.id));
  const entered = Array.isArray(parsed.db_entered)
    ? parsed.db_entered.filter(
        (item): item is string => typeof item === 'string' && knownTokenIds.has(item),
      )
    : [];

  let latestPenalty: PenaltyView | null = null;
  if (isPlainObject(parsed.latest_penalty)) {
    const p = parsed.latest_penalty;
    if (
      typeof p.id === 'string' &&
      typeof p.reason === 'string' &&
      typeof p.added_sec === 'number' &&
      typeof p.mistakes === 'number' &&
      typeof p.actor_role === 'string' &&
      typeof p.timestamp_sec === 'number'
    ) {
      latestPenalty = {
        id: p.id,
        reason: p.reason,
        added_sec: p.added_sec,
        mistakes: p.mistakes,
        actor_role: p.actor_role as Role,
        timestamp_sec: p.timestamp_sec,
      };
    }
  }

  let lastAction: StoredState['last_action'] = null;
  if (isPlainObject(parsed.last_action)) {
    const a = parsed.last_action;
    if (typeof a.fp === 'string' && typeof a.at === 'number' && Number.isFinite(a.at)) {
      lastAction = { fp: a.fp, at: a.at };
    }
  }

  return { fw_ports: ports, db_entered: entered, latest_penalty: latestPenalty, last_action: lastAction };
}

/**
 * Authoritative game service. It contains all rules, projections, scoring and validation.
 * Persistence is abstracted so the same logic runs behind D1 and under the test store.
 */
export class GameService {
  constructor(
    private readonly store: GameStore,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private activeElapsed(room: RoomRecord, now: number): number {
    if (room.started_at === null) return 0;
    return Math.max(0, Math.floor((now - room.started_at) / 1000));
  }

  // ---------------------------------------------------------------------------
  // createRoom: the host option. The server picks a fresh room code to share.
  // ---------------------------------------------------------------------------

  async createRoom(input: {
    display_name: string;
    seed?: string;
    now?: number;
  }): Promise<{ player_token: string; state: RoleState }> {
    const now = input.now ?? this.now();
    const displayName = normalizeDisplayName(input.display_name);
    const requestedSeed = normalizeOptionalSeed(input.seed);
    const seed = requestedSeed ?? generateQuickSeed();
    const mode: SeedMode = requestedSeed ? 'tournament' : 'quick';

    for (let attempt = 0; attempt < 12; attempt += 1) {
      const roomCode = generateRoomCode();
      const candidate: RoomRecord = {
        room_code: roomCode,
        seed,
        mode,
        status: 'lobby',
        stage: 1,
        mistakes: 0,
        started_at: null,
        finished_elapsed_sec: null,
        outcome: null,
        finish_reason: null,
        state_json: '{}',
        version: 1,
        commit_id: crypto.randomUUID(),
        created_at: now,
        updated_at: now,
      };
      const created = await this.store.createRoom(candidate);
      if (!created) continue;

      const playerToken = generateToken();
      const player: PlayerRecord = {
        room_code: roomCode,
        id: crypto.randomUUID(),
        display_name: displayName,
        role: null,
        token: playerToken,
        is_host: 0,
        joined_at: now,
        last_seen: now,
        connected: 1,
      };
      const added = await this.store.addPlayer(roomCode, candidate.version, player, now);
      if (!added) continue;
      const state = await this.getRoleState(roomCode, playerToken, now);
      return { player_token: playerToken, state };
    }

    throw new GameError('ROOM_UNAVAILABLE', 'Could not create the room. Try again.', 503);
  }

  // ---------------------------------------------------------------------------
  // joinRoom: join an existing room. A missing room is an error, not a new room.
  // ---------------------------------------------------------------------------

  async joinRoom(input: {
    display_name: string;
    room_code: string;
    now?: number;
  }): Promise<{ player_token: string; state: RoleState }> {
    const now = input.now ?? this.now();
    const roomCode = normalizeRoomCode(input.room_code);
    const displayName = normalizeDisplayName(input.display_name);

    const playerId = crypto.randomUUID();
    const playerToken = generateToken();

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const room = await this.store.getRoom(roomCode);
      if (!room) {
        throw new GameError('ROOM_NOT_FOUND', 'Room not found. Check the code, or host a new room.', 404);
      }

      if (room.status === 'active') {
        throw new GameError(
          'OUTAGE_IN_PROGRESS',
          'An outage is already in progress in this room. Ask the host for a new room code.',
          409,
        );
      }
      if (room.status === 'won' || room.status === 'failed') {
        throw new GameError(
          'OUTAGE_FINISHED',
          'This outage has finished. Ask the host to play again or create a new room.',
          409,
        );
      }

      const players = await this.store.listPlayers(roomCode);
      if (players.length >= MAX_PLAYERS) {
        throw new GameError('ROOM_FULL', 'This room already has 5 players.', 409);
      }

      const player: PlayerRecord = {
        room_code: roomCode,
        id: playerId,
        display_name: displayName,
        role: null,
        token: playerToken,
        is_host: 0,
        joined_at: now,
        last_seen: now,
        connected: 1,
      };
      const added = await this.store.addPlayer(roomCode, room.version, player, now);
      if (added) {
        const state = await this.getRoleState(roomCode, playerToken, now);
        return { player_token: playerToken, state };
      }
    }

    throw new GameError('ROOM_BUSY', 'The room is busy. Try joining again.', 409);
  }

  // ---------------------------------------------------------------------------
  // getRoleState: the only game-state projection handler
  // ---------------------------------------------------------------------------

  async getRoleState(
    roomCodeInput: string,
    playerTokenInput: string,
    nowOverride?: number,
  ): Promise<RoleState> {
    const now = nowOverride ?? this.now();
    const roomCode = normalizeRoomCode(roomCodeInput);
    const token = parseToken(playerTokenInput);

    let room = await this.store.getRoom(roomCode);
    if (!room) throw new GameError('ROOM_NOT_FOUND', 'That room no longer exists.', 404);

    let players = await this.store.listPlayers(roomCode);
    let actor = authenticate(players, token);

    if (actor.connected !== 1 || now - actor.last_seen > TOUCH_INTERVAL_MS) {
      await this.store.touchPlayer(roomCode, actor.id, now);
      actor = { ...actor, last_seen: now, connected: 1 };
      players = players.map((player) =>
        player.id === actor.id ? { ...player, last_seen: now, connected: 1 } : player,
      );
    }

    if (room.status === 'active' && this.activeElapsed(room, now) >= MATCH_TIME_LIMIT_SEC) {
      room = await this.finalizeTimeout(room, now);
      players = await this.store.listPlayers(roomCode);
      const refreshed = players.find((player) => player.id === actor.id);
      if (!refreshed) throw new GameError('SESSION_INVALID', 'Session expired. Join the room again.', 401);
      actor = refreshed;
    }

    const puzzles = room.status === 'active' ? generatePuzzles(room.seed) : undefined;
    const stored = readStoredState(room, puzzles?.firewall.initial_ports);

    let elapsedSec = 0;
    if (room.status === 'active') {
      elapsedSec = Math.min(this.activeElapsed(room, now), MATCH_TIME_LIMIT_SEC);
    } else if (room.status === 'won' || room.status === 'failed') {
      elapsedSec = room.finished_elapsed_sec ?? 0;
    }

    const projectedPlayers: PlayerView[] = players.map((player) => ({
      display_name: player.display_name,
      role: player.role,
      connected: isConnected(player, now),
      is_host: player.is_host === 1,
      is_you: player.id === actor.id,
    }));

    let panel: RolePanel = {};
    if (room.status === 'lobby') {
      const connectedCount = players.filter((player) => isConnected(player, now)).length;
      const lobbyPanel: LobbyPanel = {
        min_players: MIN_PLAYERS,
        max_players: MAX_PLAYERS,
        connected_count: connectedCount,
        can_start:
          actor.is_host === 1 &&
          isConnected(actor, now) &&
          connectedCount >= MIN_PLAYERS &&
          connectedCount <= MAX_PLAYERS,
        mode: room.mode,
      };
      if (actor.is_host === 1) lobbyPanel.seed = room.seed;
      panel = lobbyPanel;
    } else if (room.status === 'active') {
      const playerCount = players.length;
      if (playerCount !== 3 && playerCount !== 4 && playerCount !== 5) {
        throw new GameError('INVALID_ROOM_STATE', 'This room has an invalid player count.', 500);
      }
      if (!actor.role) {
        throw new GameError('INVALID_ROOM_STATE', 'Your role was not assigned.', 500);
      }
      panel = projectRolePanel(
        puzzles as PuzzleSet,
        room.stage,
        actor.role,
        playerCount as PlayerCount,
        { ports: stored.fw_ports, entered: stored.db_entered },
      );
    }

    const chatRows = await this.store.listChat(roomCode);
    const chat: ChatMessageView[] = chatRows.map((message) => ({
      id: message.id,
      sender: message.sender_name,
      text: message.text,
      elapsed_sec: message.elapsed_sec,
      is_you: message.player_id === actor.id,
    }));

    let gameOver: GameOverView | null = null;
    if (room.status === 'won' || room.status === 'failed') {
      const audits = await this.store.listAudit(roomCode);
      const penaltySec = room.mistakes * PENALTY_SEC;
      const finished = room.finished_elapsed_sec ?? 0;
      gameOver = {
        outcome: room.outcome ?? (room.status === 'won' ? 'won' : 'failed'),
        reason: room.finish_reason ?? 'Outage ended',
        finished_elapsed_sec: finished,
        penalty_sec: penaltySec,
        effective_time_sec: finished + penaltySec,
        mistakes: room.mistakes,
        seed: room.seed,
        mode: room.mode,
        audit_log: audits,
      };
    }

    // Exact top-level shape required from the projection handler. Never add token or truth fields.
    return {
      room_code: room.room_code,
      status: room.status,
      stage: room.stage,
      total_stages: TOTAL_STAGES,
      mistakes: room.mistakes,
      max_mistakes: MAX_MISTAKES,
      elapsed_sec: elapsedSec,
      role: room.status === 'lobby' ? null : actor.role,
      panel,
      players: projectedPlayers,
      latest_penalty: room.status === 'lobby' ? null : stored.latest_penalty,
      game_over: gameOver,
      chat,
    };
  }

  // ---------------------------------------------------------------------------
  // startGame (also used for Play Again)
  // ---------------------------------------------------------------------------

  async startGame(
    roomCodeInput: string,
    playerTokenInput: string,
    seedInput?: string,
    nowOverride?: number,
  ): Promise<RoleState> {
    const now = nowOverride ?? this.now();
    const roomCode = normalizeRoomCode(roomCodeInput);
    const token = parseToken(playerTokenInput);
    const requestedSeed = normalizeOptionalSeed(seedInput);

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const room = await this.store.getRoom(roomCode);
      if (!room) throw new GameError('ROOM_NOT_FOUND', 'That room no longer exists.', 404);

      let players = await this.store.listPlayers(roomCode);
      let actor = authenticate(players, token);

      if (actor.is_host !== 1) {
        throw new GameError('FORBIDDEN', 'Only the host can start the outage.', 403);
      }
      if (room.status === 'active') {
        throw new GameError('GAME_ALREADY_ACTIVE', 'The outage is already active.', 409);
      }

      // A valid action proves the host is present.
      if (actor.connected !== 1 || now - actor.last_seen > TOUCH_INTERVAL_MS) {
        await this.store.touchPlayer(roomCode, actor.id, now);
        actor = { ...actor, last_seen: now, connected: 1 };
        players = players.map((player) => (player.id === actor.id ? actor : player));
      }

      const connectedPlayers = players.filter((player) => isConnected(player, now));
      if (connectedPlayers.length < MIN_PLAYERS) {
        throw new GameError(
          'NEED_PLAYERS',
          `Need at least 3 connected players. Currently connected: ${connectedPlayers.length}.`,
          409,
        );
      }
      if (connectedPlayers.length > MAX_PLAYERS) {
        throw new GameError('TOO_MANY_PLAYERS', 'A room can have at most 5 players.', 409);
      }
      if (!connectedPlayers.some((player) => player.id === actor.id)) {
        throw new GameError('NEED_PLAYERS', 'Host must be connected to start.', 409);
      }

      let nextSeed: string;
      let nextMode: SeedMode;
      if (requestedSeed !== null) {
        nextSeed = requestedSeed;
        nextMode = 'tournament';
      } else if (room.status === 'lobby') {
        // Keep the seed created with the lobby (quick seed or the host's tournament seed).
        nextSeed = room.seed;
        nextMode = room.mode;
      } else {
        // Play Again without a new seed starts a fresh Quick Play outage.
        nextSeed = generateQuickSeed();
        nextMode = 'quick';
      }

      const playerCount = connectedPlayers.length as PlayerCount;
      const roleSet = ROLE_SETS[playerCount];
      // The host always holds the Operator role: the only role with tap controls.
      const guests = secureShuffle(connectedPlayers.filter((player) => player.id !== actor.id));
      const assignments = [
        { id: actor.id, role: roleSet[0] as Role },
        ...guests.map((player, index) => ({ id: player.id, role: roleSet[index + 1] as Role })),
      ];

      const puzzles = generatePuzzles(nextSeed);
      const newRoom: RoomRecord = {
        ...room,
        seed: nextSeed,
        mode: nextMode,
        status: 'active',
        stage: 1,
        mistakes: 0,
        started_at: now,
        finished_elapsed_sec: null,
        outcome: null,
        finish_reason: null,
        state_json: JSON.stringify(emptyStoredState(puzzles.firewall.initial_ports)),
        version: room.version + 1,
        commit_id: crypto.randomUUID(),
        updated_at: now,
      };

      const started = await this.store.startRoom({
        newRoom,
        expectedVersion: room.version,
        assignments,
        cutoff: now - PRESENCE_WINDOW_MS,
        now,
        // Keep lobby chat for the first game; clear old messages on Play Again.
        clearChat: room.status !== 'lobby',
      });
      if (started) {
        return this.getRoleState(roomCode, token, now);
      }
      // Another state change won the race. Re-read and evaluate again.
    }

    throw new GameError('ROOM_BUSY', 'The room changed while starting. Try again.', 409);
  }

  // ---------------------------------------------------------------------------
  // submitAction
  // ---------------------------------------------------------------------------

  private validateActionPayload(opInput: unknown, rawPayload: unknown): ValidatedPayload {
    const op = typeof opInput === 'string' ? opInput : '';
    if (!['cut_wire', 'toggle_port', 'apply_firewall', 'push_token'].includes(op)) {
      throw new GameError('UNSUPPORTED_ACTION', 'Unknown action.', 400, false);
    }
    if (!isPlainObject(rawPayload)) {
      throw new GameError('INVALID_PAYLOAD', 'Action payload must be an object.', 400, false);
    }

    if (op === 'cut_wire') {
      assertExactKeys(rawPayload, ['color'], 'INVALID_PAYLOAD', 'cut_wire payload');
      const color = rawPayload.color;
      if (typeof color !== 'string' || !WIRE_COLORS.includes(color as WireColor)) {
        throw new GameError('INVALID_PAYLOAD', 'Invalid wire color.', 400, false);
      }
      return { kind: 'cut_wire', color: color as WireColor };
    }

    if (op === 'toggle_port') {
      assertExactKeys(rawPayload, ['port'], 'INVALID_PAYLOAD', 'toggle_port payload');
      const port = rawPayload.port;
      if (typeof port !== 'number' || !PORT_DEFS.some((def) => def.port === port)) {
        throw new GameError('INVALID_PAYLOAD', 'Invalid port number.', 400, false);
      }
      return { kind: 'toggle_port', port };
    }

    if (op === 'apply_firewall') {
      assertExactKeys(rawPayload, [], 'INVALID_PAYLOAD', 'apply_firewall payload');
      return { kind: 'apply_firewall' };
    }

    assertExactKeys(rawPayload, ['token'], 'INVALID_PAYLOAD', 'push_token payload');
    const token = rawPayload.token;
    if (typeof token !== 'string' || !TOKEN_DEFS.some((def) => def.id === token)) {
      throw new GameError('INVALID_PAYLOAD', 'Invalid rollback token.', 400, false);
    }
    return { kind: 'push_token', token };
  }

  async submitAction(
    roomCodeInput: string,
    playerTokenInput: string,
    opInput: unknown,
    rawPayload: unknown,
    nowOverride?: number,
  ): Promise<RoleState> {
    const now = nowOverride ?? this.now();
    const roomCode = normalizeRoomCode(roomCodeInput);
    const token = parseToken(playerTokenInput);
    const payload = this.validateActionPayload(opInput, rawPayload);
    const op = payload.kind;

    const room = await this.store.getRoom(roomCode);
    if (!room) throw new GameError('ROOM_NOT_FOUND', 'That room no longer exists.', 404);

    const players = await this.store.listPlayers(roomCode);
    const actor = authenticate(players, token);

    if (room.status !== 'active') {
      throw new GameError('GAME_NOT_ACTIVE', 'This outage is not active.', 409);
    }

    const elapsed = this.activeElapsed(room, now);
    if (elapsed >= MATCH_TIME_LIMIT_SEC) {
      await this.finalizeTimeout(room, now);
      throw new GameError('TIME_EXPIRED', 'Time limit reached. The outage has ended.', 409);
    }

    const playerCount = players.length;
    if (playerCount !== 3 && playerCount !== 4 && playerCount !== 5) {
      throw new GameError('INVALID_ROOM_STATE', 'This room has an invalid player count.', 500);
    }
    const role = actor.role;
    if (!role) throw new GameError('FORBIDDEN', 'You do not have a role in this outage.', 403);

    const puzzles = generatePuzzles(room.seed);
    const stored = readStoredState(room, puzzles.firewall.initial_ports);
    const fingerprint = `${role}|${JSON.stringify(payload)}`;
    if (
      stored.last_action &&
      stored.last_action.fp === fingerprint &&
      now >= stored.last_action.at &&
      now - stored.last_action.at <= DUPLICATE_ACTION_WINDOW_MS
    ) {
      // A retried or double-tapped request must not cost a second penalty.
      throw new GameError(
        'DUPLICATE_ACTION',
        'That action was already received. Check your screen.',
        409,
        false,
      );
    }
    const newState: StoredState = {
      fw_ports: copyCanonicalPorts(stored.fw_ports),
      db_entered: [...stored.db_entered],
      latest_penalty: stored.latest_penalty,
      last_action: { fp: fingerprint, at: now },
    };
    const newRoom: RoomRecord = { ...room };
    const audits: AuditEvent[] = [];

    const recordWrongMove = (reason: string, detail: string): void => {
      const mistakes = room.mistakes + 1;
      newRoom.mistakes = mistakes;
      newState.latest_penalty = {
        id: `penalty-${room.version + 1}`,
        reason,
        added_sec: PENALTY_SEC,
        mistakes,
        actor_role: role,
        timestamp_sec: elapsed,
      };
      audits.push({
        timestamp_sec: elapsed,
        stage: room.stage,
        role,
        op,
        accepted: false,
        detail: `${detail} (+20s penalty)`,
      });
      if (mistakes >= MAX_MISTAKES) {
        newRoom.status = 'failed';
        newRoom.outcome = 'failed';
        newRoom.finished_elapsed_sec = elapsed;
        newRoom.finish_reason = 'Three mistakes — system meltdown';
      }
    };

    if (payload.kind === 'cut_wire') {
      if (room.stage !== 1) {
        throw new GameError('STALE_STAGE', 'That control is no longer active.', 409);
      }
      if (role !== 'operator') {
        throw new GameError('FORBIDDEN', 'Only the Operator can cut wires.', 403);
      }
      const wire = puzzles.breaker.wires.find((item) => item.color === payload.color);
      const label = wire?.label ?? payload.color.toUpperCase();
      if (payload.color === puzzles.breaker.target_wire) {
        newRoom.stage = 2;
        audits.push({
          timestamp_sec: elapsed,
          stage: room.stage,
          role,
          op,
          accepted: true,
          detail: `Cut ${label} wire — breaker restored`,
        });
      } else {
        recordWrongMove('Wrong wire cut', `Cut ${label} wire — wrong wire`);
      }
    } else if (payload.kind === 'toggle_port') {
      if (room.stage !== 2) {
        throw new GameError('STALE_STAGE', 'That control is no longer active.', 409);
      }
      if (role !== 'operator') {
        throw new GameError('FORBIDDEN', 'Only the Operator can toggle ports.', 403);
      }
      const key = String(payload.port);
      const def = PORT_DEFS.find((item) => item.port === payload.port);
      const next = !Boolean(newState.fw_ports[key]);
      newState.fw_ports[key] = next;
      audits.push({
        timestamp_sec: elapsed,
        stage: room.stage,
        role,
        op,
        accepted: true,
        detail: `Port ${payload.port} (${def?.label ?? 'Unknown'}) toggled ${next ? 'OPEN' : 'CLOSED'}`,
      });
    } else if (payload.kind === 'apply_firewall') {
      if (room.stage !== 2) {
        throw new GameError('STALE_STAGE', 'That control is no longer active.', 409);
      }
      if (!getApplyRoles(playerCount as PlayerCount).includes(role)) {
        throw new GameError('FORBIDDEN', 'Only the Operator can apply firewall rules.', 403);
      }
      if (firewallPortsEqual(newState.fw_ports, puzzles.firewall.target_ports)) {
        newRoom.stage = 3;
        newState.db_entered = [];
        audits.push({
          timestamp_sec: elapsed,
          stage: room.stage,
          role,
          op,
          accepted: true,
          detail: 'Firewall rules accepted — Stage 2 cleared',
        });
      } else {
        recordWrongMove(
          'Firewall rejected — ports do not match the runbook',
          'Applied firewall rules — rejected, ports incorrect',
        );
      }
    } else {
      if (room.stage !== 3) {
        throw new GameError('STALE_STAGE', 'That control is no longer active.', 409);
      }
      if (!getPushRoles(playerCount as PlayerCount).includes(role)) {
        throw new GameError('FORBIDDEN', 'Only the Operator can enter rollback tokens.', 403);
      }
      const visibleTokens = getOperatorTokens(
        puzzles.rollback,
        role,
        playerCount as PlayerCount,
      );
      if (!visibleTokens.some((item) => item.id === payload.token)) {
        throw new GameError(
          'FORBIDDEN_TOKEN',
          'That token is not on your screen. Read the other Operator’s tokens.',
          403,
        );
      }

      const tokenLabel = puzzles.rollback.token_labels[payload.token] ?? payload.token;
      const expected = puzzles.rollback.target_sequence[newState.db_entered.length];
      if (payload.token === expected) {
        newState.db_entered.push(payload.token);
        if (newState.db_entered.length >= 3) {
          newRoom.status = 'won';
          newRoom.outcome = 'won';
          newRoom.finished_elapsed_sec = elapsed;
          newRoom.finish_reason = 'All three systems restored';
          audits.push({
            timestamp_sec: elapsed,
            stage: room.stage,
            role,
            op,
            accepted: true,
            detail: `Entered ${payload.token} (${tokenLabel}) — rollback complete`,
          });
        } else {
          audits.push({
            timestamp_sec: elapsed,
            stage: room.stage,
            role,
            op,
            accepted: true,
            detail: `Entered ${payload.token} (${tokenLabel}) (${newState.db_entered.length}/3)`,
          });
        }
      } else {
        newState.db_entered = [];
        recordWrongMove(
          `Wrong token ${payload.token} — sequence reset`,
          `Pressed ${payload.token} (${tokenLabel}) — wrong token, sequence reset`,
        );
      }
    }

    newRoom.version = room.version + 1;
    newRoom.commit_id = crypto.randomUUID();
    newRoom.updated_at = now;
    newRoom.state_json = JSON.stringify(newState);

    // Single compare-and-swap attempt. A stale duplicate tap is rejected, never re-applied.
    const committed = await this.store.commit(newRoom, room.version, audits);
    if (!committed) {
      throw new GameError(
        'STALE_STATE',
        'State changed. Check your screen and tap again.',
        409,
        false,
      );
    }

    return this.getRoleState(roomCode, token, now);
  }

  // ---------------------------------------------------------------------------
  // sendChat: plain text for the room. Chat never changes game state or scores.
  // ---------------------------------------------------------------------------

  async sendChat(
    roomCodeInput: string,
    playerTokenInput: string,
    textInput: unknown,
    nowOverride?: number,
  ): Promise<RoleState> {
    const now = nowOverride ?? this.now();
    const roomCode = normalizeRoomCode(roomCodeInput);
    const token = parseToken(playerTokenInput);
    const text = normalizeChatText(textInput);

    const room = await this.store.getRoom(roomCode);
    if (!room) throw new GameError('ROOM_NOT_FOUND', 'That room no longer exists.', 404);

    const players = await this.store.listPlayers(roomCode);
    const actor = authenticate(players, token);

    let elapsedSec = 0;
    if (room.status === 'active') {
      elapsedSec = Math.min(this.activeElapsed(room, now), MATCH_TIME_LIMIT_SEC);
    } else if (room.status === 'won' || room.status === 'failed') {
      elapsedSec = room.finished_elapsed_sec ?? 0;
    }

    await this.store.addChatMessage({
      room_code: roomCode,
      player_id: actor.id,
      sender_name: actor.display_name,
      text,
      elapsed_sec: elapsedSec,
      created_at: now,
    });

    return this.getRoleState(roomCode, token, now);
  }

  // ---------------------------------------------------------------------------
  // leaveRoom
  // ---------------------------------------------------------------------------

  async leaveRoom(
    roomCodeInput: string,
    playerTokenInput: string,
    nowOverride?: number,
  ): Promise<void> {
    const now = nowOverride ?? this.now();
    const roomCode = normalizeRoomCode(roomCodeInput);
    const token = parseToken(playerTokenInput);

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const room = await this.store.getRoom(roomCode);
      if (!room) throw new GameError('ROOM_NOT_FOUND', 'That room no longer exists.', 404);
      const players = await this.store.listPlayers(roomCode);
      const actor = authenticate(players, token);

      const others = players
        .filter((player) => player.id !== actor.id)
        .sort((a, b) => {
          const connectedDelta = Number(isConnected(b, now)) - Number(isConnected(a, now));
          if (connectedDelta !== 0) return connectedDelta;
          return a.joined_at - b.joined_at;
        });

      let newHostId: string | null = null;
      if (actor.is_host === 1 && others.length > 0) {
        newHostId = (others.find((player) => isConnected(player, now)) ?? others[0])?.id ?? null;
      }

      const remove = room.status !== 'active';
      const left = await this.store.leavePlayer({
        room,
        expectedVersion: room.version,
        actorId: actor.id,
        remove,
        newHostId,
        now,
      });
      if (left) return;
    }

    throw new GameError('ROOM_BUSY', 'The room changed while leaving. Try again.', 409);
  }

  // ---------------------------------------------------------------------------
  // Time limit
  // ---------------------------------------------------------------------------

  private async finalizeTimeout(room: RoomRecord, now: number): Promise<RoomRecord> {
    let current = room;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (current.status !== 'active') return current;
      if (this.activeElapsed(current, now) < MATCH_TIME_LIMIT_SEC) return current;

      const failedRoom: RoomRecord = {
        ...current,
        status: 'failed',
        outcome: 'failed',
        finished_elapsed_sec: MATCH_TIME_LIMIT_SEC,
        finish_reason: 'Time limit reached — 05:00',
        version: current.version + 1,
        commit_id: crypto.randomUUID(),
        updated_at: now,
      };
      const audit: AuditEvent = {
        timestamp_sec: MATCH_TIME_LIMIT_SEC,
        stage: current.stage,
        role: 'system',
        op: 'timeout',
        accepted: false,
        detail: 'Time limit reached — system meltdown',
      };
      const committed = await this.store.commit(failedRoom, current.version, [audit]);
      if (committed) return failedRoom;

      const reread = await this.store.getRoom(current.room_code);
      if (!reread) return failedRoom;
      current = reread;
    }
    return current;
  }
}

// Re-exported helpers for tests that build projections without a database.
export { applyShardTransform, generatePuzzles, isValidSeed, normalizeSeed, projectRolePanel };
export type { Outcome, RoomStatus };
