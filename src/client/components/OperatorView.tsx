import {
  AlertTriangle,
  ChevronsUpDown,
  Lightbulb,
  LoaderCircle,
  Network,
  ShieldAlert,
  Wifi,
  Zap,
} from 'lucide-react';
import type { RolePanel, RoleState, TokenView, WireView } from '../../shared/types';
import type { ActionHandler } from '../useTapGuard';
import { useTapGuard } from '../useTapGuard';

const PORT_ORDER = [
  { port: 22, name: 'SSH' },
  { port: 80, name: 'HTTP' },
  { port: 443, name: 'HTTPS' },
  { port: 5432, name: 'PostgreSQL' },
] as const;

interface OperatorViewProps {
  state: RoleState;
  onAction: ActionHandler;
}

type GuardTap = (key: string, op: string, payload: Record<string, unknown>) => Promise<void>;

export function OperatorView({ state, onAction }: OperatorViewProps) {
  const { guardTap, pendingKey } = useTapGuard(onAction);
  const panel = state.panel;

  if (state.stage === 1) {
    return <BreakerOperator panel={panel} playerCount={state.players.length} guardTap={guardTap} pendingKey={pendingKey} />;
  }
  if (state.stage === 2) {
    return <FirewallOperator panel={panel} guardTap={guardTap} pendingKey={pendingKey} />;
  }
  return <RollbackOperator panel={panel} guardTap={guardTap} pendingKey={pendingKey} />;
}

