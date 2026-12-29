import { describe, expect, it } from 'vitest';
import { dispatchIntent } from '../src/server/api';
import { WIRE_DEFS, generatePuzzles } from '../src/server/engine';
import { MemoryStore } from '../src/server/memory-store';
import { GameError, GameService } from '../src/server/service';
import {
  MATCH_TIME_LIMIT_SEC,
  type PlayerCount,
  type Role,
  type RoleState,
} from '../src/shared/types';
import { solveBreaker, solveFirewall, solveRollback, viewsFromStates } from './solvers';

const TOP_LEVEL_KEYS = [
  'chat',
  'elapsed_sec',
  'game_over',
  'latest_penalty',
  'max_mistakes',
  'mistakes',
  'panel',
  'players',
  'role',
  'room_code',
  'stage',
  'status',
  'total_stages',
].sort();

interface Harness {
  code: string;
  seed: string;
  service: GameService;
  store: MemoryStore;
  clock: { now: number };
  players: { token: string; name: string }[];
  startedAt: number;
}

async function startHarness(count: PlayerCount, seed: string, _code: string): Promise<Harness> {
  const clock = { now: 1_800_000_000_000 };
  const store = new MemoryStore();
  const service = new GameService(store, () => clock.now);
  const players: { token: string; name: string }[] = [];

  // The host creates the room and receives the room code from the server.
  const host = await service.createRoom({ display_name: 'Player 1', seed, now: clock.now });
  const code = host.state.room_code;
  players.push({ token: host.player_token, name: 'Player 1' });
  for (let i = 1; i < count; i += 1) {
    const joined = await service.joinRoom({
      display_name: `Player ${i + 1}`,
      room_code: code,
      now: clock.now,
    });
    players.push({ token: joined.player_token, name: `Player ${i + 1}` });
  }

  const startedAt = clock.now;
  const started = await service.startGame(code, players[0]!.token, seed, clock.now);
  expect(started.status).toBe('active');
  return { code, seed, service, store, clock, players, startedAt };
}

/** Read every player's private projection and map roles back to the token that owns them. */
async function statesWithTokens(
  room: Pick<Harness, 'code' | 'service' | 'clock' | 'players'>,
): Promise<{
  states: Record<Role, RoleState>;
  tokens: Record<Role, string>;
}> {
  const states: Record<Role, RoleState> = {} as Record<Role, RoleState>;
  const tokens: Record<Role, string> = {} as Record<Role, string>;
  for (const player of room.players) {
    const state = await room.service.getRoleState(room.code, player.token, room.clock.now);
    if (!state.role) throw new Error('Active player is missing a role');
    states[state.role] = state;
    tokens[state.role] = player.token;
  }
  return { states, tokens };
}

function expectGameError(error: unknown, code: string, penalty = false): void {
  expect(error).toBeInstanceOf(GameError);
  const gameError = error as GameError;
  expect(gameError.code).toBe(code);
  expect(gameError.penalty).toBe(penalty);
}

async function expectReject(promise: Promise<unknown>, code: string, penalty = false): Promise<void> {
  let resolved = false;
  try {
    await promise;
    resolved = true;
  } catch (error) {
    expectGameError(error, code, penalty);
  }
  if (resolved) throw new Error(`Expected rejection with ${code}`);
}

function settleError(result: PromiseSettledResult<RoleState>): GameError {
  if (result.status !== 'rejected') throw new Error('Expected a rejected action');
  expect(result.reason).toBeInstanceOf(GameError);
  return result.reason as GameError;
}

// ---------------------------------------------------------------------------
// 3. Full 5-player split solve + authorization errors
// ---------------------------------------------------------------------------

