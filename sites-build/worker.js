var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/shared/types.ts
var TOTAL_STAGES = 3;
var MAX_MISTAKES = 3;
var PENALTY_SEC = 20;
var MATCH_TIME_LIMIT_SEC = 300;
var MIN_PLAYERS = 3;
var MAX_PLAYERS = 5;
var PRESENCE_WINDOW_MS = 5e3;
var CHAT_MAX_LEN = 200;
var CHAT_HISTORY_LIMIT = 100;

// src/server/prng.ts
function cyrb128(input) {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < input.length; i += 1) {
    const k = input.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ h1 >>> 18, 597399067);
  h2 = Math.imul(h4 ^ h2 >>> 22, 2869860233);
  h3 = Math.imul(h1 ^ h3 >>> 17, 951274213);
  h4 = Math.imul(h2 ^ h4 >>> 19, 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}
__name(cyrb128, "cyrb128");
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
__name(mulberry32, "mulberry32");
function makeRng(seed) {
  const hash = cyrb128(seed);
  const mixed = (hash[0] ^ hash[1] ^ hash[2] ^ hash[3]) >>> 0;
  const next = mulberry32(mixed);
  const int = /* @__PURE__ */ __name((maxExclusive) => {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
      throw new Error("maxExclusive must be a positive integer");
    }
    return Math.floor(next() * maxExclusive);
  }, "int");
  return {
    next,
    int,
    bool: /* @__PURE__ */ __name(() => next() < 0.5, "bool"),
    pick: /* @__PURE__ */ __name((items) => {
      if (items.length === 0) throw new Error("Cannot pick from an empty list");
      return items[int(items.length)];
    }, "pick"),
    shuffle: /* @__PURE__ */ __name((items) => {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = int(i + 1);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    }, "shuffle")
  };
}
__name(makeRng, "makeRng");