function Helper({ children, tone = 'cyan' }: { children: React.ReactNode; tone?: 'cyan' | 'amber' }) {
  return (
    <div className={`helper-banner ${tone === 'amber' ? 'amber' : ''}`}>
      <Lightbulb size={17} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stage 1: Breaker Panel
// ---------------------------------------------------------------------------

function BreakerOperator({
  panel,
  playerCount,
  guardTap,
  pendingKey,
}: {
  panel: RolePanel;
  playerCount: number;
  guardTap: GuardTap;
  pendingKey: string | null;
}) {
  const wires = Array.isArray(panel.wires) ? (panel.wires as WireView[]) : null;
  const ledLabels = Array.isArray(panel.led_labels) ? (panel.led_labels as string[]) : null;
  const blinkingLed = typeof panel.blinking_led === 'string' ? panel.blinking_led : null;

  return (
    <div className="section-stack">
      {!wires && ledLabels && (
        <Helper>
          You hold the LED readout. Tell the host which LED is blinking. You do not tap game controls.
        </Helper>
      )}
      {wires && !ledLabels && (
        <Helper>
          Console Op holds the LED readout and Diagnostics holds the error code. Ask both before you cut.
        </Helper>
      )}

      {ledLabels && (
        <section className="led-panel" aria-label={playerCount === 5 && !wires ? 'LED readout' : 'LED indicators'}>
          {ledLabels.map((label) => {
            const blinking = label === blinkingLed;
            return (
              <div className={`led-card ${blinking ? 'blink' : ''}`} key={label}>
                <span className="led-lamp" aria-hidden="true">
                  <Zap size={23} strokeWidth={2.4} />
                </span>
                <span className="led-name">{label}</span>
                <span className={`led-state ${blinking ? 'on' : ''}`}>{blinking ? 'BLINKING' : 'STEADY'}</span>
              </div>
            );
          })}
        </section>
      )}

      {wires && (
        <>
          <div className="panel-title-row">
            <span className="panel-title">WIRE CUTTERS</span>
            <span className="panel-meta">4 wires · 1 correct cut</span>
          </div>
          <div className="wire-grid">
            {wires.map((wire) => {
              const key = `wire-${wire.color}`;
              const pending = pendingKey === key;
              return (
                <button
                  key={wire.color}
                  type="button"
                  className={`wire-btn wire-${wire.color} ${wire.pattern}`}
                  onClick={() => void guardTap(key, 'cut_wire', { color: wire.color })}
                  disabled={pendingKey !== null}
                  aria-label={`Cut ${wire.label} wire`}
                >
                  <span className="wire-swatch" aria-hidden="true" />
                  <span className="wire-text">
                    <span className="wire-label">{wire.label}</span>
                    <span className="wire-sub">{pending ? 'CUTTING…' : 'TAP TO CUT'}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="footnote">
            <AlertTriangle size={14} aria-hidden="true" /> Wrong wire adds +20s. Confirm the color and pattern with
            Manual first.
          </p>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stage 2: Port Firewall
// ---------------------------------------------------------------------------

function FirewallOperator({
  panel,
  guardTap,
  pendingKey,
}: {
  panel: RolePanel;
  guardTap: GuardTap;
  pendingKey: string | null;
}) {
  const isConsole = !panel.ports && Boolean(panel.ports_snapshot);
  // In 5-player mode the Operator still toggles the ports (interactive) while
  // operator_console holds Panel Mode and the Apply button (can_apply).
  const interactive = Boolean(panel.ports);
  const canApply = panel.can_apply === true;
  const ports = (isConsole ? panel.ports_snapshot : panel.ports) as Record<string, boolean>;
  const labels = (panel.port_labels ?? {}) as Record<string, string>;
  const mode = typeof panel.panel_mode === 'string' ? panel.panel_mode : null;

  return (
    <div className="section-stack">
      {isConsole && (
        <Helper>
          You hold Panel Mode. Read it aloud to the host. You can watch the ports, but you cannot change them.
        </Helper>
      )}
      {!isConsole && mode === null && (
        <Helper>
          Console Op holds Panel Mode. Toggle the ports, then press Apply when they match Manual’s rules.
        </Helper>
      )}

      <div className="fw-status-row">
        {mode && (
          <div className={`panel-mode-badge ${mode === 'STRICT' ? 'strict' : 'legacy'}`}>
            <span className="pm-dot" aria-hidden="true" />
            <span className="pm-label">PANEL MODE</span>
            <strong>{mode}</strong>
          </div>
        )}
        {isConsole ? (
          <span className="readonly-chip">
            <Wifi size={12} /> LIVE SNAPSHOT · READ ONLY
          </span>
        ) : (
          mode && <span className="fw-meta">Tap a port to flip it</span>
        )}
      </div>

      <div className="port-list">
        {PORT_ORDER.map((def) => {
          const open = Boolean(ports[String(def.port)]);
          const key = `port-${def.port}`;
          const pending = pendingKey === key;
          const name = labels[String(def.port)] ?? def.name;
          const body = (
            <>
              <span className="port-main">
                <span className="port-icon" aria-hidden="true">
                  <Network size={19} />
                </span>
                <span className="port-id">
                  <span className="port-number">{def.port}</span>
                  <span className="port-name">{name}</span>
                </span>
              </span>
              <span className="port-side">
                <span className={`state-pill ${open ? 'open' : 'closed'}`}>{open ? 'OPEN' : 'CLOSED'}</span>
                <span className="port-hint">
                  {pending ? 'SENDING…' : interactive ? (open ? 'Tap to close' : 'Tap to open') : 'Live from Operator'}
                </span>
              </span>
            </>
          );

          return interactive ? (
            <button
              key={def.port}
              type="button"
              className={`port-card ${open ? 'open' : 'closed'} interactive`}
              onClick={() => void guardTap(key, 'toggle_port', { port: def.port })}
              disabled={pendingKey !== null}
              aria-label={`Port ${def.port} ${name}, ${open ? 'open' : 'closed'}. Tap to toggle.`}
            >
              {body}
              <ChevronsUpDown className="port-toggle-icon" size={15} aria-hidden="true" />
            </button>
          ) : (
            <div
              key={def.port}
              className={`port-card ${open ? 'open' : 'closed'} readonly`}
              aria-label={`Port ${def.port} ${name}, ${open ? 'open' : 'closed'}`}
            >
              {body}
            </div>
          );
        })}
      </div>

      {canApply && (
        <button
          type="button"
          className="btn btn-apply"
          onClick={() => void guardTap('apply', 'apply_firewall', {})}
          disabled={pendingKey !== null}
        >
          {pendingKey === 'apply' ? (
            <LoaderCircle className="spin" size={20} />
          ) : (
            <ShieldAlert size={20} />
          )}
          {pendingKey === 'apply' ? 'Applying Rules…' : 'Apply Firewall Rules'}
        </button>
      )}

      <p className="footnote">
        <AlertTriangle size={14} aria-hidden="true" /> Wrong Apply adds +20s. Toggling ports is free.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stage 3: Database Rollback
// ---------------------------------------------------------------------------

function RollbackOperator({
  panel,
  guardTap,
  pendingKey,
}: {
  panel: RolePanel;
  guardTap: GuardTap;
  pendingKey: string | null;
}) {
  const tokens = (Array.isArray(panel.tokens) ? panel.tokens : []) as TokenView[];
  const entered = (Array.isArray(panel.entered_sequence) ? panel.entered_sequence : []) as string[];
  const totalSteps = typeof panel.total_steps === 'number' ? panel.total_steps : 3;
  const tokenLabels: Record<string, string> = { ...(panel.token_labels ?? {}) };
  for (const token of tokens) tokenLabels[token.id] = token.label;
  const isReadoutOnly = tokens.length === 0 && typeof panel.wal_label === 'string';
  const walCorrupt = panel.wal_corrupt === true;
  const walLabel = String(panel.wal_label ?? (walCorrupt ? 'CORRUPT' : 'OK'));

  return (
    <div className="section-stack">
      {isReadoutOnly ? (
        <Helper>
          You hold the WAL Checksum readout. Read it aloud to the host. You do not press game controls.
        </Helper>
      ) : (
        <Helper>
          Confirm the full three-token order aloud before Step 1. A wrong token adds +20s and clears progress.
        </Helper>
      )}

      <section className="rollback-progress" aria-label="Rollback sequence progress">
        <div className="progress-head">
          <span className="panel-title">ROLLBACK SEQUENCE</span>
          <span className="progress-count">
            {entered.length}/{totalSteps} LOCKED
          </span>
        </div>
        <div className="seq-slots">
          {Array.from({ length: totalSteps }).map((_, index) => {
            const filled = index < entered.length;
            const tokenId = filled ? entered[index] : null;
            return (
              <div className={`seq-slot ${filled ? 'filled' : ''}`} key={index}>
                <span className="slot-step">STEP {index + 1}</span>
                <span className="slot-value">{tokenId ?? '—'}</span>
                <span className="slot-sub">{filled ? (tokenLabels[tokenId as string] ?? 'Locked in') : 'Waiting'}</span>
              </div>
            );
          })}
        </div>
      </section>

      {isReadoutOnly && (
        <section className="terminal-card" aria-label="WAL checksum readout">
          <div className="term-head">
            <span className="term-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>ROLLBACK CHECKSUM READOUT</span>
          </div>
          <div className={`wal-box ${walCorrupt ? 'corrupt' : 'ok'}`}>
            <div>
              <div className="term-label">WAL CHECKSUM</div>
              <div className="wal-caption">
                {walCorrupt ? 'Step 3 override is active' : 'Keep the Step 2 order'}
              </div>
            </div>
            <span className={`pill ${walCorrupt ? 'pill-red' : 'pill-green'}`}>{walLabel}</span>
          </div>
        </section>
      )}

      {!isReadoutOnly && (
        <div className="panel-title-row">
          <span className="panel-title">AVAILABLE TOKENS</span>
          <span className="panel-meta">Tap in order · Step {Math.min(entered.length + 1, totalSteps)} is next</span>
        </div>
      )}
      <div className="token-grid">
        {tokens.map((token) => {
          const key = `token-${token.id}`;
          const pending = pendingKey === key;
          return (
            <button
              key={token.id}
              type="button"
              className="token-btn"
              data-token={token.id}
              onClick={() => void guardTap(key, 'push_token', { token: token.id })}
              disabled={pendingKey !== null}
              aria-label={`Press token ${token.id}, ${token.label}`}
            >
              <span className="token-id">{token.id}</span>
              <span className="token-label">{token.label}</span>
              <span className="token-hint">{pending ? 'SENDING…' : 'PRESS TOKEN'}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
