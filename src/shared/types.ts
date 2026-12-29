export type Role =
  | 'operator'
  | 'operator_console'
  | 'diagnostics'
  | 'manual'
  | 'manual_a'
  | 'manual_b';

export type PlayerCount = 3 | 4 | 5;
export type RoomStatus = 'lobby' | 'active' | 'won' | 'failed';
export type Outcome = 'won' | 'failed';
export type SeedMode = 'quick' | 'tournament';

export const TOTAL_STAGES = 3;
export const MAX_MISTAKES = 3;
export const PENALTY_SEC = 20;
export const MATCH_TIME_LIMIT_SEC = 300;
export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 5;
export const PRESENCE_WINDOW_MS = 5000;
export const POLL_INTERVAL_MS = 750;
export const CHAT_MAX_LEN = 200;
export const CHAT_HISTORY_LIMIT = 100;

export interface PlayerView {
  display_name: string;
  role: Role | null;
  connected: boolean;
  is_host: boolean;
  is_you: boolean;
}

export interface PenaltyView {
  id: string;
  reason: string;
  added_sec: number;
  mistakes: number;
  actor_role: Role;
  timestamp_sec: number;
}

export interface AuditEvent {
  timestamp_sec: number;
  stage: number;
  role: Role | 'system';
  op: string;
  accepted: boolean;
  detail: string;
}

export interface ChatMessageView {
  id: number;
  sender: string;
  text: string;
  elapsed_sec: number;
  is_you: boolean;
}

export interface GameOverView {
  outcome: Outcome;
  reason: string;
  finished_elapsed_sec: number;
  penalty_sec: number;
  effective_time_sec: number;
  mistakes: number;
  seed: string;
  mode: SeedMode;
  audit_log: AuditEvent[];
}

/** Role panels are deliberately open bags: each role receives a different, server-built slice. */
export interface RolePanel {
  [key: string]: any;
}

export interface LobbyPanel extends RolePanel {
  min_players: number;
  max_players: number;
  connected_count: number;
  can_start: boolean;
  mode: SeedMode;
  seed?: string;
}

export interface RoleState {
  room_code: string;
  status: RoomStatus;
  stage: number;
  total_stages: number;
  mistakes: number;
  max_mistakes: number;
  elapsed_sec: number;
  role: Role | null;
  panel: RolePanel;
  players: PlayerView[];
  latest_penalty: PenaltyView | null;
  game_over: GameOverView | null;
  chat: ChatMessageView[];
}

export interface WireView {
  color: 'red' | 'blue' | 'green' | 'amber';
  pattern: 'solid' | 'striped' | 'dashed' | 'dotted';
  label: string;
}

export interface TokenView {
  id: string;
  label: string;
}

export interface BreakerRuleView {
  error_code: string;
  blinking_led: string;
  cut_wire: WireView['color'];
  cut_label: string;
}

export interface FirewallOverrideView {
  id: string;
  condition: string;
  effect: string;
  when_key: string;
  when_value: string;
  port: number;
  port_label: string;
  set_open: boolean;
}

export interface ShardRuleView {
  shard: string;
  transform: 'keep' | 'reverse' | 'rotate_left';
  text: string;
}

export interface ApiError {
  code: string;
  message: string;
}

export type IntentName = 'createRoom' | 'joinRoom' | 'startGame' | 'submitAction' | 'sendChat' | 'leave';

export interface ApiSuccess {
  ok: true;
  player_token?: string;
  state?: RoleState;
}

export interface ApiFailure {
  ok: false;
  error: ApiError;
  penalty?: boolean;
}

export type ApiResponse = ApiSuccess | ApiFailure;

export const ROLE_LABELS: Record<Role, string> = {
  operator: 'Operator',
  operator_console: 'Console Op',
  diagnostics: 'Diagnostics',
  manual: 'Manual Reader',
  manual_a: 'Manual · Part A',
  manual_b: 'Manual · Part B',
};

export const PUZZLE_TITLES = ['', 'Breaker Panel', 'Port Firewall', 'Database Rollback'];