// src/server/engine.ts
var WIRE_DEFS = [
  { color: "red", pattern: "solid", label: "RED \xB7 SOLID" },
  { color: "blue", pattern: "striped", label: "BLUE \xB7 STRIPED" },
  { color: "green", pattern: "dashed", label: "GREEN \xB7 DASHED" },
  { color: "amber", pattern: "dotted", label: "AMBER \xB7 DOTTED" }
];
var LED_LABELS = ["LED-1", "LED-2", "LED-3"];
var ERROR_DEFS = [
  { code: "ERR-0x3F", fault: "Auth Loop", service: "Auth Gateway" },
  { code: "ERR-0x7A", fault: "DNS Stale", service: "Core DNS" },
  { code: "ERR-0x9C", fault: "Cert Expired", service: "TLS Ingress" }
];
var PORT_DEFS = [
  { port: 22, label: "SSH" },
  { port: 80, label: "HTTP" },
  { port: 443, label: "HTTPS" },
  { port: 5432, label: "PostgreSQL" }
];
var INCIDENT_DEFS = [
  { profile: "DDOS_SPIKE", label: "DDoS Spike" },
  { profile: "REPL_LAG", label: "Replication Lag" },
  { profile: "CRED_LEAK", label: "Credential Leak" }
];
var PANEL_MODES = ["LEGACY", "STRICT"];
var REPLICATION_STATUSES = ["GREEN", "AMBER"];
var TOKEN_DEFS = [
  { id: "FLUSH", label: "Flush Cache" },
  { id: "DRAIN", label: "Drain Queue" },
  { id: "REKEY", label: "Rotate Keys" },
  { id: "SNAPSHOT", label: "Take Snapshot" }
];
var CLUSTER_TIERS = ["PROD-EU", "PROD-AP", "STAGING"];
var SHARD_PREFIXES = ["ALPHA", "BETA", "GAMMA"];
var TRANSFORM_TEXT = {
  keep: "Keep order (1 -> 2 -> 3)",
  reverse: "Reverse order (3 -> 2 -> 1)",
  rotate_left: "Shift left (2 -> 3 -> 1)"
};
var WAL_OVERRIDE_TEXT = "If WAL Checksum is CORRUPT, swap Token 1 and Token 3. Otherwise keep as-is.";
var ROLE_SETS = {
  3: ["operator", "diagnostics", "manual"],
  4: ["operator", "diagnostics", "manual_a", "manual_b"],
  5: ["operator", "operator_console", "diagnostics", "manual_a", "manual_b"]
};
function normalizeSeed(raw) {
  return raw.trim().toUpperCase();
}
__name(normalizeSeed, "normalizeSeed");
function cloneWires(wires) {
  return wires.map((wire) => ({ ...wire }));
}
__name(cloneWires, "cloneWires");
function buildBreaker(seed) {
  const rng = makePuzzleRng(seed, "breaker");
  const wires = rng.shuffle(WIRE_DEFS.map((wire) => ({ ...wire })));
  const blinkingLed = rng.pick(LED_LABELS);
  const error = rng.pick(ERROR_DEFS);
  const rules = [];
  for (const errorDef of ERROR_DEFS) {
    for (const led of LED_LABELS) {
      const cutWire = rng.pick(WIRE_DEFS);
      rules.push({
        error_code: errorDef.code,
        blinking_led: led,
        cut_wire: cutWire.color,
        cut_label: cutWire.label
      });
    }
  }
  const target = rules.find(
    (rule) => rule.error_code === error.code && rule.blinking_led === blinkingLed
  );
  if (!target) throw new Error("Breaker rule table is incomplete");
  return {
    puzzle_id: "breaker",
    error_code: error.code,
    error_fault: error.fault,
    error_service: error.service,
    status_label: "SERVICE OFFLINE",
    wires,
    led_labels: [...LED_LABELS],
    blinking_led: blinkingLed,
    rules,
    target_wire: target.cut_wire
  };
}
__name(buildBreaker, "buildBreaker");
function portsFromMask(mask) {
  const ports = {};
  PORT_DEFS.forEach((def, index) => {
    ports[String(def.port)] = (mask >> index & 1) === 1;
  });
  return ports;
}
__name(portsFromMask, "portsFromMask");
function portsEqual(a, b) {
  return PORT_DEFS.every((def) => Boolean(a[String(def.port)]) === Boolean(b[String(def.port)]));
}
__name(portsEqual, "portsEqual");
function toggleDistance(a, b) {
  return PORT_DEFS.filter((def) => Boolean(a[String(def.port)]) !== Boolean(b[String(def.port)])).length;
}
__name(toggleDistance, "toggleDistance");
function buildFirewall(seed) {
  const rng = makePuzzleRng(seed, "firewall");
  const incident = rng.pick(INCIDENT_DEFS);
  const panelMode = rng.pick(PANEL_MODES);
  const replicationStatus = rng.pick(REPLICATION_STATUSES);
  const baseRules = {};
  for (const profile of INCIDENT_DEFS) {
    baseRules[profile.profile] = portsFromMask(1 + rng.int(14));
  }
  const targetPorts = { ...baseRules[incident.profile] };
  if (replicationStatus === "AMBER") targetPorts["5432"] = true;
  if (panelMode === "STRICT") targetPorts["80"] = false;
  const candidates = [];
  for (let mask = 0; mask < 16; mask += 1) {
    const candidate = portsFromMask(mask);
    if (toggleDistance(candidate, targetPorts) >= 2) candidates.push(candidate);
  }
  if (candidates.length === 0) throw new Error("No valid firewall start state");
  const initialPorts = rng.pick(candidates);
  const overrides = [
    {
      id: "replication_amber",
      condition: "IF Replication Status = AMBER",
      effect: "KEEP port 5432 (PostgreSQL) OPEN",
      when_key: "replication_status",
      when_value: "AMBER",
      port: 5432,
      port_label: "PostgreSQL",
      set_open: true
    },
    {
      id: "panel_strict",
      condition: "IF Panel Mode = STRICT",
      effect: "KEEP port 80 (HTTP) CLOSED",
      when_key: "panel_mode",
      when_value: "STRICT",
      port: 80,
      port_label: "HTTP",
      set_open: false
    }
  ];
  return {
    puzzle_id: "firewall",
    incident_profile: incident.profile,
    profile_label: incident.label,
    panel_mode: panelMode,
    replication_status: replicationStatus,
    base_rules: baseRules,
    overrides,
    target_ports: targetPorts,
    initial_ports: initialPorts
  };
}
__name(buildFirewall, "buildFirewall");
function applyTransform(sequence, transform) {
  if (transform === "keep") return [...sequence];
  if (transform === "reverse") return [...sequence].reverse();
  return [sequence[1], sequence[2], sequence[0]];
}
__name(applyTransform, "applyTransform");
function buildRollback(seed) {
  const rng = makePuzzleRng(seed, "db_rollback");
  const tokens = rng.shuffle(TOKEN_DEFS.map((token) => ({ ...token })));
  const tokenIds = TOKEN_DEFS.map((token) => token.id);
  const clusterTier = rng.pick(CLUSTER_TIERS);
  const shardPrefix = rng.pick(SHARD_PREFIXES);
  const walCorrupt = rng.bool();
  const tierSequences = {};
  for (const tier of CLUSTER_TIERS) {
    tierSequences[tier] = rng.shuffle(tokenIds).slice(0, 3);
  }
  const transforms = rng.shuffle(["keep", "reverse", "rotate_left"]);
  const shardRules = SHARD_PREFIXES.map((shard, index) => {
    const transform = transforms[index];
    return { shard, transform, text: TRANSFORM_TEXT[transform] };
  });
  const tierSequence = tierSequences[clusterTier];
  const shardRule = shardRules.find((rule) => rule.shard === shardPrefix);
  if (!tierSequence || !shardRule) throw new Error("Rollback lookup failed");
  const transformed = applyTransform(tierSequence, shardRule.transform);
  const targetSequence = [...transformed];
  if (walCorrupt) {
    [targetSequence[0], targetSequence[2]] = [targetSequence[2], targetSequence[0]];
  }
  const tokenLabels = {};
  for (const token of TOKEN_DEFS) tokenLabels[token.id] = token.label;
  return {
    puzzle_id: "db_rollback",
    tokens,
    token_labels: tokenLabels,
    cluster_tier: clusterTier,
    shard_prefix: shardPrefix,
    wal_corrupt: walCorrupt,
    wal_label: walCorrupt ? "CORRUPT" : "OK",
    tier_sequences: tierSequences,
    shard_rules: shardRules,
    wal_override: WAL_OVERRIDE_TEXT,
    target_sequence: targetSequence
  };
}
__name(buildRollback, "buildRollback");
function generatePuzzles(seedInput) {
  const seed = normalizeSeed(seedInput);
  return {
    seed,
    breaker: buildBreaker(seed),
    firewall: buildFirewall(seed),
    rollback: buildRollback(seed)
  };
}
__name(generatePuzzles, "generatePuzzles");
function getPushRoles(_playerCount) {
  return ["operator"];
}
__name(getPushRoles, "getPushRoles");
function getOperatorTokens(rollback, role, _playerCount) {
  return role === "operator" ? rollback.tokens.map((token) => ({ ...token })) : [];
}
__name(getOperatorTokens, "getOperatorTokens");
function getApplyRoles(_playerCount) {
  return ["operator"];
}
__name(getApplyRoles, "getApplyRoles");
function projectRolePanel(puzzles, stage, role, playerCount, mutable) {
  if (stage === 1) return projectBreaker(puzzles.breaker, role, playerCount);
  if (stage === 2) return projectFirewall(puzzles.firewall, mutable.ports, role, playerCount);
  return projectRollback(puzzles.rollback, mutable.entered, role, playerCount);
}
__name(projectRolePanel, "projectRolePanel");
function projectBreaker(puzzle, role, playerCount) {
  const wires = cloneWires(puzzle.wires);
  switch (role) {
    case "operator":
      if (playerCount === 5) return { wires };
      return {
        wires,
        led_labels: [...puzzle.led_labels],
        blinking_led: puzzle.blinking_led
      };
    case "operator_console":
      return {
        led_labels: [...puzzle.led_labels],
        blinking_led: puzzle.blinking_led
      };
    case "diagnostics":
      return {
        error_code: puzzle.error_code,
        status_label: puzzle.status_label,
        service: puzzle.error_service
      };
    case "manual":
      return { rules: puzzle.rules.map((rule) => ({ ...rule })) };
    case "manual_a":
      return { rules: puzzle.rules.slice(0, 5).map((rule) => ({ ...rule })) };
    case "manual_b":
      return { rules: puzzle.rules.slice(5).map((rule) => ({ ...rule })) };
    default:
      return {};
  }
}
__name(projectBreaker, "projectBreaker");
function portLabels() {
  return Object.fromEntries(PORT_DEFS.map((def) => [String(def.port), def.label]));
}
__name(portLabels, "portLabels");
function profileLabels() {
  return Object.fromEntries(INCIDENT_DEFS.map((def) => [def.profile, def.label]));
}
__name(profileLabels, "profileLabels");
function copyBaseRules(baseRules) {
  const out = {};
  for (const profile of INCIDENT_DEFS) {
    const row = baseRules[profile.profile];
    if (!row) continue;
    out[profile.profile] = Object.fromEntries(
      PORT_DEFS.map((def) => [String(def.port), Boolean(row[String(def.port)])])
    );
  }
  return out;
}
__name(copyBaseRules, "copyBaseRules");
function projectFirewall(puzzle, ports, role, playerCount) {
  const labels = portLabels();
  const overrides = puzzle.overrides.map((item) => ({ ...item }));
  switch (role) {
    case "operator": {
      const base = {
        ports: copyPorts(ports),
        port_labels: labels,
        can_apply: true
      };
      if (playerCount !== 5) return { ...base, panel_mode: puzzle.panel_mode };
      return base;
    }
    case "operator_console":
      return {
        panel_mode: puzzle.panel_mode,
        ports_snapshot: copyPorts(ports),
        port_labels: labels,
        can_apply: false
      };
    case "diagnostics":
      return {
        incident_profile: puzzle.incident_profile,
        profile_label: puzzle.profile_label,
        replication_status: puzzle.replication_status
      };
    case "manual":
      return {
        base_rules: copyBaseRules(puzzle.base_rules),
        profile_labels: profileLabels(),
        port_labels: labels,
        overrides
      };
    case "manual_a":
      return {
        base_rules: copyBaseRules(puzzle.base_rules),
        profile_labels: profileLabels(),
        port_labels: labels
      };
    case "manual_b":
      return { overrides };
    default:
      return {};
  }
}
__name(projectFirewall, "projectFirewall");
function copyPorts(ports) {
  const out = {};
  for (const def of PORT_DEFS) out[String(def.port)] = Boolean(ports[String(def.port)]);
  return out;
}
__name(copyPorts, "copyPorts");
function projectRollback(puzzle, entered, role, playerCount) {
  const labels = { ...puzzle.token_labels };
  switch (role) {
    case "operator":
      return {
        tokens: getOperatorTokens(puzzle, role, playerCount),
        token_labels: labels,
        entered_sequence: [...entered],
        total_steps: 3
      };
    case "operator_console":
      return {
        wal_corrupt: puzzle.wal_corrupt,
        wal_label: puzzle.wal_label,
        entered_sequence: [...entered],
        total_steps: 3
      };
    case "diagnostics":
      if (playerCount === 5) {
        return {
          cluster_tier: puzzle.cluster_tier,
          shard_prefix: puzzle.shard_prefix
        };
      }
      return {
        cluster_tier: puzzle.cluster_tier,
        shard_prefix: puzzle.shard_prefix,
        wal_corrupt: puzzle.wal_corrupt,
        wal_label: puzzle.wal_label
      };
    case "manual":
      return {
        tier_sequences: copyTierSequences(puzzle.tier_sequences),
        shard_rules: puzzle.shard_rules.map((rule) => ({ ...rule })),
        wal_override: puzzle.wal_override
      };
    case "manual_a":
      return { tier_sequences: copyTierSequences(puzzle.tier_sequences) };
    case "manual_b":
      return {
        shard_rules: puzzle.shard_rules.map((rule) => ({ ...rule })),
        wal_override: puzzle.wal_override
      };
    default:
      return {};
  }
}
__name(projectRollback, "projectRollback");
function copyTierSequences(source) {
  const out = {};
  for (const tier of CLUSTER_TIERS) out[tier] = [...source[tier] ?? []];
  return out;
}
__name(copyTierSequences, "copyTierSequences");
function makePuzzleRng(seed, puzzleId) {
  return makeRng(`${seed}:${puzzleId}`);
}
__name(makePuzzleRng, "makePuzzleRng");
function firewallPortsEqual(a, b) {
  return portsEqual(a, b);
}
__name(firewallPortsEqual, "firewallPortsEqual");
function copyCanonicalPorts(ports) {
  return copyPorts(ports);
}
__name(copyCanonicalPorts, "copyCanonicalPorts");

