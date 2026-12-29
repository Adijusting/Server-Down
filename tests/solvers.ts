import type {
  PlayerCount,
  Role,
  RolePanel,
  RoleState,
  WireView,
} from '../src/shared/types';
import type { ShardTransform } from '../src/server/engine';

export type RoleViews = Record<string, RolePanel>;

export function viewsFromStates(states: Record<string, RoleState>): RoleViews {
  const views: RoleViews = {};
  for (const [role, state] of Object.entries(states)) views[role] = state.panel;
  return views;
}

function fail(message: string): never {
  throw new Error(`Solver: ${message}`);
}

function manualParts(views: RoleViews): RolePanel[] {
  return ['manual', 'manual_a', 'manual_b']
    .map((role) => views[role])
    .filter((panel): panel is RolePanel => Boolean(panel));
}

/**
 * Solve the breaker using ONLY projected role panels. The 'truth' object is never
 * available to this function.
 */
export function solveBreaker(views: RoleViews, count: PlayerCount) {
  const diagnostics = views.diagnostics ?? fail('diagnostics view missing');
  const ledPanel = (count === 5 ? views.operator_console : views.operator) ?? fail('LED view missing');
  const operator = views.operator ?? fail('operator view missing');

  if (typeof ledPanel.blinking_led !== 'string' || !Array.isArray(ledPanel.led_labels)) {
    fail('blinking LED readout missing from LED holder');
  }
  if (count === 5 && (operator.led_labels !== undefined || operator.blinking_led !== undefined)) {
    fail('5-player operator must not see the LED readout');
  }
  if (!Array.isArray(operator.wires) || operator.wires.length !== 4) {
    fail('operator wire list missing');
  }

  const rules: RolePanel[] = [];
  for (const part of manualParts(views)) {
    if (!Array.isArray(part.rules)) fail('manual rules missing');
    rules.push(...part.rules);
  }
  if (rules.length !== 9) fail(`expected 9 manual rules, got ${rules.length}`);

  const matches = rules.filter(
    (rule) => rule.error_code === diagnostics.error_code && rule.blinking_led === ledPanel.blinking_led,
  );
  if (matches.length !== 1) fail(`expected one rule match, got ${matches.length}`);

  const wire = matches[0] as { cut_wire: WireView['color']; cut_label: string };
  const target = (operator.wires as WireView[]).find((item) => item.color === wire.cut_wire);
  if (!target) fail('target wire is not on the operator screen');
  if (target.label !== wire.cut_label) fail('manual label does not match operator wire label');

  return { wire: wire.cut_wire, wireLabel: target.label };
}

export interface FirewallSolution {
  target: Record<string, boolean>;
  initial: Record<string, boolean>;
  toggles: number[];
  applyRole: Role;
}

/** Solve the firewall from projections only, and confirm it starts >= 2 toggles away. */
export function solveFirewall(views: RoleViews, count: PlayerCount): FirewallSolution {
  const diagnostics = views.diagnostics ?? fail('diagnostics view missing');
  const operator = views.operator ?? fail('operator view missing');
  const consoleView = views.operator_console;

  const baseRules: Record<string, Record<string, boolean>> = {};
  const overrides: RolePanel[] = [];
  for (const part of manualParts(views)) {
    if (part.base_rules) Object.assign(baseRules, part.base_rules);
    if (Array.isArray(part.overrides)) overrides.push(...part.overrides);
  }
  if (Object.keys(baseRules).length !== 3) fail('expected 3 firewall base profiles');
  if (overrides.length !== 2) fail(`expected 2 overrides, got ${overrides.length}`);

  for (const [profile, ports] of Object.entries(baseRules)) {
    const openCount = Object.values(ports).filter(Boolean).length;
    if (openCount === 0 || openCount === 4) {
      fail(`baseline ${profile} is all-open or all-closed`);
    }
  }

  const applyRole: Role = 'operator';
  let initial: Record<string, boolean>;
  let modeHolder: RolePanel;

  if (count === 5) {
    if (!consoleView) fail('console operator view missing');
    if (operator.can_apply !== true) fail('5-player host operator must be able to apply');
    if (operator.panel_mode !== undefined) fail('5-player operator must not see panel mode');
    if (consoleView.can_apply !== false) fail('console operator must not be able to apply');
    if (typeof consoleView.panel_mode !== 'string') fail('console operator must see panel mode');
    if (!operator.ports || !consoleView.ports_snapshot) fail('port views missing');
    if (JSON.stringify(operator.ports) !== JSON.stringify(consoleView.ports_snapshot)) {
      fail('operator ports and console snapshot differ');
    }
    initial = { ...operator.ports };
    modeHolder = consoleView;
  } else {
    if (operator.can_apply !== true) fail('operator must be able to apply in 3/4-player mode');
    if (typeof operator.panel_mode !== 'string') fail('operator must see panel mode');
    if (operator.ports_snapshot !== undefined) fail('operator must not receive console snapshot');
    initial = { ...operator.ports };
    modeHolder = operator;
  }

  if (typeof modeHolder.panel_mode !== 'string') fail('panel mode missing');

  // Panel Mode lives with the operator (3/4) or Console Op (5); everything else is
  // on the diagnostics phone. Combine both projected views to apply the overrides.
  const observed: Record<string, unknown> = {
    ...diagnostics,
    panel_mode: modeHolder.panel_mode,
  };
  const row = baseRules[diagnostics.incident_profile];
  if (!row) fail('incident profile has no base rule');
  const target: Record<string, boolean> = { ...row };
  for (const override of overrides) {
    if (observed[override.when_key] === override.when_value) {
      target[String(override.port)] = Boolean(override.set_open);
    }
  }
  if (Object.keys(target).length !== 4) fail('firewall target does not cover 4 ports');

  const portKeys = Object.keys(initial).sort();
  if (portKeys.join(',') !== '22,443,5432,80') fail(`unexpected port keys: ${portKeys}`);
  const labels = operator.port_labels ?? consoleView?.port_labels;
  if (!labels || Object.keys(labels).length !== 4) fail('port labels missing');

  const toggles = [22, 80, 443, 5432].filter(
    (port) => Boolean(initial[String(port)]) !== Boolean(target[String(port)]),
  );
  if (toggles.length < 2) fail(`firewall starts ${toggles.length} toggle(s) from target`);

  // Simulate the operator's toggles and prove the apply view then equals the derived target.
  const current = { ...initial };
  for (const port of toggles) current[String(port)] = !current[String(port)];
  if (JSON.stringify(current) !== JSON.stringify(target)) fail('toggle simulation does not reach target');

  return { target, initial, toggles, applyRole };
}

