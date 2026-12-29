import {
  Activity,
  CircleCheck,
  Megaphone,
  Radar,
  TriangleAlert,
  WifiOff,
} from 'lucide-react';
import type { RoleState } from '../../shared/types';

function ReadAloud({ children }: { children: React.ReactNode }) {
  return (
    <div className="callout cyan">
      <Megaphone size={18} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

function TerminalHead({ title, icon }: { title: string; icon?: 'activity' | 'radar' }) {
  return (
    <div className="term-head">
      <span className="term-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span>{title}</span>
      {icon === 'activity' && <Activity size={15} aria-hidden="true" />}
      {icon === 'radar' && <Radar size={15} aria-hidden="true" />}
    </div>
  );
}

export function DiagnosticsView({ state }: { state: RoleState }) {
  const panel = state.panel;

  if (state.stage === 1) {
    const errorCode = String(panel.error_code ?? 'ERR-????');
    const statusLabel = String(panel.status_label ?? 'SERVICE OFFLINE');
    const service = String(panel.service ?? 'Unknown service');
    return (
      <div className="section-stack">
        <section className="terminal-card danger" aria-label="Breaker fault readout">
          <TerminalHead title="BREAKER FAULT READOUT" icon="activity" />
          <div className="term-label">ERROR CODE</div>
          <div className="mega-code">{errorCode}</div>
          <div className="diag-status-row">
            <span className="pill pill-red">
              <WifiOff size={13} aria-hidden="true" /> {statusLabel}
            </span>
          </div>
          <div className="term-divider" />
          <div className="term-label">AFFECTED SERVICE</div>
          <div className="service-value">{service}</div>
        </section>
        <ReadAloud>
          Read the error code and service to Manual. Ask{' '}
          {state.players.length === 5 ? 'Console Op' : 'the host (Operator)'} which LED is blinking.
        </ReadAloud>
      </div>
    );
  }

  if (state.stage === 2) {
    const profileCode = String(panel.incident_profile ?? 'INCIDENT');
    const profileLabel = String(panel.profile_label ?? profileCode);
    const replication = String(panel.replication_status ?? 'GREEN');
    const modeHolder = state.players.length === 5 ? 'Console Op' : 'Operator';
    return (
      <div className="section-stack">
        <section className="terminal-card warn" aria-label="Firewall incident readout">
          <TerminalHead title="FIREWALL INCIDENT READOUT" icon="radar" />
          <div className="term-label">INCIDENT PROFILE</div>
          <div className="mega-profile">{profileLabel}</div>
          <div className="profile-code">{profileCode}</div>
          <div className="term-divider" />
          <div className="repl-block">
            <div>
              <div className="term-label">REPLICATION STATUS</div>
              <div className="repl-caption">Controls the PostgreSQL override</div>
            </div>
            <span className={`pill ${replication === 'AMBER' ? 'pill-amber' : 'pill-green'}`}>
              {replication === 'AMBER' ? (
                <TriangleAlert size={13} aria-hidden="true" />
              ) : (
                <CircleCheck size={13} aria-hidden="true" />
              )}
              {replication}
            </span>
          </div>
        </section>
        <ReadAloud>
          Read the incident profile and replication status to Manual. Ask {modeHolder} for Panel Mode.
        </ReadAloud>
      </div>
    );
  }

  const tier = String(panel.cluster_tier ?? 'UNKNOWN');
  const shard = String(panel.shard_prefix ?? 'UNKNOWN');
  const five = state.players.length === 5;
  const showsWal = panel.wal_label !== undefined || panel.wal_corrupt !== undefined;
  const walCorrupt = panel.wal_corrupt === true;
  const walLabel = String(panel.wal_label ?? (walCorrupt ? 'CORRUPT' : 'OK'));
  return (
    <div className="section-stack">
      <section className="terminal-card" aria-label="Rollback target readout">
        <TerminalHead title="ROLLBACK TARGET READOUT" icon="radar" />
        <div className="diag-split">
          <div className="diag-stat">
            <div className="term-label">CLUSTER TIER</div>
            <div className="mega-small">{tier}</div>
          </div>
          <div className="diag-stat">
            <div className="term-label">SHARD PREFIX</div>
            <div className="mega-small cyan">{shard}</div>
          </div>
        </div>
        {showsWal && (
          <div className={`wal-box ${walCorrupt ? 'corrupt' : 'ok'}`}>
            <div>
              <div className="term-label">WAL CHECKSUM</div>
              <div className="wal-caption">
                {walCorrupt ? 'Step 3 override is active' : 'Keep the Step 2 order'}
              </div>
            </div>
            <span className={`pill ${walCorrupt ? 'pill-red' : 'pill-green'}`}>
              {walCorrupt ? (
                <TriangleAlert size={13} aria-hidden="true" />
              ) : (
                <CircleCheck size={13} aria-hidden="true" />
              )}
              {walLabel}
            </span>
          </div>
        )}
      </section>
      <ReadAloud>
        {five
          ? 'Read the cluster tier and shard prefix aloud to Manual. Ask Console Op for the WAL status.'
          : 'Read the cluster tier, shard prefix and WAL status aloud, one at a time, to both Manual readers.'}
      </ReadAloud>
    </div>
  );
}