describe('5-player split solve across all three stages', () => {
  it('solves with projected information only and never penalizes unauthorized actions', async () => {
    const room = await startHarness(5, 'ops-9', 'FIVE-1');
    let { states, tokens } = await statesWithTokens(room);

    expect(new Set(Object.values(states).map((s) => s.role))).toEqual(
      new Set(['operator', 'operator_console', 'diagnostics', 'manual_a', 'manual_b']),
    );
    // The host (first player) always gets the Operator role with the tap controls.
    expect(tokens.operator).toBe(room.players[0]!.token);

    // ---------------- Stage 1: Breaker Panel ----------------
    const breaker = solveBreaker(viewsFromStates(states), 5);
    const diagnosticsPanelBefore = JSON.stringify(states.diagnostics!.panel);

    await expectReject(
      room.service.submitAction(room.code, tokens.diagnostics!, 'cut_wire', { color: breaker.wire }, room.clock.now),
      'FORBIDDEN',
    );
    // Protocol error: extra outcome field.
    await expectReject(
      room.service.submitAction(
        room.code,
        tokens.operator!,
        'cut_wire',
        { color: breaker.wire, solved: true },
        room.clock.now,
      ),
      'INVALID_PAYLOAD',
    );
    // Protocol error: extra top-level field on the intent itself.
    await expectReject(
      dispatchIntent(room.service, {
        intent: 'submitAction',
        room_code: room.code,
        player_token: tokens.operator!,
        op: 'cut_wire',
        payload: { color: breaker.wire },
        solved: true,
      }),
      'INVALID_INTENT',
    );

    let state = await room.service.getRoleState(room.code, tokens.operator!, room.clock.now);
    expect(state.stage).toBe(1);
    expect(state.mistakes).toBe(0);
    expect(state.latest_penalty).toBeNull();
    expect(await room.store.listAudit(room.code)).toHaveLength(0);
    // The diagnostics caller got an error only for itself; its view did not change.
    expect(JSON.stringify(states.diagnostics!.panel)).toBe(diagnosticsPanelBefore);

    room.clock.now += 3000;
    state = await room.service.submitAction(
      room.code,
      tokens.operator!,
      'cut_wire',
      { color: breaker.wire },
      room.clock.now,
    );
    expect(state.stage).toBe(2);
    expect(state.mistakes).toBe(0);
    ({ states, tokens } = await statesWithTokens(room));

    // ---------------- Stage 2: Port Firewall ----------------
    const firewall = solveFirewall(viewsFromStates(states), 5);
    expect(firewall.applyRole).toBe('operator');

    await expectReject(
      room.service.submitAction(room.code, tokens.operator_console!, 'apply_firewall', {}, room.clock.now),
      'FORBIDDEN',
    );
    await expectReject(
      room.service.submitAction(room.code, tokens.diagnostics!, 'toggle_port', { port: 22 }, room.clock.now),
      'FORBIDDEN',
    );
    await expectReject(
      room.service.submitAction(
        room.code,
        tokens.operator_console!,
        'toggle_port',
        { port: 22 },
        room.clock.now,
      ),
      'FORBIDDEN',
    );

    state = await room.service.getRoleState(room.code, tokens.operator_console!, room.clock.now);
    expect(state.stage).toBe(2);
    expect(state.mistakes).toBe(0);

    // A real wrong Apply by the host Operator costs one penalty.
    room.clock.now += 3000;
    state = await room.service.submitAction(
      room.code,
      tokens.operator!,
      'apply_firewall',
      {},
      room.clock.now,
    );
    expect(state.stage).toBe(2);
    expect(state.mistakes).toBe(1);
    expect(state.latest_penalty).toMatchObject({
      added_sec: 20,
      mistakes: 1,
      actor_role: 'operator',
      timestamp_sec: 6,
    });

    for (const port of firewall.toggles) {
      state = await room.service.submitAction(
        room.code,
        tokens.operator!,
        'toggle_port',
        { port },
        room.clock.now,
      );
      expect(state.mistakes).toBe(1);
    }

    room.clock.now += 3000;
    state = await room.service.submitAction(
      room.code,
      tokens.operator!,
      'apply_firewall',
      {},
      room.clock.now,
    );
    expect(state.stage).toBe(3);
    expect(state.status).toBe('active');
    expect(state.mistakes).toBe(1);
    ({ states, tokens } = await statesWithTokens(room));

    // ---------------- Stage 3: Database Rollback ----------------
    const rollback = solveRollback(viewsFromStates(states), 5);
    room.clock.now += 3000;

    // Non-host roles cannot push tokens; only the host Operator has controls.
    await expectReject(
      room.service.submitAction(
        room.code,
        tokens.diagnostics!,
        'push_token',
        { token: rollback.sequence[0] },
        room.clock.now,
      ),
      'FORBIDDEN',
    );
    await expectReject(
      room.service.submitAction(
        room.code,
        tokens.manual_a!,
        'push_token',
        { token: rollback.sequence[0] },
        room.clock.now,
      ),
      'FORBIDDEN',
    );
    await expectReject(
      room.service.submitAction(
        room.code,
        tokens.operator_console!,
        'push_token',
        { token: rollback.sequence[0] },
        room.clock.now,
      ),
      'FORBIDDEN',
    );
    expect(rollback.wrongActor).toBe('operator');
    expect(Object.values(rollback.actorByToken).every((actor) => actor === 'operator')).toBe(true);

    state = await room.service.getRoleState(room.code, tokens.operator!, room.clock.now);
    expect(state.mistakes).toBe(1);
    expect(state.stage).toBe(3);

    // A real wrong token costs a penalty and clears entered_sequence to [].
    state = await room.service.submitAction(
      room.code,
      tokens[rollback.wrongActor]!,
      'push_token',
      { token: rollback.wrongToken },
      room.clock.now,
    );
    expect(state.status).toBe('active');
    expect(state.stage).toBe(3);
    expect(state.mistakes).toBe(2);
    expect(state.latest_penalty).toMatchObject({
      added_sec: 20,
      mistakes: 2,
      actor_role: rollback.wrongActor,
    });
    expect(state.latest_penalty?.reason).toContain(rollback.wrongToken);

    let resetViews = viewsFromStates((await statesWithTokens(room)).states);
    expect(resetViews.operator?.entered_sequence).toEqual([]);
    expect(resetViews.operator_console?.entered_sequence).toEqual([]);

    // Enter the derived sequence; the host presses every token on its own phone.
    for (let i = 0; i < rollback.sequence.length; i += 1) {
      const token = rollback.sequence[i] as string;
      const actor = rollback.actorByToken[token] as Role;
      room.clock.now += 1000;
      state = await room.service.submitAction(
        room.code,
        tokens[actor]!,
        'push_token',
        { token },
        room.clock.now,
      );
      if (i < 2) {
        expect(state.status).toBe('active');
        resetViews = viewsFromStates((await statesWithTokens(room)).states);
        expect(resetViews.operator?.entered_sequence).toHaveLength(i + 1);
        expect(resetViews.operator_console?.entered_sequence).toEqual(
          resetViews.operator?.entered_sequence,
        );
      }
    }

    expect(state.status).toBe('won');
    expect(state.stage).toBe(3);
    expect(state.mistakes).toBe(2);
    expect(state.game_over).not.toBeNull();
    const gameOver = state.game_over!;
    expect(gameOver.outcome).toBe('won');
    expect(gameOver.penalty_sec).toBe(40);
    expect(gameOver.effective_time_sec).toBe(gameOver.finished_elapsed_sec + 40);
    expect(gameOver.finished_elapsed_sec).toBe(Math.floor((room.clock.now - room.startedAt) / 1000));
    expect(gameOver.audit_log.filter((event) => !event.accepted)).toHaveLength(2);
    expect(gameOver.audit_log.filter((event) => event.accepted).length).toBeGreaterThanOrEqual(8);
    expect(gameOver.audit_log.every((event) => event.role !== 'system')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 4. Zero secret leakage across 3-, 4- and 5-player modes
// ---------------------------------------------------------------------------

const FORBIDDEN_KEYS = new Set([
  'truth',
  'player_token',
  'token',
  'target_wire',
  'target_ports',
  'target_sequence',
  'initial_ports',
]);

function collectKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, out);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      out.push(key);
      collectKeys(child, out);
    }
  }
  return out;
}

function allowedPanelKeys(count: PlayerCount, stage: number, role: Role): string[] {
  if (stage === 1) {
    if (role === 'operator') return count === 5 ? ['wires'] : ['blinking_led', 'led_labels', 'wires'];
    if (role === 'operator_console') return ['blinking_led', 'led_labels'];
    if (role === 'diagnostics') return ['error_code', 'service', 'status_label'];
    return ['rules'];
  }
  if (stage === 2) {
    if (role === 'operator') {
      return count === 5
        ? ['can_apply', 'port_labels', 'ports']
        : ['can_apply', 'panel_mode', 'port_labels', 'ports'];
    }
    if (role === 'operator_console') {
      return ['can_apply', 'panel_mode', 'port_labels', 'ports_snapshot'];
    }
    if (role === 'diagnostics') return ['incident_profile', 'profile_label', 'replication_status'];
    if (role === 'manual_a') return ['base_rules', 'port_labels', 'profile_labels'];
    if (role === 'manual_b') return ['overrides'];
    return ['base_rules', 'overrides', 'port_labels', 'profile_labels'];
  }
  if (role === 'operator') {
    return ['entered_sequence', 'token_labels', 'tokens', 'total_steps'];
  }
  if (role === 'operator_console') {
    return ['entered_sequence', 'total_steps', 'wal_corrupt', 'wal_label'];
  }
  if (role === 'diagnostics') {
    return count === 5
      ? ['cluster_tier', 'shard_prefix']
      : ['cluster_tier', 'shard_prefix', 'wal_corrupt', 'wal_label'];
  }
  if (role === 'manual_a') return ['tier_sequences'];
  if (role === 'manual_b') return ['shard_rules', 'wal_override'];
  return ['shard_rules', 'tier_sequences', 'wal_override'];
}

function assertSafeState(
  state: RoleState,
  context: string,
  secrets: string[],
  count: PlayerCount,
): void {
  const json = JSON.stringify(state);
  expect(json, `${context}: truth key`).not.toContain('"truth"');
  expect(json, `${context}: player_token key`).not.toContain('"player_token"');
  for (const secret of secrets) {
    expect(json, `${context}: leaked a player token`).not.toContain(secret);
  }
  expect(Object.keys(state).sort(), `${context}: top-level shape`).toEqual(TOP_LEVEL_KEYS);
  for (const key of collectKeys(state)) {
    expect(FORBIDDEN_KEYS.has(key), `${context}: forbidden key ${key}`).toBe(false);
  }
  for (const player of state.players) {
    expect(Object.keys(player).sort()).toEqual([
      'connected',
      'display_name',
      'is_host',
      'is_you',
      'role',
    ]);
  }
  if (state.status === 'lobby') {
    expect(state.game_over).toBeNull();
    const keys = Object.keys(state.panel).sort();
    const expected = ['can_start', 'connected_count', 'max_players', 'min_players', 'mode'];
    if (state.panel.seed !== undefined) expected.push('seed');
    expect(keys).toEqual(expected.sort());
  } else if (state.status === 'active') {
    expect(state.game_over).toBeNull();
    const expected = allowedPanelKeys(count, state.stage, state.role as Role).sort();
    expect(Object.keys(state.panel).sort(), `${context}: panel keys`).toEqual(expected);
  } else {
    expect(Object.keys(state.panel)).toEqual([]);
    expect(state.game_over).not.toBeNull();
    expect(Object.keys(state.game_over!).sort()).toEqual([
      'audit_log',
      'effective_time_sec',
      'finished_elapsed_sec',
      'mistakes',
      'mode',
      'outcome',
      'penalty_sec',
      'reason',
      'seed',
    ]);
  }
  if (state.latest_penalty) {
    expect(Object.keys(state.latest_penalty).sort()).toEqual([
      'actor_role',
      'added_sec',
      'id',
      'mistakes',
      'reason',
      'timestamp_sec',
    ]);
  }
}

describe('secret isolation', () => {
  it('never projects truth or player tokens in 3-, 4- or 5-player modes', async () => {
    for (const count of [3, 4, 5] as PlayerCount[]) {
      const seed = `LEAK-${count}`;
      const clock = { now: 1_800_000_000_000 };
      const store = new MemoryStore();
      const service = new GameService(store, () => clock.now);
      const players: { token: string; name: string }[] = [];

      const host = await service.createRoom({ display_name: 'Player 1', seed, now: clock.now });
      const code = host.state.room_code;
      players.push({ token: host.player_token, name: 'Player 1' });
      for (let i = 1; i < count; i += 1) {
        const joined = await service.joinRoom({
          display_name: `Player ${i + 1}`,
          room_code: code,
          now: clock.now,
        });
        players.push({ token: joined.player_token, name: `Player ${i + 1}` });
      }
      const allTokens = players.map((player) => player.token);
      expect(new Set(allTokens).size).toBe(count);
      for (const token of allTokens) expect(token.length).toBe(64);

      // Lobby: no tokens or truth in any roster projection.
      for (const token of allTokens) {
        const state = await service.getRoleState(code, token, clock.now);
        assertSafeState(state, `mode ${count} lobby`, allTokens, count);
      }

      await service.startGame(code, players[0]!.token, seed, clock.now);
      const puzzles = generatePuzzles(seed);

      const assertAllStates = async (label: string) => {
        const result = await statesWithTokens({ code, service, clock, players });
        for (const state of Object.values(result.states)) {
          assertSafeState(state, `mode ${count} ${label}`, allTokens, count);
        }
        return result.tokens;
      };

      // Stage 1
      let tokens = await assertAllStates('stage 1');
      await service.submitAction(
        code,
        tokens.operator!,
        'cut_wire',
        { color: puzzles.breaker.target_wire },
        clock.now,
      );

      // Stage 2
      tokens = await assertAllStates('stage 2');
      const applyRole: Role = 'operator';
      for (const [key, value] of Object.entries(puzzles.firewall.target_ports)) {
        if (Boolean(puzzles.firewall.initial_ports[key]) !== Boolean(value)) {
          await service.submitAction(
            code,
            tokens.operator!,
            'toggle_port',
            { port: Number(key) },
            clock.now,
          );
        }
      }
      await service.submitAction(code, tokens[applyRole]!, 'apply_firewall', {}, clock.now);

      // Stage 3
      tokens = await assertAllStates('stage 3');
      for (const tokenId of puzzles.rollback.target_sequence) {
        await service.submitAction(code, tokens.operator!, 'push_token', { token: tokenId }, clock.now);
      }

      // Final projections
      for (const token of allTokens) {
        const state = await service.getRoleState(code, token, clock.now);
        expect(state.status).toBe('won');
        assertSafeState(state, `mode ${count} final`, allTokens, count);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 4b. In-room text chat
// ---------------------------------------------------------------------------

describe('in-room text chat', () => {
  it('shares trimmed messages with the room, validates input, and never changes game state', async () => {
    const clock = { now: 1_800_000_000_000 };
    const store = new MemoryStore();
    const service = new GameService(store, () => clock.now);
    const host = await service.createRoom({ display_name: 'Ada', seed: 'CHAT-1', now: clock.now });
    const code = host.state.room_code;
    const bolt = await service.joinRoom({ display_name: 'Bolt', room_code: code, now: clock.now });
    const cy = await service.joinRoom({ display_name: 'Cy', room_code: code, now: clock.now });
    const hostToken = host.player_token;
    const guestToken = bolt.player_token;

    // Lobby: whitespace is trimmed, sender is the server-side display name, no time is shown.
    clock.now += 1000;
    const sent = await service.sendChat(code, hostToken, '  Check LED-3 first  ', clock.now);
    expect(sent.chat).toEqual([
      { id: 1, sender: 'Ada', text: 'Check LED-3 first', elapsed_sec: 0, is_you: true },
    ]);

    const guestView = await service.getRoleState(code, guestToken, clock.now);
    expect(guestView.chat).toEqual([
      { id: 1, sender: 'Ada', text: 'Check LED-3 first', elapsed_sec: 0, is_you: false },
    ]);
    expect(JSON.stringify(guestView.chat)).not.toContain(hostToken);
    expect(JSON.stringify(guestView.chat)).not.toContain(guestToken);

    // Empty, whitespace-only, over-long and non-string messages are rejected without touching play.
    for (const bad of ['', '   ', 'x'.repeat(201), 'bad\u0007bell', 42, null]) {
      await expectReject(service.sendChat(code, guestToken, bad, clock.now), 'INVALID_MESSAGE');
    }
    await expectReject(service.sendChat(code, 'f'.repeat(64), 'hello', clock.now), 'SESSION_INVALID');
    await expectReject(
      dispatchIntent(service, {
        intent: 'sendChat',
        room_code: code,
        player_token: guestToken,
        text: 'hello',
        stage: 2,
      }),
      'INVALID_INTENT',
    );
    // The 200-character limit counts visible characters, so 200 emoji fit.
    const emoji = '😀'.repeat(200);
    const emojiView = await service.sendChat(code, guestToken, emoji, clock.now);
    expect(emojiView.chat[1]).toMatchObject({ sender: 'Bolt', text: emoji, is_you: true });
    expect(emojiView.mistakes).toBe(0);
    expect(emojiView.stage).toBe(1);

    // Game start keeps the lobby chat; active messages carry the server elapsed time.
    clock.now += 1000;
    await service.getRoleState(code, cy.player_token, clock.now);
    const started = await service.startGame(code, hostToken, undefined, clock.now);
    expect(started.status).toBe('active');
    expect(started.chat).toHaveLength(2);

    clock.now += 4200;
    const active = await service.sendChat(code, hostToken, 'Cut the amber dotted wire', clock.now);
    expect(active.chat).toHaveLength(3);
    expect(active.chat[2]).toMatchObject({
      sender: 'Ada',
      text: 'Cut the amber dotted wire',
      elapsed_sec: 4,
      is_you: true,
    });
    expect(active.stage).toBe(1);
    expect(active.mistakes).toBe(0);
    expect(active.latest_penalty).toBeNull();
    expect(active.role).toBe('operator');

    const otherView = await service.getRoleState(code, cy.player_token, clock.now);
    expect(otherView.chat[2]).toMatchObject({ sender: 'Ada', elapsed_sec: 4, is_you: false });
    expect(otherView.chat.map((message) => message.is_you)).toEqual([false, false, false]);
  });

  it('clears chat when the host starts a new game', async () => {
    const room = await startHarness(3, 'CHAT-2', 'CHAT-2');
    const puzzles = generatePuzzles(room.seed);
    const { tokens } = await statesWithTokens(room);

    room.clock.now += 1000;
    const withChat = await room.service.sendChat(
      room.code,
      tokens.operator!,
      'Cut the amber dotted wire',
      room.clock.now,
    );
    expect(withChat.chat).toHaveLength(1);

    await room.service.submitAction(
      room.code,
      tokens.operator!,
      'cut_wire',
      { color: puzzles.breaker.target_wire },
      room.clock.now,
    );
    for (const [key, value] of Object.entries(puzzles.firewall.target_ports)) {
      if (Boolean(puzzles.firewall.initial_ports[key]) !== Boolean(value)) {
        await room.service.submitAction(room.code, tokens.operator!, 'toggle_port', { port: Number(key) }, room.clock.now);
      }
    }
    await room.service.submitAction(room.code, tokens.operator!, 'apply_firewall', {}, room.clock.now);
    for (const tokenId of puzzles.rollback.target_sequence) {
      await room.service.submitAction(room.code, tokens.operator!, 'push_token', { token: tokenId }, room.clock.now);
    }
    const won = await room.service.getRoleState(room.code, tokens.operator!, room.clock.now);
    expect(won.status).toBe('won');
    expect(won.chat).toHaveLength(1);

    // Play Again (Replay) starts a clean room with no messages from the last outage.
    await statesWithTokens(room);
    room.clock.now += 1000;
    const replay = await room.service.startGame(room.code, tokens.operator!, 'CHAT-3', room.clock.now);
    expect(replay.status).toBe('active');
    expect(replay.chat).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 5. Concurrency and duplicate taps
// ---------------------------------------------------------------------------

describe('atomic compare-and-swap action guard', () => {
  it('lets only one of two simultaneous correct cuts advance the stage', async () => {
    const room = await startHarness(3, 'RACE-A', 'RACE-1');
    const { states, tokens } = await statesWithTokens(room);
    const breaker = solveBreaker(viewsFromStates(states), 3);
    const operatorToken = tokens.operator!;

    const results = await Promise.allSettled([
      room.service.submitAction(room.code, operatorToken, 'cut_wire', { color: breaker.wire }, room.clock.now),
      room.service.submitAction(room.code, operatorToken, 'cut_wire', { color: breaker.wire }, room.clock.now),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejection = settleError(results.find((result) => result.status === 'rejected')!);
    expectGameError(rejection, 'STALE_STATE');

    const state = await room.service.getRoleState(room.code, operatorToken, room.clock.now);
    expect(state.stage).toBe(2);
    expect(state.mistakes).toBe(0);
    const audit = await room.store.listAudit(room.code);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ stage: 1, op: 'cut_wire', accepted: true });
  });

  it('double-counts neither a mistake nor a port toggle and never skips a stage', async () => {
    const room = await startHarness(4, 'RACE-B', 'RACE-2');
    let { states } = await statesWithTokens(room);
    const tokens = (await statesWithTokens(room)).tokens;
    const puzzles = generatePuzzles(room.seed);
    const wrongWire = WIRE_DEFS.find((wire) => wire.color !== puzzles.breaker.target_wire)!;
    const operatorToken = tokens.operator!;

    // Two simultaneous wrong cuts -> exactly one mistake and one audit event.
    let results = await Promise.allSettled([
      room.service.submitAction(room.code, operatorToken, 'cut_wire', { color: wrongWire.color }, room.clock.now),
      room.service.submitAction(room.code, operatorToken, 'cut_wire', { color: wrongWire.color }, room.clock.now),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expectGameError(settleError(results.find((result) => result.status === 'rejected')!), 'STALE_STATE');

    let state = await room.service.getRoleState(room.code, operatorToken, room.clock.now);
    expect(state.stage).toBe(1);
    expect(state.mistakes).toBe(1);
    expect(state.latest_penalty).toMatchObject({ added_sec: 20, mistakes: 1 });
    expect(await room.store.listAudit(room.code)).toHaveLength(1);

    // Advance to stage 2 legitimately with one cut.
    state = await room.service.submitAction(
      room.code,
      operatorToken,
      'cut_wire',
      { color: puzzles.breaker.target_wire },
      room.clock.now,
    );
    expect(state.stage).toBe(2);
    expect(state.mistakes).toBe(1);
    ({ states } = await statesWithTokens(room));

    // Two simultaneous taps on the same port -> only one toggle lands.
    const before = { ...states.operator!.panel.ports };
    results = await Promise.allSettled([
      room.service.submitAction(room.code, operatorToken, 'toggle_port', { port: 22 }, room.clock.now),
      room.service.submitAction(room.code, operatorToken, 'toggle_port', { port: 22 }, room.clock.now),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expectGameError(settleError(results.find((result) => result.status === 'rejected')!), 'STALE_STATE');

    state = await room.service.getRoleState(room.code, operatorToken, room.clock.now);
    const toggledPorts = state.panel.ports as Record<string, boolean>;
    expect(toggledPorts['22']).toBe(!before['22']);
    expect(toggledPorts['80']).toBe(before['80']);
    expect(toggledPorts['443']).toBe(before['443']);
    expect(toggledPorts['5432']).toBe(before['5432']);
    expect(state.stage).toBe(2);
    expect(state.mistakes).toBe(1);

    // The firewall started >= 2 toggles away, so after one toggle Apply is still wrong.
    // Two simultaneous Apply taps -> one penalty (mistakes becomes 2, not 3).
    results = await Promise.allSettled([
      room.service.submitAction(room.code, operatorToken, 'apply_firewall', {}, room.clock.now),
      room.service.submitAction(room.code, operatorToken, 'apply_firewall', {}, room.clock.now),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expectGameError(settleError(results.find((result) => result.status === 'rejected')!), 'STALE_STATE');

    state = await room.service.getRoleState(room.code, operatorToken, room.clock.now);
    expect(state.status).toBe('active');
    expect(state.stage).toBe(2);
    expect(state.mistakes).toBe(2);
    expect(state.latest_penalty).toMatchObject({ mistakes: 2, added_sec: 20 });

    const audit = await room.store.listAudit(room.code);
    expect(audit).toHaveLength(4);
    expect(audit.filter((event) => !event.accepted)).toHaveLength(2);
    expect(audit.map((event) => event.op)).toEqual([
      'cut_wire',
      'cut_wire',
      'toggle_port',
      'apply_firewall',
    ]);
  });

  it('ignores a rapid retry of the same action without a second penalty', async () => {
    const room = await startHarness(3, 'DUP-A', 'RACE-DUP');
    const { tokens } = await statesWithTokens(room);
    const puzzles = generatePuzzles(room.seed);
    const wrongWire = WIRE_DEFS.find((wire) => wire.color !== puzzles.breaker.target_wire)!;
    const operatorToken = tokens.operator!;

    // First wrong cut costs one penalty.
    await room.service.submitAction(
      room.code,
      operatorToken,
      'cut_wire',
      { color: wrongWire.color },
      room.clock.now,
    );

    // The same tap 100 ms later is rejected as a duplicate and does not penalize.
    room.clock.now += 100;
    await expectReject(
      room.service.submitAction(
        room.code,
        operatorToken,
        'cut_wire',
        { color: wrongWire.color },
        room.clock.now,
      ),
      'DUPLICATE_ACTION',
    );
    let state = await room.service.getRoleState(room.code, operatorToken, room.clock.now);
    expect(state.mistakes).toBe(1);
    expect(await room.store.listAudit(room.code)).toHaveLength(1);

    // After the window, the same tap counts as a fresh attempt.
    room.clock.now += 500;
    state = await room.service.submitAction(
      room.code,
      operatorToken,
      'cut_wire',
      { color: wrongWire.color },
      room.clock.now,
    );
    expect(state.mistakes).toBe(2);
    expect(await room.store.listAudit(room.code)).toHaveLength(2);
  });

  it('ends immediately at 3 mistakes with frozen time and a server-side score', async () => {
    const room = await startHarness(3, 'FAIL-3', 'FAIL-3');
    const { tokens } = await statesWithTokens(room);
    const puzzles = generatePuzzles(room.seed);
    const wrong = WIRE_DEFS.find((wire) => wire.color !== puzzles.breaker.target_wire)!;
    const operatorToken = tokens.operator!;

    for (let i = 1; i <= 3; i += 1) {
      room.clock.now += 5000;
      const state = await room.service.submitAction(
        room.code,
        operatorToken,
        'cut_wire',
        { color: wrong.color },
        room.clock.now,
      );
      expect(state.mistakes).toBe(i);
      if (i < 3) {
        expect(state.status).toBe('active');
      } else {
        expect(state.status).toBe('failed');
        expect(state.game_over).toMatchObject({
          outcome: 'failed',
          mistakes: 3,
          finished_elapsed_sec: 15,
          penalty_sec: 60,
          effective_time_sec: 75,
        });
      }
    }
    // Further attempts are rejected without adding mistakes.
    await expectReject(
      room.service.submitAction(room.code, operatorToken, 'cut_wire', { color: wrong.color }, room.clock.now),
      'GAME_NOT_ACTIVE',
    );
    const frozen = await room.service.getRoleState(room.code, operatorToken, room.clock.now + 60_000);
    expect(frozen.game_over?.finished_elapsed_sec).toBe(15);
    expect(frozen.elapsed_sec).toBe(15);
    expect(await room.store.listAudit(room.code)).toHaveLength(3);
  });

  it('fails the match at the 5-minute server time limit, not by client clocks', async () => {
    const room = await startHarness(3, 'TIME-5', 'TIME-5');
    const { tokens } = await statesWithTokens(room);
    room.clock.now = room.startedAt + MATCH_TIME_LIMIT_SEC * 1000;
    const state = await room.service.getRoleState(room.code, tokens.operator!, room.clock.now);
    expect(state.status).toBe('failed');
    expect(state.elapsed_sec).toBe(MATCH_TIME_LIMIT_SEC);
    expect(state.game_over).toMatchObject({
      outcome: 'failed',
      finished_elapsed_sec: 300,
      penalty_sec: 0,
      effective_time_sec: 300,
    });
    expect(state.game_over?.audit_log[0]).toMatchObject({
      role: 'system',
      op: 'timeout',
      accepted: false,
      timestamp_sec: 300,
    });
  });
});

// ---------------------------------------------------------------------------
// Real server-side DB rollback reset across many seeds
// ---------------------------------------------------------------------------

describe('DB Rollback server reset', () => {
  it('clears entered_sequence on a wrong token and still wins on the next try (50 seeds)', async () => {
    for (let i = 0; i < 50; i += 1) {
      const seed = `RESET-${String(i).padStart(3, '0')}`;
      const room = await startHarness(5, seed, `RST-${i}`);
      const puzzles = generatePuzzles(seed);
      let { tokens } = await statesWithTokens(room);

      await room.service.submitAction(
        room.code,
        tokens.operator!,
        'cut_wire',
        { color: puzzles.breaker.target_wire },
        room.clock.now,
      );

      for (const [key, value] of Object.entries(puzzles.firewall.target_ports)) {
        if (Boolean(puzzles.firewall.initial_ports[key]) !== Boolean(value)) {
          await room.service.submitAction(
            room.code,
            tokens.operator!,
            'toggle_port',
            { port: Number(key) },
            room.clock.now,
          );
        }
      }
      await room.service.submitAction(
        room.code,
        tokens.operator!,
        'apply_firewall',
        {},
        room.clock.now,
      );
      ({ tokens } = await statesWithTokens(room));

      const allTokens = puzzles.rollback.tokens.map((token) => token.id);
      const target = puzzles.rollback.target_sequence;

      // First correct token -> progress 1.
      let state = await room.service.submitAction(
        room.code,
        tokens.operator!,
        'push_token',
        { token: target[0] },
        room.clock.now,
      );
      let views = viewsFromStates((await statesWithTokens(room)).states);
      expect(views.operator?.entered_sequence, `seed ${seed}`).toEqual([target[0]]);

      // A wrong token -> +20s and reset to [].
      const wrongToken = allTokens.find((tokenId) => tokenId !== target[1])!;
      room.clock.now += 500;
      state = await room.service.submitAction(
        room.code,
        tokens.operator!,
        'push_token',
        { token: wrongToken },
        room.clock.now,
      );
      views = viewsFromStates((await statesWithTokens(room)).states);
      expect(state.mistakes, `seed ${seed}`).toBe(1);
      expect(state.stage, `seed ${seed}`).toBe(3);
      expect(views.operator?.entered_sequence, `seed ${seed}`).toEqual([]);
      expect(views.operator_console?.entered_sequence, `seed ${seed}`).toEqual([]);

      // Full correct sequence wins.
      room.clock.now += 500;
      for (const tokenId of target) {
        state = await room.service.submitAction(
          room.code,
          tokens.operator!,
          'push_token',
          { token: tokenId },
          room.clock.now,
        );
      }
      expect(state.status, `seed ${seed}`).toBe('won');
      expect(state.game_over?.effective_time_sec, `seed ${seed}`).toBe(
        (state.game_over?.finished_elapsed_sec ?? 0) + 20,
      );
    }
  });
});
