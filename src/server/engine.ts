import { makeRng } from './prng';
import type {
  BreakerRuleView,
  FirewallOverrideView,
  PlayerCount,
  Role,
  RolePanel,
  ShardRuleView,
  TokenView,
  WireView,
} from '../shared/types';

export const PUZZLE_IDS = ['breaker', 'firewall', 'db_rollback'] as const;

export const WIRE_DEFS: readonly WireView[] = [
  { color: 'red', pattern: 'solid', label: 'RED · SOLID' },
  { color: 'blue', pattern: 'striped', label: 'BLUE · STRIPED' },
  { color: 'green', pattern: 'dashed', label: 'GREEN · DASHED' },
  { color: 'amber', pattern: 'dotted', label: 'AMBER · DOTTED' },
];

export const LED_LABELS = ['LED-1', 'LED-2', 'LED-3'] as const;

export const ERROR_DEFS = [
  { code: 'ERR-0x3F', fault: 'Auth Loop', service: 'Auth Gateway' },
  { code: 'ERR-0x7A', fault: 'DNS Stale', service: 'Core DNS' },
  { code: 'ERR-0x9C', fault: 'Cert Expired', service: 'TLS Ingress' },
] as const;

export const PORT_DEFS = [
  { port: 22, label: 'SSH' },
  { port: 80, label: 'HTTP' },
  { port: 443, label: 'HTTPS' },
  { port: 5432, label: 'PostgreSQL' },
] as const;

export const INCIDENT_DEFS = [
  { profile: 'DDOS_SPIKE', label: 'DDoS Spike' },
  { profile: 'REPL_LAG', label: 'Replication Lag' },
  { profile: 'CRED_LEAK', label: 'Credential Leak' },
] as const;

export const PANEL_MODES = ['LEGACY', 'STRICT'] as const;
export const REPLICATION_STATUSES = ['GREEN', 'AMBER'] as const;

export const TOKEN_DEFS: readonly TokenView[] = [
  { id: 'FLUSH', label: 'Flush Cache' },
  { id: 'DRAIN', label: 'Drain Queue' },
  { id: 'REKEY', label: 'Rotate Keys' },
  { id: 'SNAPSHOT', label: 'Take Snapshot' },
];

export const CLUSTER_TIERS = ['PROD-EU', 'PROD-AP', 'STAGING'] as const;
export const SHARD_PREFIXES = ['ALPHA', 'BETA', 'GAMMA'] as const;
export type ShardTransform = 'keep' | 'reverse' | 'rotate_left';

export const TRANSFORM_TEXT: Record<ShardTransform, string> = {
  keep: 'Keep order (1 -> 2 -> 3)',
  reverse: 'Reverse order (3 -> 2 -> 1)',
  rotate_left: 'Shift left (2 -> 3 -> 1)',
};

export const WAL_OVERRIDE_TEXT =
  'If WAL Checksum is CORRUPT, swap Token 1 and Token 3. Otherwise keep as-is.';

export const ROLE_SETS: Record<PlayerCount, readonly Role[]> = {
  3: ['operator', 'diagnostics', 'manual'],
  4: ['operator', 'diagnostics', 'manual_a', 'manual_b'],
  5: ['operator', 'operator_console', 'diagnostics', 'manual_a', 'manual_b'],
};

export interface BreakerPuzzle {
  puzzle_id: 'breaker';
  error_code: string;
  error_fault: string;
  error_service: string;
  status_label: string;
  wires: WireView[];
  led_labels: string[];
  blinking_led: string;
  rules: BreakerRuleView[];
  target_wire: WireView['color'];
}

export interface FirewallPuzzle {
  puzzle_id: 'firewall';
  incident_profile: string;
  profile_label: string;
  panel_mode: (typeof PANEL_MODES)[number];
  replication_status: (typeof REPLICATION_STATUSES)[number];
  base_rules: Record<string, Record<string, boolean>>;
  overrides: FirewallOverrideView[];
  target_ports: Record<string, boolean>;
  initial_ports: Record<string, boolean>;
}