// src/server/service.ts
var ROOM_CODE_RE = /^[A-Z0-9-]{2,12}$/;
var SEED_RE = /^[A-Z0-9_-]{2,24}$/;
var QUICK_SEED_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
var ROOM_CODE_PREFIXES = ["OPS", "NET", "DNS", "DB", "TLS", "API", "LOG", "CPU"];
var TOUCH_INTERVAL_MS = 800;
var DUPLICATE_ACTION_WINDOW_MS = 400;
var WIRE_COLORS = ["red", "blue", "green", "amber"];
var GameError = class extends Error {
  static {
    __name(this, "GameError");
  }
  code;
  httpStatus;
  /** Protocol and authorization errors never penalize the team. */
  penalty;
  constructor(code, message, httpStatus = 400, penalty = false) {
    super(message);
    this.name = "GameError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.penalty = penalty;
  }
};
function isPlainObject(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
__name(isPlainObject, "isPlainObject");
function assertExactKeys(value, allowed, code, label) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new GameError(code, `Unexpected field in ${label}: ${key}`, 400, false);
    }
  }
}
__name(assertExactKeys, "assertExactKeys");
function normalizeRoomCode(raw) {
  if (typeof raw !== "string") {
    throw new GameError("INVALID_ROOM_CODE", "Room code must be 2\u201312 letters, numbers or hyphens.", 400);
  }
  const clean = raw.trim().toUpperCase();
  if (!ROOM_CODE_RE.test(clean)) {
    throw new GameError("INVALID_ROOM_CODE", "Room code must be 2\u201312 letters, numbers or hyphens.", 400);
  }
  return clean;
}
__name(normalizeRoomCode, "normalizeRoomCode");
function normalizeDisplayName(raw) {
  if (typeof raw !== "string") {
    throw new GameError("INVALID_DISPLAY_NAME", "Display name must be 1\u201320 characters.", 400);
  }
  const clean = raw.trim();
  const length = [...clean].length;
  if (length < 1 || length > 20 || /[\u0000-\u001f\u007f]/.test(clean)) {
    throw new GameError("INVALID_DISPLAY_NAME", "Display name must be 1\u201320 characters.", 400);
  }
  return clean;
}
__name(normalizeDisplayName, "normalizeDisplayName");
function normalizeChatText(raw) {
  if (typeof raw !== "string") {
    throw new GameError("INVALID_MESSAGE", "Message must be 1\u2013200 characters.", 400);
  }
  const clean = raw.replace(/\r\n?/g, "\n").trim();
  const length = [...clean].length;
  if (length < 1 || length > CHAT_MAX_LEN || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(clean)) {
    throw new GameError("INVALID_MESSAGE", "Message must be 1\u2013200 characters.", 400);
  }
  return clean;
}
__name(normalizeChatText, "normalizeChatText");
function normalizeOptionalSeed(raw) {
  if (raw === void 0) return null;
  if (typeof raw !== "string") {
    throw new GameError("INVALID_SEED", "Tournament seed must be 2\u201324 characters.", 400);
  }
  const clean = normalizeSeed(raw);
  if (clean.length === 0) return null;
  if (!SEED_RE.test(clean)) {
    throw new GameError(
      "INVALID_SEED",
      "Tournament seed must be 2\u201324 characters using A\u2013Z, 0\u20139, hyphen or underscore.",
      400
    );
  }
  return clean;
}
__name(normalizeOptionalSeed, "normalizeOptionalSeed");
function parseToken(raw) {
  if (typeof raw !== "string" || raw.length < 16 || raw.length > 128) {
    throw new GameError("SESSION_INVALID", "Session expired. Join the room again.", 401);
  }
  return raw;
}
__name(parseToken, "parseToken");
function timingSafeEqualStr(a, b) {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  const max = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < max; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}
__name(timingSafeEqualStr, "timingSafeEqualStr");
function authenticate(players, token) {
  let match = null;
  for (const player of players) {
    if (timingSafeEqualStr(player.token, token)) match = player;
  }
  if (!match) {
    throw new GameError("SESSION_INVALID", "Session expired. Join the room again.", 401);
  }
  return match;
}
__name(authenticate, "authenticate");
function isConnected(player, now) {
  return player.connected === 1 && now - player.last_seen <= PRESENCE_WINDOW_MS;
}
__name(isConnected, "isConnected");
function generateQuickSeed() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const byte of bytes) out += QUICK_SEED_ALPHABET[byte % QUICK_SEED_ALPHABET.length];
  return out;
}
__name(generateQuickSeed, "generateQuickSeed");
function generateRoomCode() {
  const bytes = new Uint8Array(3);
  crypto.getRandomValues(bytes);
  const prefix = ROOM_CODE_PREFIXES[bytes[0] % ROOM_CODE_PREFIXES.length];
  const first = QUICK_SEED_ALPHABET[bytes[1] % QUICK_SEED_ALPHABET.length];
  const second = QUICK_SEED_ALPHABET[bytes[2] % QUICK_SEED_ALPHABET.length];
  return `${prefix}-${first}${second}`;
}
__name(generateRoomCode, "generateRoomCode");
function generateToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
__name(generateToken, "generateToken");
function secureShuffle(items) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const limit = Math.floor(4294967296 / (i + 1)) * (i + 1);
    let value = 0;
    const buf = new Uint32Array(1);
    do {
      crypto.getRandomValues(buf);
      value = buf[0];
    } while (value >= limit);
    const j = value % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
