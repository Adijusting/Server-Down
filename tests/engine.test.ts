import { describe, expect, it } from 'vitest';
import {
  ROLE_SETS,
  generatePuzzles,
  isValidSeed,
  normalizeSeed,
  projectRolePanel,
} from '../src/server/engine';
import { dailySeedFor } from '../src/shared/daily';
import type { PlayerCount, RolePanel } from '../src/shared/types';
import { solveBreaker, solveFirewall, solveRollback, type RoleViews } from './solvers';

describe('seed normalization and determinism', () => {
  it('treats "ops-9" and "  OPS-9  " as the same seed', () => {
    expect(normalizeSeed('  ops-9  ')).toBe('OPS-9');
    expect(normalizeSeed('ops-9')).toBe('OPS-9');
    expect(isValidSeed('  ops-9  ')).toBe(true);
    expect(isValidSeed('x')).toBe(false);
    expect(isValidSeed('bad seed!')).toBe(false);
  });

  it('produces the exact same three puzzles for equivalent seeds', () => {
    const lower = generatePuzzles('ops-9');
    const padded = generatePuzzles('  OPS-9  ');
    const upper = generatePuzzles('OPS-9');
    expect(padded).toEqual(lower);
    expect(upper).toEqual(lower);
    expect(lower.seed).toBe('OPS-9');
    expect(generatePuzzles('ops-9').breaker.puzzle_id).toBe('breaker');
    expect(generatePuzzles('ops-9').firewall.puzzle_id).toBe('firewall');
    expect(generatePuzzles('ops-9').rollback.puzzle_id).toBe('db_rollback');
  });

  it('changes puzzles when the seed changes', () => {
    const a = generatePuzzles('OPS-9');
    const b = generatePuzzles('OPS-10');
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });

  it('gives every team one valid daily seed per UTC day', () => {
    const morning = dailySeedFor(new Date('2026-12-29T00:00:00Z'));
    const evening = dailySeedFor(new Date('2026-12-29T23:59:59Z'));
    const nextDay = dailySeedFor(new Date('2026-12-30T00:00:00Z'));
    expect(morning.seed).toBe('DAILY-20261229');
    expect(morning.label).toBe('Dec 29');
    expect(evening.seed).toBe(morning.seed);
    expect(nextDay.seed).toBe('DAILY-20261230');
    expect(isValidSeed(morning.seed)).toBe(true);
    expect(nextDay.seed).not.toBe(morning.seed);
    expect(generatePuzzles(evening.seed)).toEqual(generatePuzzles(morning.seed));
  });

  it('uses every (error code, blinking LED) pair exactly once in the breaker table', () => {
    for (const seed of ['OPS-9', 'ALPHA', 'NIGHT-SHIFT-42', 'ZZZZ-ZZZZ']) {
      const { rules } = generatePuzzles(seed).breaker;
      expect(rules).toHaveLength(9);
      expect(new Set(rules.map((r) => `${r.error_code}|${r.blinking_led}`)).size).toBe(9);
    }
  });
});

function projectAll(seed: string, count: PlayerCount, stage: number): RoleViews {
  const puzzles = generatePuzzles(seed);
  const views: RoleViews = {};
  const mutable = {
    ports: { ...puzzles.firewall.initial_ports },
    entered: [] as string[],
  };
  for (const role of ROLE_SETS[count]) {
    const panel: RolePanel = projectRolePanel(puzzles, stage, role, count, mutable);
    views[role] = panel;
  }
  return views;
}

describe('1,000-seed pure projection solvability', () => {
  it('solves every seed in 3-, 4- and 5-player modes using only role panels', () => {
    const modes: PlayerCount[] = [3, 4, 5];
    let scenarios = 0;

    for (let i = 0; i < 1000; i += 1) {
      const seed = `PROOF-${String(i).padStart(4, '0')}`;
      for (const count of modes) {
        try {
          // --- Stage 1: Breaker Panel ---
          const breakerViews = projectAll(seed, count, 1);
          const breaker = solveBreaker(breakerViews, count);
          expect(breaker.wire).toBeTruthy();
          expect(breaker.wireLabel).toMatch(/·/);

          const manualRoles = ROLE_SETS[count].filter((role) => role.startsWith('manual'));
          const rules = manualRoles.flatMap((role) => breakerViews[role]?.rules ?? []);
          expect(rules).toHaveLength(9);
          if (count >= 4) {
            expect(breakerViews.manual_a?.rules).toHaveLength(5);
            expect(breakerViews.manual_b?.rules).toHaveLength(4);
          }
          if (count === 5) {
            expect(breakerViews.operator?.led_labels).toBeUndefined();
            expect(breakerViews.operator?.blinking_led).toBeUndefined();
            expect(breakerViews.operator_console).toHaveProperty('blinking_led');
          }

          // --- Stage 2: Port Firewall ---
          const firewallViews = projectAll(seed, count, 2);
          const firewall = solveFirewall(firewallViews, count);
          expect(firewall.toggles.length).toBeGreaterThanOrEqual(2);

          if (count >= 4) {
            expect(firewallViews.manual_a?.base_rules).toBeTruthy();
            expect(firewallViews.manual_a?.overrides).toBeUndefined();
            expect(firewallViews.manual_b?.overrides).toHaveLength(2);
            expect(firewallViews.manual_b?.base_rules).toBeUndefined();
          }
          if (count === 5) {
            expect(firewallViews.operator?.panel_mode).toBeUndefined();
            expect(firewallViews.operator?.ports_snapshot).toBeUndefined();
            expect(firewallViews.operator?.can_apply).toBe(true);
            expect(firewallViews.operator_console?.can_apply).toBe(false);
            expect(firewallViews.operator_console?.panel_mode).toMatch(/^(STRICT|LEGACY)$/);
          }

          // --- Stage 3: Database Rollback ---
          const rollbackViews = projectAll(seed, count, 3);
          const rollback = solveRollback(rollbackViews, count);
          expect(rollback.sequence).toHaveLength(3);
          expect(new Set(rollback.sequence).size).toBe(3);

          // A wrong push resets the sequence before the derived sequence is entered again.
          let entered: string[] = [];
          entered.push(rollback.sequence[0] as string);
          entered = []; // wrong-token reset
          for (const token of rollback.sequence) {
            expect(entered).not.toContain(token);
            entered.push(token);
          }
          expect(entered).toEqual(rollback.sequence);

          if (count >= 4) {
            expect(rollbackViews.manual_a?.tier_sequences).toBeTruthy();
            expect(rollbackViews.manual_a?.shard_rules).toBeUndefined();
            expect(rollbackViews.manual_a?.wal_override).toBeUndefined();
            expect(rollbackViews.manual_b?.shard_rules).toHaveLength(3);
            expect(rollbackViews.manual_b?.wal_override).toContain('swap Token 1 and Token 3');
            expect(rollbackViews.manual_b?.tier_sequences).toBeUndefined();
          }
          if (count === 5) {
            expect(rollbackViews.operator?.tokens).toHaveLength(4);
            expect(rollbackViews.operator_console?.tokens).toBeUndefined();
            expect(rollbackViews.operator).toHaveProperty('entered_sequence');
            expect(rollbackViews.operator_console).toHaveProperty('entered_sequence');
            expect(rollbackViews.operator_console).toHaveProperty('wal_corrupt');
            expect(rollbackViews.diagnostics?.wal_corrupt).toBeUndefined();
          }

          scenarios += 1;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Seed ${seed}, mode ${count}: ${message}`);
        }
      }
    }

    expect(scenarios).toBe(3000);
  });
});