export interface RollbackSolution {
  sequence: string[];
  actorByToken: Record<string, Role>;
  tokensByActor: Record<string, string[]>;
  wrongToken: string;
  wrongActor: Role;
}

/** Solve the rollback from projections only. Only the host Operator screen holds tokens. */
export function solveRollback(views: RoleViews, count: PlayerCount): RollbackSolution {
  const diagnostics = views.diagnostics ?? fail('diagnostics view missing');

  const tierSequences: Record<string, string[]> = {};
  const shardRules: RolePanel[] = [];
  let hasWalOverride = false;
  for (const part of manualParts(views)) {
    if (part.tier_sequences) Object.assign(tierSequences, part.tier_sequences);
    if (Array.isArray(part.shard_rules)) shardRules.push(...part.shard_rules);
    if (typeof part.wal_override === 'string') hasWalOverride = true;
  }
  if (Object.keys(tierSequences).length !== 3) fail('expected 3 tier sequences');
  if (!hasWalOverride) fail('WAL override missing');
  if (shardRules.length !== 3) fail('expected 3 shard rules');

  const shards = shardRules.map((rule) => rule.shard).sort().join(',');
  if (shards !== 'ALPHA,BETA,GAMMA') fail('shard rules are not one per shard');
  const transforms = shardRules.map((rule) => rule.transform).sort().join(',');
  if (transforms !== 'keep,reverse,rotate_left') fail('shard transforms are not a permutation');

  for (const [tier, sequence] of Object.entries(tierSequences)) {
    if (!Array.isArray(sequence) || sequence.length !== 3 || new Set(sequence).size !== 3) {
      fail(`tier ${tier} sequence is not three distinct tokens`);
    }
  }

  const tier = diagnostics.cluster_tier;
  const base = tierSequences[tier];
  if (!base) fail('cluster tier has no sequence');
  const rule = shardRules.find((item) => item.shard === diagnostics.shard_prefix);
  if (!rule) fail('shard prefix has no rule');

  // In 5-player mode Console Op holds the WAL status; in 3/4-player mode Diagnostics holds it.
  const walHolder: RolePanel | undefined = count === 5 ? views.operator_console : diagnostics;
  if (!walHolder) fail('WAL status holder missing');
  if (count === 5) {
    if (diagnostics.wal_corrupt !== undefined) fail('5-player diagnostics must not see WAL status');
    if (walHolder.tokens !== undefined) fail('5-player console op must not hold tokens');
  }

  let sequence = [...base];
  const transform = rule.transform as ShardTransform;
  if (transform === 'reverse') sequence = [sequence[2], sequence[1], sequence[0]] as string[];
  else if (transform === 'rotate_left') sequence = [sequence[1], sequence[2], sequence[0]] as string[];
  else if (transform !== 'keep') fail('unknown shard transform');
  if (walHolder.wal_corrupt === true) {
    sequence = [sequence[2], sequence[1], sequence[0]] as string[];
  } else if (walHolder.wal_corrupt !== false) {
    fail('WAL status missing');
  }

  // Only the host Operator screen holds tap controls and tokens.
  const operatorPanel = views.operator ?? fail('operator view missing');
  if (!Array.isArray(operatorPanel.tokens)) fail('operator tokens missing');
  if (!Array.isArray(operatorPanel.entered_sequence) || operatorPanel.total_steps !== 3) {
    fail('operator progress view missing');
  }
  const operatorTokens = operatorPanel.tokens.map((token: { id: string }) => token.id);
  if (operatorTokens.length !== 4 || new Set(operatorTokens).size !== 4) {
    fail('operator screen must hold 4 unique tokens');
  }
  if (count === 5) {
    const consoleView = views.operator_console!;
    if (!Array.isArray(consoleView.entered_sequence) || consoleView.total_steps !== 3) {
      fail('5-player console op progress view missing');
    }
  }

  const tokenHolders: Record<string, string[]> = { operator: operatorTokens };
  const actorByToken: Record<string, Role> = {};
  for (const token of sequence) {
    if (!operatorTokens.includes(token)) fail(`token ${token} is not on the operator screen`);
    actorByToken[token] = 'operator';
  }

  const wrongToken = operatorTokens.find((token) => token !== sequence[0]);
  if (!wrongToken) fail('no wrong token available to test reset');

  return {
    sequence,
    actorByToken,
    tokensByActor: tokenHolders,
    wrongToken,
    wrongActor: 'operator',
  };
}