__name(secureShuffle, "secureShuffle");
function emptyStoredState(initialPorts) {
  return {
    fw_ports: copyCanonicalPorts(initialPorts),
    db_entered: [],
    latest_penalty: null,
    last_action: null
  };
}
__name(emptyStoredState, "emptyStoredState");
function readStoredState(room, fallbackPorts) {
  let parsed = {};
  try {
    const candidate = JSON.parse(room.state_json || "{}");
    if (isPlainObject(candidate)) parsed = candidate;
  } catch {
    parsed = {};
  }
  let ports = {};
  if (isPlainObject(parsed.fw_ports)) {
    ports = copyCanonicalPorts(parsed.fw_ports);
  }
  const hasAllPorts = PORT_DEFS.every((def) => typeof ports[String(def.port)] === "boolean");
  if (!hasAllPorts) ports = copyCanonicalPorts(fallbackPorts ?? {});
  const knownTokenIds = new Set(TOKEN_DEFS.map((token) => token.id));
  const entered = Array.isArray(parsed.db_entered) ? parsed.db_entered.filter(
    (item) => typeof item === "string" && knownTokenIds.has(item)
  ) : [];
  let latestPenalty = null;
  if (isPlainObject(parsed.latest_penalty)) {
    const p = parsed.latest_penalty;
    if (typeof p.id === "string" && typeof p.reason === "string" && typeof p.added_sec === "number" && typeof p.mistakes === "number" && typeof p.actor_role === "string" && typeof p.timestamp_sec === "number") {
      latestPenalty = {
        id: p.id,
        reason: p.reason,
        added_sec: p.added_sec,
        mistakes: p.mistakes,
        actor_role: p.actor_role,
        timestamp_sec: p.timestamp_sec
      };
    }
  }
  let lastAction = null;
  if (isPlainObject(parsed.last_action)) {
    const a = parsed.last_action;
    if (typeof a.fp === "string" && typeof a.at === "number" && Number.isFinite(a.at)) {
      lastAction = { fp: a.fp, at: a.at };
    }
  }
  return { fw_ports: ports, db_entered: entered, latest_penalty: latestPenalty, last_action: lastAction };
}
__name(readStoredState, "readStoredState");
var GameService = class {
  constructor(store, now = () => Date.now()) {
    this.store = store;
    this.now = now;
  }
  store;
  now;
  static {
    __name(this, "GameService");
  }
  activeElapsed(room, now) {
    if (room.started_at === null) return 0;
    return Math.max(0, Math.floor((now - room.started_at) / 1e3));
  }
  // ---------------------------------------------------------------------------
  // createRoom: the host option. The server picks a fresh room code to share.
  // ---------------------------------------------------------------------------
  async createRoom(input) {
    const now = input.now ?? this.now();
    const displayName = normalizeDisplayName(input.display_name);
    const requestedSeed = normalizeOptionalSeed(input.seed);
    const seed = requestedSeed ?? generateQuickSeed();
    const mode = requestedSeed ? "tournament" : "quick";
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const roomCode = generateRoomCode();
      const candidate = {
        room_code: roomCode,
        seed,
        mode,
        status: "lobby",
        stage: 1,
        mistakes: 0,
        started_at: null,
        finished_elapsed_sec: null,
        outcome: null,
        finish_reason: null,
        state_json: "{}",
        version: 1,
        commit_id: crypto.randomUUID(),
        created_at: now,
        updated_at: now
      };
      const created = await this.store.createRoom(candidate);
      if (!created) continue;
      const playerToken = generateToken();
      const player = {
        room_code: roomCode,
        id: crypto.randomUUID(),
        display_name: displayName,
        role: null,
        token: playerToken,
        is_host: 0,
        joined_at: now,
        last_seen: now,
        connected: 1
      };
      const added = await this.store.addPlayer(roomCode, candidate.version, player, now);
      if (!added) continue;
      const state = await this.getRoleState(roomCode, playerToken, now);
      return { player_token: playerToken, state };
    }
    throw new GameError("ROOM_UNAVAILABLE", "Could not create the room. Try again.", 503);
  }
  // ---------------------------------------------------------------------------
  // joinRoom: join an existing room. A missing room is an error, not a new room.
  // ---------------------------------------------------------------------------
  async joinRoom(input) {
    const now = input.now ?? this.now();
    const roomCode = normalizeRoomCode(input.room_code);
    const displayName = normalizeDisplayName(input.display_name);
    const playerId = crypto.randomUUID();
    const playerToken = generateToken();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const room = await this.store.getRoom(roomCode);
      if (!room) {
        throw new GameError("ROOM_NOT_FOUND", "Room not found. Check the code, or host a new room.", 404);
      }
      if (room.status === "active") {
        throw new GameError(
          "OUTAGE_IN_PROGRESS",
          "An outage is already in progress in this room. Ask the host for a new room code.",
          409
        );
      }
      if (room.status === "won" || room.status === "failed") {
        throw new GameError(
          "OUTAGE_FINISHED",
          "This outage has finished. Ask the host to play again or create a new room.",
          409
        );
      }
      const players = await this.store.listPlayers(roomCode);
      if (players.length >= MAX_PLAYERS) {
        throw new GameError("ROOM_FULL", "This room already has 5 players.", 409);
      }
      const player = {
        room_code: roomCode,
        id: playerId,
        display_name: displayName,
        role: null,
        token: playerToken,
        is_host: 0,
        joined_at: now,
        last_seen: now,
        connected: 1
      };
      const added = await this.store.addPlayer(roomCode, room.version, player, now);
      if (added) {
        const state = await this.getRoleState(roomCode, playerToken, now);
        return { player_token: playerToken, state };
      }
    }
    throw new GameError("ROOM_BUSY", "The room is busy. Try joining again.", 409);
  }
  // ---------------------------------------------------------------------------
  // getRoleState: the only game-state projection handler
  // ---------------------------------------------------------------------------
  async getRoleState(roomCodeInput, playerTokenInput, nowOverride) {
    const now = nowOverride ?? this.now();
    const roomCode = normalizeRoomCode(roomCodeInput);
    const token = parseToken(playerTokenInput);
    let room = await this.store.getRoom(roomCode);
    if (!room) throw new GameError("ROOM_NOT_FOUND", "That room no longer exists.", 404);
    let players = await this.store.listPlayers(roomCode);
    let actor = authenticate(players, token);
    if (actor.connected !== 1 || now - actor.last_seen > TOUCH_INTERVAL_MS) {
      await this.store.touchPlayer(roomCode, actor.id, now);
      actor = { ...actor, last_seen: now, connected: 1 };
      players = players.map(
        (player) => player.id === actor.id ? { ...player, last_seen: now, connected: 1 } : player
      );
    }
    if (room.status === "active" && this.activeElapsed(room, now) >= MATCH_TIME_LIMIT_SEC) {
      room = await this.finalizeTimeout(room, now);
      players = await this.store.listPlayers(roomCode);
      const refreshed = players.find((player) => player.id === actor.id);
      if (!refreshed) throw new GameError("SESSION_INVALID", "Session expired. Join the room again.", 401);
      actor = refreshed;
    }
    const puzzles = room.status === "active" ? generatePuzzles(room.seed) : void 0;
    const stored = readStoredState(room, puzzles?.firewall.initial_ports);
    let elapsedSec = 0;
    if (room.status === "active") {
      elapsedSec = Math.min(this.activeElapsed(room, now), MATCH_TIME_LIMIT_SEC);
    } else if (room.status === "won" || room.status === "failed") {
      elapsedSec = room.finished_elapsed_sec ?? 0;
    }
    const projectedPlayers = players.map((player) => ({
      display_name: player.display_name,
      role: player.role,
      connected: isConnected(player, now),
      is_host: player.is_host === 1,
      is_you: player.id === actor.id
    }));
    let panel = {};
    if (room.status === "lobby") {
      const connectedCount = players.filter((player) => isConnected(player, now)).length;
      const lobbyPanel = {
        min_players: MIN_PLAYERS,
        max_players: MAX_PLAYERS,
        connected_count: connectedCount,
        can_start: actor.is_host === 1 && isConnected(actor, now) && connectedCount >= MIN_PLAYERS && connectedCount <= MAX_PLAYERS,
        mode: room.mode
      };
      if (actor.is_host === 1) lobbyPanel.seed = room.seed;
      panel = lobbyPanel;
    } else if (room.status === "active") {
      const playerCount = players.length;
      if (playerCount !== 3 && playerCount !== 4 && playerCount !== 5) {
        throw new GameError("INVALID_ROOM_STATE", "This room has an invalid player count.", 500);
      }
      if (!actor.role) {
        throw new GameError("INVALID_ROOM_STATE", "Your role was not assigned.", 500);
      }
      panel = projectRolePanel(
        puzzles,
        room.stage,
        actor.role,
        playerCount,
        { ports: stored.fw_ports, entered: stored.db_entered }
      );
    }
    const chatRows = await this.store.listChat(roomCode);
    const chat = chatRows.map((message) => ({
      id: message.id,
      sender: message.sender_name,
      text: message.text,
      elapsed_sec: message.elapsed_sec,
      is_you: message.player_id === actor.id
    }));
    let gameOver = null;
    if (room.status === "won" || room.status === "failed") {
      const audits = await this.store.listAudit(roomCode);
      const penaltySec = room.mistakes * PENALTY_SEC;
      const finished = room.finished_elapsed_sec ?? 0;
      gameOver = {
        outcome: room.outcome ?? (room.status === "won" ? "won" : "failed"),
        reason: room.finish_reason ?? "Outage ended",
        finished_elapsed_sec: finished,
        penalty_sec: penaltySec,
        effective_time_sec: finished + penaltySec,
        mistakes: room.mistakes,
        seed: room.seed,
        mode: room.mode,
        audit_log: audits
      };
    }
    return {
      room_code: room.room_code,
      status: room.status,
      stage: room.stage,
      total_stages: TOTAL_STAGES,
      mistakes: room.mistakes,
      max_mistakes: MAX_MISTAKES,
      elapsed_sec: elapsedSec,
      role: room.status === "lobby" ? null : actor.role,
      panel,
      players: projectedPlayers,
      latest_penalty: room.status === "lobby" ? null : stored.latest_penalty,
      game_over: gameOver,
      chat
    };
  }
  // ---------------------------------------------------------------------------
  // startGame (also used for Play Again)
  // ---------------------------------------------------------------------------
  async startGame(roomCodeInput, playerTokenInput, seedInput, nowOverride) {
    const now = nowOverride ?? this.now();
    const roomCode = normalizeRoomCode(roomCodeInput);
    const token = parseToken(playerTokenInput);
    const requestedSeed = normalizeOptionalSeed(seedInput);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const room = await this.store.getRoom(roomCode);
      if (!room) throw new GameError("ROOM_NOT_FOUND", "That room no longer exists.", 404);
      let players = await this.store.listPlayers(roomCode);
      let actor = authenticate(players, token);
      if (actor.is_host !== 1) {
        throw new GameError("FORBIDDEN", "Only the host can start the outage.", 403);
      }
      if (room.status === "active") {
        throw new GameError("GAME_ALREADY_ACTIVE", "The outage is already active.", 409);
      }
      if (actor.connected !== 1 || now - actor.last_seen > TOUCH_INTERVAL_MS) {
        await this.store.touchPlayer(roomCode, actor.id, now);
        actor = { ...actor, last_seen: now, connected: 1 };
        players = players.map((player) => player.id === actor.id ? actor : player);
      }
      const connectedPlayers = players.filter((player) => isConnected(player, now));
      if (connectedPlayers.length < MIN_PLAYERS) {
        throw new GameError(
          "NEED_PLAYERS",
          `Need at least 3 connected players. Currently connected: ${connectedPlayers.length}.`,
          409
        );
      }
      if (connectedPlayers.length > MAX_PLAYERS) {
        throw new GameError("TOO_MANY_PLAYERS", "A room can have at most 5 players.", 409);
      }
      if (!connectedPlayers.some((player) => player.id === actor.id)) {
        throw new GameError("NEED_PLAYERS", "Host must be connected to start.", 409);
      }
      let nextSeed;
      let nextMode;
      if (requestedSeed !== null) {
        nextSeed = requestedSeed;
        nextMode = "tournament";
      } else if (room.status === "lobby") {
        nextSeed = room.seed;
        nextMode = room.mode;
      } else {
        nextSeed = generateQuickSeed();
        nextMode = "quick";
      }
      const playerCount = connectedPlayers.length;
      const roleSet = ROLE_SETS[playerCount];
      const guests = secureShuffle(connectedPlayers.filter((player) => player.id !== actor.id));
      const assignments = [
        { id: actor.id, role: roleSet[0] },
        ...guests.map((player, index) => ({ id: player.id, role: roleSet[index + 1] }))
      ];
      const puzzles = generatePuzzles(nextSeed);
      const newRoom = {
        ...room,
        seed: nextSeed,
        mode: nextMode,
        status: "active",
        stage: 1,
        mistakes: 0,
        started_at: now,
        finished_elapsed_sec: null,
        outcome: null,
        finish_reason: null,
        state_json: JSON.stringify(emptyStoredState(puzzles.firewall.initial_ports)),
        version: room.version + 1,
        commit_id: crypto.randomUUID(),
        updated_at: now
      };
      const started = await this.store.startRoom({
        newRoom,
        expectedVersion: room.version,
        assignments,
        cutoff: now - PRESENCE_WINDOW_MS,
        now,
        // Keep lobby chat for the first game; clear old messages on Play Again.
        clearChat: room.status !== "lobby"
      });
      if (started) {
        return this.getRoleState(roomCode, token, now);
      }
    }
    throw new GameError("ROOM_BUSY", "The room changed while starting. Try again.", 409);
  }
  // ---------------------------------------------------------------------------
  // submitAction
  // ---------------------------------------------------------------------------
  validateActionPayload(opInput, rawPayload) {
    const op = typeof opInput === "string" ? opInput : "";
    if (!["cut_wire", "toggle_port", "apply_firewall", "push_token"].includes(op)) {
      throw new GameError("UNSUPPORTED_ACTION", "Unknown action.", 400, false);
    }
    if (!isPlainObject(rawPayload)) {
      throw new GameError("INVALID_PAYLOAD", "Action payload must be an object.", 400, false);
    }
    if (op === "cut_wire") {
      assertExactKeys(rawPayload, ["color"], "INVALID_PAYLOAD", "cut_wire payload");
      const color = rawPayload.color;
      if (typeof color !== "string" || !WIRE_COLORS.includes(color)) {
        throw new GameError("INVALID_PAYLOAD", "Invalid wire color.", 400, false);
      }
      return { kind: "cut_wire", color };
    }
    if (op === "toggle_port") {
      assertExactKeys(rawPayload, ["port"], "INVALID_PAYLOAD", "toggle_port payload");
      const port = rawPayload.port;
      if (typeof port !== "number" || !PORT_DEFS.some((def) => def.port === port)) {
        throw new GameError("INVALID_PAYLOAD", "Invalid port number.", 400, false);
      }
      return { kind: "toggle_port", port };
    }
    if (op === "apply_firewall") {
      assertExactKeys(rawPayload, [], "INVALID_PAYLOAD", "apply_firewall payload");
      return { kind: "apply_firewall" };
    }
    assertExactKeys(rawPayload, ["token"], "INVALID_PAYLOAD", "push_token payload");
    const token = rawPayload.token;
    if (typeof token !== "string" || !TOKEN_DEFS.some((def) => def.id === token)) {
      throw new GameError("INVALID_PAYLOAD", "Invalid rollback token.", 400, false);
    }
    return { kind: "push_token", token };
  }
  async submitAction(roomCodeInput, playerTokenInput, opInput, rawPayload, nowOverride) {
    const now = nowOverride ?? this.now();
    const roomCode = normalizeRoomCode(roomCodeInput);
    const token = parseToken(playerTokenInput);
    const payload = this.validateActionPayload(opInput, rawPayload);
    const op = payload.kind;
    const room = await this.store.getRoom(roomCode);
    if (!room) throw new GameError("ROOM_NOT_FOUND", "That room no longer exists.", 404);
    const players = await this.store.listPlayers(roomCode);
    const actor = authenticate(players, token);
    if (room.status !== "active") {
      throw new GameError("GAME_NOT_ACTIVE", "This outage is not active.", 409);
    }
    const elapsed = this.activeElapsed(room, now);
    if (elapsed >= MATCH_TIME_LIMIT_SEC) {
      await this.finalizeTimeout(room, now);
      throw new GameError("TIME_EXPIRED", "Time limit reached. The outage has ended.", 409);
    }
    const playerCount = players.length;
    if (playerCount !== 3 && playerCount !== 4 && playerCount !== 5) {
      throw new GameError("INVALID_ROOM_STATE", "This room has an invalid player count.", 500);
    }
    const role = actor.role;
    if (!role) throw new GameError("FORBIDDEN", "You do not have a role in this outage.", 403);
    const puzzles = generatePuzzles(room.seed);
    const stored = readStoredState(room, puzzles.firewall.initial_ports);
    const fingerprint = `${role}|${JSON.stringify(payload)}`;
    if (stored.last_action && stored.last_action.fp === fingerprint && now >= stored.last_action.at && now - stored.last_action.at <= DUPLICATE_ACTION_WINDOW_MS) {
      throw new GameError(
        "DUPLICATE_ACTION",
        "That action was already received. Check your screen.",
        409,
        false
      );
    }
    const newState = {
      fw_ports: copyCanonicalPorts(stored.fw_ports),
      db_entered: [...stored.db_entered],
      latest_penalty: stored.latest_penalty,
      last_action: { fp: fingerprint, at: now }
    };
    const newRoom = { ...room };
    const audits = [];
    const recordWrongMove = /* @__PURE__ */ __name((reason, detail) => {
      const mistakes = room.mistakes + 1;
      newRoom.mistakes = mistakes;
      newState.latest_penalty = {
        id: `penalty-${room.version + 1}`,
        reason,
        added_sec: PENALTY_SEC,
        mistakes,
        actor_role: role,
        timestamp_sec: elapsed
      };
      audits.push({
        timestamp_sec: elapsed,
        stage: room.stage,
        role,
        op,
        accepted: false,
        detail: `${detail} (+20s penalty)`
      });
      if (mistakes >= MAX_MISTAKES) {
        newRoom.status = "failed";
        newRoom.outcome = "failed";
        newRoom.finished_elapsed_sec = elapsed;
        newRoom.finish_reason = "Three mistakes \u2014 system meltdown";
      }
    }, "recordWrongMove");
    if (payload.kind === "cut_wire") {
      if (room.stage !== 1) {
        throw new GameError("STALE_STAGE", "That control is no longer active.", 409);
      }
      if (role !== "operator") {
        throw new GameError("FORBIDDEN", "Only the Operator can cut wires.", 403);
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
          detail: `Cut ${label} wire \u2014 breaker restored`
        });
      } else {
        recordWrongMove("Wrong wire cut", `Cut ${label} wire \u2014 wrong wire`);
      }
    } else if (payload.kind === "toggle_port") {
      if (room.stage !== 2) {
        throw new GameError("STALE_STAGE", "That control is no longer active.", 409);
      }
      if (role !== "operator") {
        throw new GameError("FORBIDDEN", "Only the Operator can toggle ports.", 403);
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
        detail: `Port ${payload.port} (${def?.label ?? "Unknown"}) toggled ${next ? "OPEN" : "CLOSED"}`
      });
    } else if (payload.kind === "apply_firewall") {
      if (room.stage !== 2) {
        throw new GameError("STALE_STAGE", "That control is no longer active.", 409);
      }
      if (!getApplyRoles(playerCount).includes(role)) {
        throw new GameError("FORBIDDEN", "Only the Operator can apply firewall rules.", 403);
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
          detail: "Firewall rules accepted \u2014 Stage 2 cleared"
        });
      } else {
        recordWrongMove(
          "Firewall rejected \u2014 ports do not match the runbook",
          "Applied firewall rules \u2014 rejected, ports incorrect"
        );
      }
    } else {
      if (room.stage !== 3) {
        throw new GameError("STALE_STAGE", "That control is no longer active.", 409);
      }
      if (!getPushRoles(playerCount).includes(role)) {
        throw new GameError("FORBIDDEN", "Only the Operator can enter rollback tokens.", 403);
      }
      const visibleTokens = getOperatorTokens(
        puzzles.rollback,
        role,
        playerCount
      );
      if (!visibleTokens.some((item) => item.id === payload.token)) {
        throw new GameError(
          "FORBIDDEN_TOKEN",
          "That token is not on your screen. Read the other Operator\u2019s tokens.",
          403
        );
      }
      const tokenLabel = puzzles.rollback.token_labels[payload.token] ?? payload.token;
      const expected = puzzles.rollback.target_sequence[newState.db_entered.length];
      if (payload.token === expected) {
        newState.db_entered.push(payload.token);
        if (newState.db_entered.length >= 3) {
          newRoom.status = "won";
          newRoom.outcome = "won";
          newRoom.finished_elapsed_sec = elapsed;
          newRoom.finish_reason = "All three systems restored";
          audits.push({
            timestamp_sec: elapsed,
            stage: room.stage,
            role,
            op,
            accepted: true,
            detail: `Entered ${payload.token} (${tokenLabel}) \u2014 rollback complete`
          });
        } else {
          audits.push({
            timestamp_sec: elapsed,
            stage: room.stage,
            role,
            op,
            accepted: true,
            detail: `Entered ${payload.token} (${tokenLabel}) (${newState.db_entered.length}/3)`
          });
        }
      } else {
        newState.db_entered = [];
        recordWrongMove(
          `Wrong token ${payload.token} \u2014 sequence reset`,
          `Pressed ${payload.token} (${tokenLabel}) \u2014 wrong token, sequence reset`
        );
      }
    }
    newRoom.version = room.version + 1;
    newRoom.commit_id = crypto.randomUUID();
    newRoom.updated_at = now;
    newRoom.state_json = JSON.stringify(newState);
    const committed = await this.store.commit(newRoom, room.version, audits);
    if (!committed) {
      throw new GameError(
        "STALE_STATE",
        "State changed. Check your screen and tap again.",
        409,
        false
      );
    }
    return this.getRoleState(roomCode, token, now);
  }
  // ---------------------------------------------------------------------------
  // sendChat: plain text for the room. Chat never changes game state or scores.
  // ---------------------------------------------------------------------------
  async sendChat(roomCodeInput, playerTokenInput, textInput, nowOverride) {
    const now = nowOverride ?? this.now();
    const roomCode = normalizeRoomCode(roomCodeInput);
    const token = parseToken(playerTokenInput);
    const text = normalizeChatText(textInput);
    const room = await this.store.getRoom(roomCode);
    if (!room) throw new GameError("ROOM_NOT_FOUND", "That room no longer exists.", 404);
    const players = await this.store.listPlayers(roomCode);
    const actor = authenticate(players, token);
    let elapsedSec = 0;
    if (room.status === "active") {
      elapsedSec = Math.min(this.activeElapsed(room, now), MATCH_TIME_LIMIT_SEC);
    } else if (room.status === "won" || room.status === "failed") {
      elapsedSec = room.finished_elapsed_sec ?? 0;
    }
    await this.store.addChatMessage({
      room_code: roomCode,
      player_id: actor.id,
      sender_name: actor.display_name,
      text,
      elapsed_sec: elapsedSec,
      created_at: now
    });
    return this.getRoleState(roomCode, token, now);
  }
  // ---------------------------------------------------------------------------
  // leaveRoom
  // ---------------------------------------------------------------------------
  async leaveRoom(roomCodeInput, playerTokenInput, nowOverride) {
    const now = nowOverride ?? this.now();
    const roomCode = normalizeRoomCode(roomCodeInput);
    const token = parseToken(playerTokenInput);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const room = await this.store.getRoom(roomCode);
      if (!room) throw new GameError("ROOM_NOT_FOUND", "That room no longer exists.", 404);
      const players = await this.store.listPlayers(roomCode);
      const actor = authenticate(players, token);
      const others = players.filter((player) => player.id !== actor.id).sort((a, b) => {
        const connectedDelta = Number(isConnected(b, now)) - Number(isConnected(a, now));
        if (connectedDelta !== 0) return connectedDelta;
        return a.joined_at - b.joined_at;
      });
      let newHostId = null;
      if (actor.is_host === 1 && others.length > 0) {
        newHostId = (others.find((player) => isConnected(player, now)) ?? others[0])?.id ?? null;
      }
      const remove = room.status !== "active";
      const left = await this.store.leavePlayer({
        room,
        expectedVersion: room.version,
        actorId: actor.id,
        remove,
        newHostId,
        now
      });
      if (left) return;
    }
    throw new GameError("ROOM_BUSY", "The room changed while leaving. Try again.", 409);
  }
  // ---------------------------------------------------------------------------
  // Time limit
  // ---------------------------------------------------------------------------
  async finalizeTimeout(room, now) {
    let current = room;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (current.status !== "active") return current;
      if (this.activeElapsed(current, now) < MATCH_TIME_LIMIT_SEC) return current;
      const failedRoom = {
        ...current,
        status: "failed",
        outcome: "failed",
        finished_elapsed_sec: MATCH_TIME_LIMIT_SEC,
        finish_reason: "Time limit reached \u2014 05:00",
        version: current.version + 1,
        commit_id: crypto.randomUUID(),
        updated_at: now
      };
      const audit = {
        timestamp_sec: MATCH_TIME_LIMIT_SEC,
        stage: current.stage,
        role: "system",
        op: "timeout",
        accepted: false,
        detail: "Time limit reached \u2014 system meltdown"
      };
      const committed = await this.store.commit(failedRoom, current.version, [audit]);
      if (committed) return failedRoom;
      const reread = await this.store.getRoom(current.room_code);
      if (!reread) return failedRoom;
      current = reread;
    }
    return current;
  }
};