export interface RollbackPuzzle {
  puzzle_id: 'db_rollback';
  tokens: TokenView[];
  token_labels: Record<string, string>;
  cluster_tier: string;
  shard_prefix: string;
  wal_corrupt: boolean;
  wal_label: 'CORRUPT' | 'OK';
  tier_sequences: Record<string, string[]>;
  shard_rules: ShardRuleView[];
  wal_override: string;
  target_sequence: string[];
}

export interface PuzzleSet {
  seed: string;
  breaker: BreakerPuzzle;
  firewall: FirewallPuzzle;
  rollback: RollbackPuzzle;
}

/** Shared seed normalization used by rooms, URLs and tests. */
export function normalizeSeed(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidSeed(raw: string): boolean {
  const clean = normalizeSeed(raw);
  return /^[A-Z0-9_-]{2,24}$/.test(clean);
}

function cloneWires(wires: readonly WireView[]): WireView[] {
  return wires.map((wire) => ({ ...wire }));
}

function buildBreaker(seed: string): BreakerPuzzle {
  const rng = makePuzzleRng(seed, 'breaker');
  const wires = rng.shuffle(WIRE_DEFS.map((wire) => ({ ...wire })));
  const blinkingLed = rng.pick(LED_LABELS);
  const error = rng.pick(ERROR_DEFS);

  // Deterministic 9-row lookup table: every (error code, blinking LED) pair has one wire.
  const rules: BreakerRuleView[] = [];
  for (const errorDef of ERROR_DEFS) {
    for (const led of LED_LABELS) {
      const cutWire = rng.pick(WIRE_DEFS);
      rules.push({
        error_code: errorDef.code,
        blinking_led: led,
        cut_wire: cutWire.color,
        cut_label: cutWire.label,
      });
    }
  }

  const target = rules.find(
    (rule) => rule.error_code === error.code && rule.blinking_led === blinkingLed,
  );
  if (!target) throw new Error('Breaker rule table is incomplete');

  return {
    puzzle_id: 'breaker',
    error_code: error.code,
    error_fault: error.fault,
    error_service: error.service,
    status_label: 'SERVICE OFFLINE',
    wires,
    led_labels: [...LED_LABELS],
    blinking_led: blinkingLed,
    rules,
    target_wire: target.cut_wire,
  };
}

function portsFromMask(mask: number): Record<string, boolean> {
  const ports: Record<string, boolean> = {};
  PORT_DEFS.forEach((def, index) => {
    ports[String(def.port)] = ((mask >> index) & 1) === 1;
  });
  return ports;
}

function portsEqual(a: Record<string, boolean>, b: Record<string, boolean>): boolean {
  return PORT_DEFS.every((def) => Boolean(a[String(def.port)]) === Boolean(b[String(def.port)]));
}

function toggleDistance(a: Record<string, boolean>, b: Record<string, boolean>): number {
  return PORT_DEFS.filter((def) => Boolean(a[String(def.port)]) !== Boolean(b[String(def.port)]))
    .length;
}

function buildFirewall(seed: string): FirewallPuzzle {
  const rng = makePuzzleRng(seed, 'firewall');
  const incident = rng.pick(INCIDENT_DEFS);
  const panelMode = rng.pick(PANEL_MODES);
  const replicationStatus = rng.pick(REPLICATION_STATUSES);

  // Base rows use masks 1..14, so no baseline is all-open or all-closed.
  const baseRules: Record<string, Record<string, boolean>> = {};
  for (const profile of INCIDENT_DEFS) {
    baseRules[profile.profile] = portsFromMask(1 + rng.int(14));
  }

  const targetPorts: Record<string, boolean> = { ...baseRules[incident.profile] };
  // Disjoint overrides, always applied AFTER the base row.
  if (replicationStatus === 'AMBER') targetPorts['5432'] = true;
  if (panelMode === 'STRICT') targetPorts['80'] = false;

  const candidates: Record<string, boolean>[] = [];
  for (let mask = 0; mask < 16; mask += 1) {
    const candidate = portsFromMask(mask);
    if (toggleDistance(candidate, targetPorts) >= 2) candidates.push(candidate);
  }
  if (candidates.length === 0) throw new Error('No valid firewall start state');
  const initialPorts = rng.pick(candidates);

  const overrides: FirewallOverrideView[] = [
    {
      id: 'replication_amber',
      condition: 'IF Replication Status = AMBER',
      effect: 'KEEP port 5432 (PostgreSQL) OPEN',
      when_key: 'replication_status',
      when_value: 'AMBER',
      port: 5432,
      port_label: 'PostgreSQL',
      set_open: true,
    },
    {
      id: 'panel_strict',
      condition: 'IF Panel Mode = STRICT',
      effect: 'KEEP port 80 (HTTP) CLOSED',
      when_key: 'panel_mode',
      when_value: 'STRICT',
      port: 80,
      port_label: 'HTTP',
      set_open: false,
    },
  ];

  return {
    puzzle_id: 'firewall',
    incident_profile: incident.profile,
    profile_label: incident.label,
    panel_mode: panelMode,
    replication_status: replicationStatus,
    base_rules: baseRules,
    overrides,
    target_ports: targetPorts,
    initial_ports: initialPorts,
  };
}

function applyTransform(sequence: readonly string[], transform: ShardTransform): string[] {
  if (transform === 'keep') return [...sequence];
  if (transform === 'reverse') return [...sequence].reverse();
  return [sequence[1], sequence[2], sequence[0]] as string[];
}

export function applyShardTransform(sequence: readonly string[], transform: ShardTransform): string[] {
  if (sequence.length !== 3) throw new Error('Rollback sequence must have 3 tokens');
  return applyTransform(sequence, transform);
}

function buildRollback(seed: string): RollbackPuzzle {
  const rng = makePuzzleRng(seed, 'db_rollback');
  const tokens = rng.shuffle(TOKEN_DEFS.map((token) => ({ ...token })));
  const tokenIds = TOKEN_DEFS.map((token) => token.id);
  const clusterTier = rng.pick(CLUSTER_TIERS);
  const shardPrefix = rng.pick(SHARD_PREFIXES);
  const walCorrupt = rng.bool();

  // Step 1: every tier gets a distinct 3-token permutation (no repeated tokens).
  const tierSequences: Record<string, string[]> = {};
  for (const tier of CLUSTER_TIERS) {
    tierSequences[tier] = rng.shuffle(tokenIds).slice(0, 3);
  }

  // Step 2: shuffle the 3 transforms and assign them to ALPHA, BETA, GAMMA.
  const transforms = rng.shuffle<ShardTransform>(['keep', 'reverse', 'rotate_left']);
  const shardRules: ShardRuleView[] = SHARD_PREFIXES.map((shard, index) => {
    const transform = transforms[index] as ShardTransform;
    return { shard, transform, text: TRANSFORM_TEXT[transform] };
  });

  const tierSequence = tierSequences[clusterTier];
  const shardRule = shardRules.find((rule) => rule.shard === shardPrefix);
  if (!tierSequence || !shardRule) throw new Error('Rollback lookup failed');

  const transformed = applyTransform(tierSequence, shardRule.transform);
  // Step 3: WAL override, applied AFTER Step 2.
  const targetSequence = [...transformed];
  if (walCorrupt) {
    [targetSequence[0], targetSequence[2]] = [targetSequence[2] as string, targetSequence[0] as string];
  }

  const tokenLabels: Record<string, string> = {};
  for (const token of TOKEN_DEFS) tokenLabels[token.id] = token.label;

  return {
    puzzle_id: 'db_rollback',
    tokens,
    token_labels: tokenLabels,
    cluster_tier: clusterTier,
    shard_prefix: shardPrefix,
    wal_corrupt: walCorrupt,
    wal_label: walCorrupt ? 'CORRUPT' : 'OK',
    tier_sequences: tierSequences,
    shard_rules: shardRules,
    wal_override: WAL_OVERRIDE_TEXT,
    target_sequence: targetSequence,
  };
}

/** Generate all three puzzles for a normalized seed. Pure and deterministic. */
export function generatePuzzles(seedInput: string): PuzzleSet {
  const seed = normalizeSeed(seedInput);
  return {
    seed,
    breaker: buildBreaker(seed),
    firewall: buildFirewall(seed),
    rollback: buildRollback(seed),
  };
}

/** Roles that may push a token. The host (Operator) is the only role with controls. */
export function getPushRoles(_playerCount: PlayerCount): Role[] {
  return ['operator'];
}

/** Tokens on the Operator screen; used both for projection and server authorization. */
export function getOperatorTokens(
  rollback: RollbackPuzzle,
  role: Role,
  _playerCount: PlayerCount,
): TokenView[] {
  return role === 'operator' ? rollback.tokens.map((token) => ({ ...token })) : [];
}

export function getApplyRoles(_playerCount: PlayerCount): Role[] {
  return ['operator'];
}

/**
 * Project the current stage to exactly one role. This function builds fresh objects from
 * allow-listed fields only, so truth keys and other roles' data can never leak through.
 */
export function projectRolePanel(
  puzzles: PuzzleSet,
  stage: number,
  role: Role,
  playerCount: PlayerCount,
  mutable: { ports: Record<string, boolean>; entered: string[] },
): RolePanel {
  if (stage === 1) return projectBreaker(puzzles.breaker, role, playerCount);
  if (stage === 2) return projectFirewall(puzzles.firewall, mutable.ports, role, playerCount);
  return projectRollback(puzzles.rollback, mutable.entered, role, playerCount);
}

function projectBreaker(puzzle: BreakerPuzzle, role: Role, playerCount: PlayerCount): RolePanel {
  const wires = cloneWires(puzzle.wires);
  switch (role) {
    case 'operator':
      // In 5-player mode the LED readout belongs to operator_console only.
      if (playerCount === 5) return { wires };
      return {
        wires,
        led_labels: [...puzzle.led_labels],
        blinking_led: puzzle.blinking_led,
      };
    case 'operator_console':
      return {
        led_labels: [...puzzle.led_labels],
        blinking_led: puzzle.blinking_led,
      };
    case 'diagnostics':
      return {
        error_code: puzzle.error_code,
        status_label: puzzle.status_label,
        service: puzzle.error_service,
      };
    case 'manual':
      return { rules: puzzle.rules.map((rule) => ({ ...rule })) };
    case 'manual_a':
      return { rules: puzzle.rules.slice(0, 5).map((rule) => ({ ...rule })) };
    case 'manual_b':
      return { rules: puzzle.rules.slice(5).map((rule) => ({ ...rule })) };
    default:
      return {};
  }
}

function portLabels(): Record<string, string> {
  return Object.fromEntries(PORT_DEFS.map((def) => [String(def.port), def.label]));
}

function profileLabels(): Record<string, string> {
  return Object.fromEntries(INCIDENT_DEFS.map((def) => [def.profile, def.label]));
}

function copyBaseRules(baseRules: Record<string, Record<string, boolean>>): Record<string, Record<string, boolean>> {
  const out: Record<string, Record<string, boolean>> = {};
  for (const profile of INCIDENT_DEFS) {
    const row = baseRules[profile.profile];
    if (!row) continue;
    out[profile.profile] = Object.fromEntries(
      PORT_DEFS.map((def) => [String(def.port), Boolean(row[String(def.port)])]),
    );
  }
  return out;
}

function projectFirewall(
  puzzle: FirewallPuzzle,
  ports: Record<string, boolean>,
  role: Role,
  playerCount: PlayerCount,
): RolePanel {
  const labels = portLabels();
  const overrides = puzzle.overrides.map((item) => ({ ...item }));
  switch (role) {
    case 'operator': {
      const base = {
        ports: copyPorts(ports),
        port_labels: labels,
        can_apply: true,
      };
      // In 5-player mode Console Op holds Panel Mode; the host asks for it aloud.
      if (playerCount !== 5) return { ...base, panel_mode: puzzle.panel_mode };
      return base;
    }
    case 'operator_console':
      return {
        panel_mode: puzzle.panel_mode,
        ports_snapshot: copyPorts(ports),
        port_labels: labels,
        can_apply: false,
      };
    case 'diagnostics':
      return {
        incident_profile: puzzle.incident_profile,
        profile_label: puzzle.profile_label,
        replication_status: puzzle.replication_status,
      };
    case 'manual':
      return {
        base_rules: copyBaseRules(puzzle.base_rules),
        profile_labels: profileLabels(),
        port_labels: labels,
        overrides,
      };
    case 'manual_a':
      return {
        base_rules: copyBaseRules(puzzle.base_rules),
        profile_labels: profileLabels(),
        port_labels: labels,
      };
    case 'manual_b':
      return { overrides };
    default:
      return {};
  }
}

function copyPorts(ports: Record<string, boolean>): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const def of PORT_DEFS) out[String(def.port)] = Boolean(ports[String(def.port)]);
  return out;
}

