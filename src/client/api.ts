import type {
  ApiResponse,
  RoleState,
  SeedMode,
} from '../shared/types';

export type IntentBody =
  | { intent: 'createRoom'; display_name: string; seed?: string }
  | { intent: 'joinRoom'; display_name: string; room_code: string }
  | { intent: 'startGame'; room_code: string; player_token: string; seed?: string }
  | {
      intent: 'submitAction';
      room_code: string;
      player_token: string;
      op: string;
      payload: Record<string, unknown>;
    }
  | { intent: 'sendChat'; room_code: string; player_token: string; text: string }
  | { intent: 'leave'; room_code: string; player_token: string };

async function postJson(path: string, body: unknown): Promise<ApiResponse> {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      credentials: 'omit',
    });
    const data = (await response.json()) as ApiResponse;
    if (!data || typeof data !== 'object' || typeof (data as ApiResponse).ok !== 'boolean') {
      return {
        ok: false,
        error: { code: 'BAD_RESPONSE', message: 'Unexpected server response. Try again.' },
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      error: {
        code: 'NETWORK_ERROR',
        message: 'Cannot reach the server. Check your connection and try again.',
      },
    };
  }
}

export function postIntent(body: IntentBody): Promise<ApiResponse> {
  return postJson('/api/intent', body);
}

export function fetchRoleState(roomCode: string, playerToken: string): Promise<ApiResponse> {
  return postJson('/api/state', { room_code: roomCode, player_token: playerToken });
}

export interface JoinResult {
  ok: true;
  playerToken: string;
  state: RoleState;
  mode: SeedMode;
}

export interface FailResult {
  ok: false;
  code: string;
  message: string;
}

function toJoinResult(response: ApiResponse): JoinResult | FailResult {
  if (!response.ok) return { ok: false, code: response.error.code, message: response.error.message };
  if (!response.player_token || !response.state) {
    return { ok: false, code: 'BAD_RESPONSE', message: 'Unexpected server response. Try again.' };
  }
  return {
    ok: true,
    playerToken: response.player_token,
    state: response.state,
    mode: response.state.panel.mode === 'tournament' ? 'tournament' : 'quick',
  };
}

export async function joinRoomRequest(input: {
  displayName: string;
  roomCode: string;
}): Promise<JoinResult | FailResult> {
  const body: IntentBody = {
    intent: 'joinRoom',
    display_name: input.displayName,
    room_code: input.roomCode,
  };
  return toJoinResult(await postIntent(body));
}

export async function createRoomRequest(input: {
  displayName: string;
  seed?: string;
}): Promise<JoinResult | FailResult> {
  const body: IntentBody = {
    intent: 'createRoom',
    display_name: input.displayName,
    ...(input.seed ? { seed: input.seed } : {}),
  };
  return toJoinResult(await postIntent(body));
}