// src/server/api.ts
var CREATE_KEYS = ["intent", "display_name", "seed"];
var JOIN_KEYS = ["intent", "room_code", "display_name"];
var START_KEYS = ["intent", "room_code", "player_token", "seed"];
var ACTION_KEYS = ["intent", "room_code", "player_token", "op", "payload"];
var CHAT_KEYS = ["intent", "room_code", "player_token", "text"];
var LEAVE_KEYS = ["intent", "room_code", "player_token"];
var STATE_KEYS = ["room_code", "player_token"];
function requireStringField(body, key, code, message) {
  const value = body[key];
  if (typeof value !== "string") throw new GameError(code, message, 400);
  return value;
}
__name(requireStringField, "requireStringField");
function optionalSeedField(body) {
  if (!("seed" in body) || body.seed === void 0) return void 0;
  if (typeof body.seed !== "string") {
    throw new GameError("INVALID_SEED", "Tournament seed must be 2\u201324 characters.", 400);
  }
  return body.seed;
}
__name(optionalSeedField, "optionalSeedField");
async function dispatchIntent(service, raw) {
  if (!isPlainObject(raw)) {
    throw new GameError("INVALID_INTENT", "Request body must be a JSON object.", 400);
  }
  const intent = raw.intent;
  if (typeof intent !== "string") {
    throw new GameError("INVALID_INTENT", "Missing intent.", 400);
  }
  if (intent === "createRoom") {
    assertExactKeys(raw, CREATE_KEYS, "INVALID_INTENT", "createRoom");
    const seed = optionalSeedField(raw);
    const result = await service.createRoom({
      display_name: requireStringField(raw, "display_name", "INVALID_DISPLAY_NAME", "Display name is required."),
      ...seed !== void 0 ? { seed } : {}
    });
    return { player_token: result.player_token, state: result.state };
  }
  if (intent === "joinRoom") {
    assertExactKeys(raw, JOIN_KEYS, "INVALID_INTENT", "joinRoom");
    const result = await service.joinRoom({
      display_name: requireStringField(raw, "display_name", "INVALID_DISPLAY_NAME", "Display name is required."),
      room_code: requireStringField(raw, "room_code", "INVALID_ROOM_CODE", "Room code is required.")
    });
    return { player_token: result.player_token, state: result.state };
  }
  if (intent === "startGame") {
    assertExactKeys(raw, START_KEYS, "INVALID_INTENT", "startGame");
    const seed = optionalSeedField(raw);
    const state = await service.startGame(
      requireStringField(raw, "room_code", "INVALID_ROOM_CODE", "Room code is required."),
      requireStringField(raw, "player_token", "SESSION_INVALID", "Player session is required."),
      seed
    );
    return { state };
  }
  if (intent === "submitAction") {
    assertExactKeys(raw, ACTION_KEYS, "INVALID_INTENT", "submitAction");
    const state = await service.submitAction(
      requireStringField(raw, "room_code", "INVALID_ROOM_CODE", "Room code is required."),
      requireStringField(raw, "player_token", "SESSION_INVALID", "Player session is required."),
      raw.op,
      raw.payload
    );
    return { state };
  }
  if (intent === "sendChat") {
    assertExactKeys(raw, CHAT_KEYS, "INVALID_INTENT", "sendChat");
    const state = await service.sendChat(
      requireStringField(raw, "room_code", "INVALID_ROOM_CODE", "Room code is required."),
      requireStringField(raw, "player_token", "SESSION_INVALID", "Player session is required."),
      requireStringField(raw, "text", "INVALID_MESSAGE", "Message must be 1\u2013200 characters.")
    );
    return { state };
  }
  if (intent === "leave") {
    assertExactKeys(raw, LEAVE_KEYS, "INVALID_INTENT", "leave");
    await service.leaveRoom(
      requireStringField(raw, "room_code", "INVALID_ROOM_CODE", "Room code is required."),
      requireStringField(raw, "player_token", "SESSION_INVALID", "Player session is required.")
    );
    return {};
  }
  throw new GameError("INVALID_INTENT", "Unknown intent.", 400);
}
__name(dispatchIntent, "dispatchIntent");
async function handleStateRequest(service, raw) {
  if (!isPlainObject(raw)) {
    throw new GameError("INVALID_REQUEST", "Request body must be a JSON object.", 400);
  }
  assertExactKeys(raw, STATE_KEYS, "INVALID_REQUEST", "state request");
  const roomCode = requireStringField(raw, "room_code", "INVALID_ROOM_CODE", "Room code is required.");
  const token = requireStringField(raw, "player_token", "SESSION_INVALID", "Player session is required.");
  return service.getRoleState(roomCode, token);
}
__name(handleStateRequest, "handleStateRequest");
function errorPayload(error) {
  return { error: { code: error.code, message: error.message }, penalty: error.penalty };
}
__name(errorPayload, "errorPayload");

