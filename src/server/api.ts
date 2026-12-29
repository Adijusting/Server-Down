import type { ApiError } from '../shared/types';
import {
  GameError,
  assertExactKeys,
  isPlainObject,
  type GameService,
} from './service';

const CREATE_KEYS = ['intent', 'display_name', 'seed'] as const;
const JOIN_KEYS = ['intent', 'room_code', 'display_name'] as const;
const START_KEYS = ['intent', 'room_code', 'player_token', 'seed'] as const;
const ACTION_KEYS = ['intent', 'room_code', 'player_token', 'op', 'payload'] as const;
const CHAT_KEYS = ['intent', 'room_code', 'player_token', 'text'] as const;
const LEAVE_KEYS = ['intent', 'room_code', 'player_token'] as const;
const STATE_KEYS = ['room_code', 'player_token'] as const;

function requireStringField(
  body: Record<string, unknown>,
  key: string,
  code: string,
  message: string,
): string {
  const value = body[key];
  if (typeof value !== 'string') throw new GameError(code, message, 400);
  return value;
}

function optionalSeedField(body: Record<string, unknown>): string | undefined {
  if (!('seed' in body) || body.seed === undefined) return undefined;
  if (typeof body.seed !== 'string') {
    throw new GameError('INVALID_SEED', 'Tournament seed must be 2–24 characters.', 400);
  }
  return body.seed;
}

export interface IntentResult {
  player_token?: string;
  state?: Awaited<ReturnType<GameService['getRoleState']>>;
}

/**
 * Strict intent parser. Unexpected fields are rejected before the service sees them,
 * so clients can never submit outcomes such as `solved` or an alternative `stage`.
 */
export async function dispatchIntent(service: GameService, raw: unknown): Promise<IntentResult> {
  if (!isPlainObject(raw)) {
    throw new GameError('INVALID_INTENT', 'Request body must be a JSON object.', 400);
  }
  const intent = raw.intent;
  if (typeof intent !== 'string') {
    throw new GameError('INVALID_INTENT', 'Missing intent.', 400);
  }

  if (intent === 'createRoom') {
    assertExactKeys(raw, CREATE_KEYS, 'INVALID_INTENT', 'createRoom');
    const seed = optionalSeedField(raw);
    const result = await service.createRoom({
      display_name: requireStringField(raw, 'display_name', 'INVALID_DISPLAY_NAME', 'Display name is required.'),
      ...(seed !== undefined ? { seed } : {}),
    });
    return { player_token: result.player_token, state: result.state };
  }

  if (intent === 'joinRoom') {
    assertExactKeys(raw, JOIN_KEYS, 'INVALID_INTENT', 'joinRoom');
    const result = await service.joinRoom({
      display_name: requireStringField(raw, 'display_name', 'INVALID_DISPLAY_NAME', 'Display name is required.'),
      room_code: requireStringField(raw, 'room_code', 'INVALID_ROOM_CODE', 'Room code is required.'),
    });
    return { player_token: result.player_token, state: result.state };
  }

  if (intent === 'startGame') {
    assertExactKeys(raw, START_KEYS, 'INVALID_INTENT', 'startGame');
    const seed = optionalSeedField(raw);
    const state = await service.startGame(
      requireStringField(raw, 'room_code', 'INVALID_ROOM_CODE', 'Room code is required.'),
      requireStringField(raw, 'player_token', 'SESSION_INVALID', 'Player session is required.'),
      seed,
    );
    return { state };
  }

  if (intent === 'submitAction') {
    assertExactKeys(raw, ACTION_KEYS, 'INVALID_INTENT', 'submitAction');
    const state = await service.submitAction(
      requireStringField(raw, 'room_code', 'INVALID_ROOM_CODE', 'Room code is required.'),
      requireStringField(raw, 'player_token', 'SESSION_INVALID', 'Player session is required.'),
      raw.op,
      raw.payload,
    );
    return { state };
  }

  if (intent === 'sendChat') {
    assertExactKeys(raw, CHAT_KEYS, 'INVALID_INTENT', 'sendChat');
    const state = await service.sendChat(
      requireStringField(raw, 'room_code', 'INVALID_ROOM_CODE', 'Room code is required.'),
      requireStringField(raw, 'player_token', 'SESSION_INVALID', 'Player session is required.'),
      requireStringField(raw, 'text', 'INVALID_MESSAGE', 'Message must be 1–200 characters.'),
    );
    return { state };
  }

  if (intent === 'leave') {
    assertExactKeys(raw, LEAVE_KEYS, 'INVALID_INTENT', 'leave');
    await service.leaveRoom(
      requireStringField(raw, 'room_code', 'INVALID_ROOM_CODE', 'Room code is required.'),
      requireStringField(raw, 'player_token', 'SESSION_INVALID', 'Player session is required.'),
    );
    return {};
  }

  throw new GameError('INVALID_INTENT', 'Unknown intent.', 400);
}

export async function handleStateRequest(service: GameService, raw: unknown) {
  if (!isPlainObject(raw)) {
    throw new GameError('INVALID_REQUEST', 'Request body must be a JSON object.', 400);
  }
  assertExactKeys(raw, STATE_KEYS, 'INVALID_REQUEST', 'state request');
  const roomCode = requireStringField(raw, 'room_code', 'INVALID_ROOM_CODE', 'Room code is required.');
  const token = requireStringField(raw, 'player_token', 'SESSION_INVALID', 'Player session is required.');
  return service.getRoleState(roomCode, token);
}

export function errorPayload(error: GameError): { error: ApiError; penalty: boolean } {
  return { error: { code: error.code, message: error.message }, penalty: error.penalty };
}