function projectRollback(
  puzzle: RollbackPuzzle,
  entered: string[],
  role: Role,
  playerCount: PlayerCount,
): RolePanel {
  const labels = { ...puzzle.token_labels };
  switch (role) {
    case 'operator':
      return {
        tokens: getOperatorTokens(puzzle, role, playerCount),
        token_labels: labels,
        entered_sequence: [...entered],
        total_steps: 3,
      };
    case 'operator_console':
      // In 5-player mode Console Op reads the WAL Checksum to the host.
      return {
        wal_corrupt: puzzle.wal_corrupt,
        wal_label: puzzle.wal_label,
        entered_sequence: [...entered],
        total_steps: 3,
      };
    case 'diagnostics':
      if (playerCount === 5) {
        return {
          cluster_tier: puzzle.cluster_tier,
          shard_prefix: puzzle.shard_prefix,
        };
      }
      return {
        cluster_tier: puzzle.cluster_tier,
        shard_prefix: puzzle.shard_prefix,
        wal_corrupt: puzzle.wal_corrupt,
        wal_label: puzzle.wal_label,
      };
    case 'manual':
      return {
        tier_sequences: copyTierSequences(puzzle.tier_sequences),
        shard_rules: puzzle.shard_rules.map((rule) => ({ ...rule })),
        wal_override: puzzle.wal_override,
      };
    case 'manual_a':
      return { tier_sequences: copyTierSequences(puzzle.tier_sequences) };
    case 'manual_b':
      return {
        shard_rules: puzzle.shard_rules.map((rule) => ({ ...rule })),
        wal_override: puzzle.wal_override,
      };
    default:
      return {};
  }
}

function copyTierSequences(source: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const tier of CLUSTER_TIERS) out[tier] = [...(source[tier] ?? [])];
  return out;
}

// Kept separate from the puzzle builders so seed keys stay in one obvious place.
function makePuzzleRng(seed: string, puzzleId: (typeof PUZZLE_IDS)[number]) {
  return makeRng(`${seed}:${puzzleId}`);
}

/** True when two port maps are identical for all four known ports. */
export function firewallPortsEqual(
  a: Record<string, boolean>,
  b: Record<string, boolean>,
): boolean {
  return portsEqual(a, b);
}

/** Number of toggles needed to turn port map a into port map b. */
export function firewallToggleDistance(
  a: Record<string, boolean>,
  b: Record<string, boolean>,
): number {
  return toggleDistance(a, b);
}

/** Copy a port map and enforce canonical key order for consistent projections. */
export function copyCanonicalPorts(ports: Record<string, boolean>): Record<string, boolean> {
  return copyPorts(ports);
}