// src/server/d1-store.ts
function changesOf(result) {
  return Number(result?.meta?.changes ?? 0);
}
__name(changesOf, "changesOf");
var SCHEMA = [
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
  `CREATE INDEX IF NOT EXISTS idx_chat_room ON chat_messages (room_code, id)`
];
var schemaPromise = null;
async function ensureSchema(db) {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      for (const statement of SCHEMA) {
        await db.prepare(statement).run();
      }
      const columns = await db.prepare("PRAGMA table_info(rooms)").all();
      if (!(columns.results ?? []).some((column) => column.name === "commit_id")) {
        await db.prepare("ALTER TABLE rooms ADD COLUMN commit_id TEXT NOT NULL DEFAULT ''").run();
      }
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
}
__name(ensureSchema, "ensureSchema");
var D1Store = class {
  constructor(db) {
    this.db = db;
  }
  db;
  static {
    __name(this, "D1Store");
  }
  async getRoom(roomCode) {
    await ensureSchema(this.db);
    const row = await this.db.prepare("SELECT * FROM rooms WHERE room_code = ?").bind(roomCode).first();
    return row ?? null;
  }
  async createRoom(room) {
    await ensureSchema(this.db);
    const result = await this.db.prepare(
      `INSERT OR IGNORE INTO rooms
          (room_code, seed, mode, status, stage, mistakes, started_at, finished_elapsed_sec,
           outcome, finish_reason, state_json, version, commit_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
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
      room.updated_at
    ).run();
    return changesOf(result) > 0;
  }
  async listPlayers(roomCode) {
    await ensureSchema(this.db);
    const result = await this.db.prepare("SELECT * FROM players WHERE room_code = ? ORDER BY joined_at ASC, id ASC").bind(roomCode).all();
    return result.results ?? [];
  }
  async addPlayer(roomCode, expectedVersion, player, now) {
    await ensureSchema(this.db);
    const newVersion = expectedVersion + 1;
    const commitId = crypto.randomUUID();
    const update = this.db.prepare(
      `UPDATE rooms SET version = version + 1, commit_id = ?, updated_at = ?
         WHERE room_code = ? AND version = ?
           AND (SELECT COUNT(*) FROM players WHERE room_code = ?) < 5`
    ).bind(commitId, now, roomCode, expectedVersion, roomCode);
    const insert = this.db.prepare(
      `INSERT INTO players
          (room_code, id, display_name, role, token, is_host, joined_at, last_seen, connected)
         SELECT ?, ?, ?, NULL, ?,
                CASE WHEN EXISTS (SELECT 1 FROM players WHERE room_code = ? AND is_host = 1) THEN 0 ELSE 1 END,
                ?, ?, 1
         WHERE EXISTS (
           SELECT 1 FROM rooms WHERE room_code = ? AND version = ? AND commit_id = ?
         )`
    ).bind(
      roomCode,
      player.id,
      player.display_name,
      player.token,
      roomCode,
      player.joined_at,
      now,
      roomCode,
      newVersion,
      commitId
    );
    const results = await this.db.batch([update, insert]);
    return changesOf(results[0]) > 0 && changesOf(results[1]) > 0;
  }
  async touchPlayer(roomCode, playerId, now) {
    await ensureSchema(this.db);
    await this.db.prepare(
      "UPDATE players SET last_seen = ?, connected = 1 WHERE room_code = ? AND id = ?"
    ).bind(now, roomCode, playerId).run();
  }
  async leavePlayer(params) {
    await ensureSchema(this.db);
    const { room, expectedVersion, actorId, remove, newHostId, now } = params;
    const roomCode = room.room_code;
    const newVersion = expectedVersion + 1;
    const commitId = crypto.randomUUID();
    const won = `EXISTS (
      SELECT 1 FROM rooms WHERE room_code = ? AND version = ? AND commit_id = ?
    )`;
    const statements = [
      this.db.prepare(
        `UPDATE rooms SET version = version + 1, commit_id = ?, updated_at = ?
           WHERE room_code = ? AND version = ?`
      ).bind(commitId, now, roomCode, expectedVersion),
      this.db.prepare(
        `UPDATE players SET is_host = 0 WHERE room_code = ? AND id = ? AND ${won}`
      ).bind(roomCode, actorId, roomCode, newVersion, commitId)
    ];
    if (remove) {
      statements.push(
        this.db.prepare(`DELETE FROM players WHERE room_code = ? AND id = ? AND ${won}`).bind(roomCode, actorId, roomCode, newVersion, commitId)
      );
    } else {
      statements.push(
        this.db.prepare(
          `UPDATE players SET connected = 0 WHERE room_code = ? AND id = ? AND ${won}`
        ).bind(roomCode, actorId, roomCode, newVersion, commitId)
      );
    }
    if (newHostId) {
      statements.push(
        this.db.prepare(
          `UPDATE players SET is_host = 1 WHERE room_code = ? AND id = ? AND ${won}`
        ).bind(roomCode, newHostId, roomCode, newVersion, commitId)
      );
    }
    const results = await this.db.batch(statements);
    return changesOf(results[0]) > 0;
  }
  async startRoom(params) {
    await ensureSchema(this.db);
    const { newRoom, expectedVersion, assignments, cutoff, now, clearChat } = params;
    const roomCode = newRoom.room_code;
    const newVersion = expectedVersion + 1;
    const commitId = newRoom.commit_id;
    const won = `EXISTS (
      SELECT 1 FROM rooms WHERE room_code = ? AND version = ? AND commit_id = ?
    )`;
    const statements = [
      this.db.prepare(
        `UPDATE rooms SET
             seed = ?, mode = ?, status = ?, stage = ?, mistakes = ?, started_at = ?,
             finished_elapsed_sec = ?, outcome = ?, finish_reason = ?, state_json = ?,
             version = version + 1, commit_id = ?, updated_at = ?
           WHERE room_code = ? AND version = ?`
      ).bind(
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
        expectedVersion
      ),
      this.db.prepare(`DELETE FROM audit_log WHERE room_code = ? AND ${won}`).bind(roomCode, roomCode, newVersion, commitId),
      this.db.prepare(
        `DELETE FROM players WHERE room_code = ? AND (connected = 0 OR last_seen < ?) AND ${won}`
      ).bind(roomCode, cutoff, roomCode, newVersion, commitId)
    ];
    if (clearChat) {
      statements.push(
        this.db.prepare(`DELETE FROM chat_messages WHERE room_code = ? AND ${won}`).bind(roomCode, roomCode, newVersion, commitId)
      );
    }
    for (const assignment of assignments) {
      statements.push(
        this.db.prepare(
          `UPDATE players SET role = ? WHERE room_code = ? AND id = ? AND ${won}`
        ).bind(assignment.role, roomCode, assignment.id, roomCode, newVersion, commitId)
      );
    }
    const results = await this.db.batch(statements);
    return changesOf(results[0]) > 0;
  }
  async commit(room, expectedVersion, audits) {
    await ensureSchema(this.db);
    const newVersion = expectedVersion + 1;
    const commitId = room.commit_id;
    const statements = [
      this.db.prepare(
        `UPDATE rooms SET
             seed = ?, mode = ?, status = ?, stage = ?, mistakes = ?, started_at = ?,
             finished_elapsed_sec = ?, outcome = ?, finish_reason = ?, state_json = ?,
             version = version + 1, commit_id = ?, updated_at = ?
           WHERE room_code = ? AND version = ?`
      ).bind(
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
        expectedVersion
      )
    ];
    for (const event of audits) {
      statements.push(
        this.db.prepare(
          `INSERT INTO audit_log
              (room_code, timestamp_sec, stage, role, op, accepted, detail)
             SELECT ?, ?, ?, ?, ?, ?, ?
             WHERE EXISTS (
               SELECT 1 FROM rooms WHERE room_code = ? AND version = ? AND commit_id = ?
             )`
        ).bind(
          room.room_code,
          event.timestamp_sec,
          event.stage,
          event.role,
          event.op,
          event.accepted ? 1 : 0,
          event.detail,
          room.room_code,
          newVersion,
          commitId
        )
      );
    }
    const results = await this.db.batch(statements);
    return changesOf(results[0]) > 0;
  }
  async listAudit(roomCode) {
    await ensureSchema(this.db);
    const result = await this.db.prepare(
      `SELECT timestamp_sec, stage, role, op, accepted, detail
         FROM audit_log WHERE room_code = ? ORDER BY id ASC`
    ).bind(roomCode).all();
    return (result.results ?? []).map((row) => ({
      timestamp_sec: Number(row.timestamp_sec),
      stage: Number(row.stage),
      role: row.role,
      op: row.op,
      accepted: Boolean(row.accepted),
      detail: row.detail
    }));
  }
  async addChatMessage(message) {
    await ensureSchema(this.db);
    await this.db.prepare(
      `INSERT INTO chat_messages
          (room_code, player_id, sender_name, text, elapsed_sec, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(
      message.room_code,
      message.player_id,
      message.sender_name,
      message.text,
      message.elapsed_sec,
      message.created_at
    ).run();
  }
  async listChat(roomCode) {
    await ensureSchema(this.db);
    const result = await this.db.prepare(
      `SELECT id, room_code, player_id, sender_name, text, elapsed_sec, created_at
         FROM (
           SELECT id, room_code, player_id, sender_name, text, elapsed_sec, created_at
           FROM chat_messages WHERE room_code = ? ORDER BY id DESC LIMIT ?
         )
         ORDER BY id ASC`
    ).bind(roomCode, CHAT_HISTORY_LIMIT).all();
    return (result.results ?? []).map((row) => ({
      id: Number(row.id),
      room_code: row.room_code,
      player_id: row.player_id,
      sender_name: row.sender_name,
      text: row.text,
      elapsed_sec: Number(row.elapsed_sec),
      created_at: Number(row.created_at)
    }));
  }
};

// src/worker.ts
function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
__name(jsonResponse, "jsonResponse");
async function readJsonBody(request) {
  const text = await request.text();
  if (text.length > 8192) {
    throw new GameError("PAYLOAD_TOO_LARGE", "Request body is too large.", 413);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new GameError("INVALID_JSON", "Request body must be valid JSON.", 400);
  }
}
__name(readJsonBody, "readJsonBody");
async function handleApi(request, env, pathname) {
  if (request.method !== "POST") {
    return jsonResponse(
      { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST for this endpoint." }, penalty: false },
      405
    );
  }
  const service = new GameService(new D1Store(env.DB));
  try {
    const raw = await readJsonBody(request);
    if (pathname === "/api/intent") {
      const result = await dispatchIntent(service, raw);
      return jsonResponse({ ok: true, ...result });
    }
    if (pathname === "/api/state") {
      const state = await handleStateRequest(service, raw);
      return jsonResponse({ ok: true, state });
    }
    return jsonResponse(
      { ok: false, error: { code: "NOT_FOUND", message: "Unknown API route." }, penalty: false },
      404
    );
  } catch (error) {
    if (error instanceof GameError) {
      return jsonResponse({ ok: false, ...errorPayload(error) }, error.httpStatus);
    }
    console.error("Unhandled API error", error);
    return jsonResponse(
      { ok: false, error: { code: "INTERNAL_ERROR", message: "Server error. Try again." }, penalty: false },
      500
    );
  }
}
__name(handleApi, "handleApi");
var worker_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, env, url.pathname);
    }
    return env.ASSETS.fetch(request);
  }
};
export {
  worker_default as default
};
//# sourceMappingURL=worker.js.map
