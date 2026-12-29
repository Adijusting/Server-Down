import { useState } from 'react';
import {
  Clock3,
  Crown,
  LoaderCircle,
  LogOut,
  RotateCcw,
  ScrollText,
  ShieldCheck,
  Siren,
  TriangleAlert,
  Zap,
} from 'lucide-react';
import {
  ROLE_LABELS,
  type RoleState,
} from '../../shared/types';
import { formatClock, isValidSeedInput, normalizeSeedInput } from '../format';
import { RoomChat, type ChatSendResult } from './RoomChat';

interface DebriefScreenProps {
  state: RoleState;
  starting: boolean;
  error: string | null;
  onPlayAgain: (seed?: string) => Promise<void>;
  onChat: (text: string) => Promise<ChatSendResult>;
  onLeave: () => Promise<void>;
}

export function DebriefScreen({ state, starting, error, onPlayAgain, onChat, onLeave }: DebriefScreenProps) {
  const game = state.game_over;
  const [seedDraft, setSeedDraft] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  if (!game) return null;

  const won = game.outcome === 'won';
  const me = state.players.find((player) => player.is_you);
  const isHost = Boolean(me?.is_host);
  const hostName = state.players.find((player) => player.is_host)?.display_name ?? 'the host';
  const shownError = localError ?? error;

  const playAgain = async () => {
    setLocalError(null);
    const clean = normalizeSeedInput(seedDraft);
    if (clean && !isValidSeedInput(clean)) {
      setLocalError('Seed must be 2–24 characters (A–Z, 0–9, - or _).');
      return;
    }
    await onPlayAgain(clean || undefined);
  };

  const leave = async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      await onLeave();
    } finally {
      setLeaving(false);
    }
  };

  return (
    <div className="screen debrief-screen">
      <header className="debrief-head">
        <div className="lobby-brand">
          <span className="brand-mark small">
            <ScrollText size={17} />
          </span>
          <span>
            <strong>INCIDENT DEBRIEF</strong>
            <small>ROOM {state.room_code}</small>
          </span>
        </div>
        <span className={`outcome-chip ${won ? 'won' : 'failed'}`}>{won ? 'RESOLVED' : 'FAILED'}</span>
      </header>

      <section className={`debrief-hero ${won ? 'won' : 'failed'}`} aria-label="Final results">
        <div className="debrief-icon" aria-hidden="true">
          {won ? <ShieldCheck size={36} strokeWidth={2.1} /> : <Siren size={36} strokeWidth={2.1} />}
        </div>
        <div className="debrief-eyebrow">{won ? 'INCIDENT CLOSED' : 'INCIDENT ESCALATED'}</div>
        <h1>{won ? 'OUTAGE RESOLVED' : 'SYSTEM MELTDOWN'}</h1>
        <p className="debrief-reason">{game.reason}</p>

        <div className="debrief-scores">
          <div className="score-mini">
            <span className="score-label">
              <Clock3 size={12} aria-hidden="true" /> RAW TIME
            </span>
            <strong>{formatClock(game.finished_elapsed_sec)}</strong>
            <small>Frozen by server</small>
          </div>
          <div className="score-mini">
            <span className="score-label">
              <TriangleAlert size={12} aria-hidden="true" /> PENALTIES
            </span>
            <strong className={game.penalty_sec > 0 ? 'has-penalty' : ''}>+{game.penalty_sec}s</strong>
            <small>
              {game.mistakes} of {state.max_mistakes} strikes
            </small>
          </div>
        </div>

        <div className="score-final">
          <span className="score-label">FINAL SCORE · LOWER IS FASTER</span>
          <strong>{formatClock(game.effective_time_sec)}</strong>
          <small>Raw time + penalty seconds</small>
        </div>

        <div className="debrief-meta">
          <span className="meta-chip">
            <Zap size={12} aria-hidden="true" /> {game.mode === 'tournament' ? 'TOURNAMENT' : 'QUICK PLAY'}
          </span>
          <span className="meta-chip mono">SEED {game.seed}</span>
        </div>
      </section>

      <section className="card log-card" aria-label="Incident debrief log">
        <div className="section-head">
          <div className="section-title">
            <ScrollText size={18} aria-hidden="true" />
            <h2>Incident Debrief Log</h2>
          </div>
          <span className="count-badge">{game.audit_log.length} events</span>
        </div>
        <div className="log-legend">
          <span>
            <i className="legend-dot accepted" /> Accepted move
          </span>
          <span>
            <i className="legend-dot rejected" /> Penalty / failure
          </span>
        </div>
        <div className="debrief-log" tabIndex={0} aria-label="Scrollable list of incident events">
          {game.audit_log.map((event, index) => {
            const roleLabel = event.role === 'system' ? 'System' : ROLE_LABELS[event.role];
            return (
              <div
                className={`log-row ${event.accepted ? 'accepted' : 'rejected'}`}
                key={`${event.timestamp_sec}-${event.stage}-${event.op}-${index}`}
              >
                <span className="log-time">{formatClock(event.timestamp_sec)}</span>
                <div className="log-body">
                  <div className="log-meta">
                    <span className="log-stage">STAGE {event.stage}</span>
                    <span className="log-role">{roleLabel}</span>
                    {!event.accepted && (
                      <span className="log-penalty">{event.op === 'timeout' ? 'TIME' : '+20s'}</span>
                    )}
                  </div>
                  <p>{event.detail}</p>
                </div>
              </div>
            );
          })}
          {game.audit_log.length === 0 && <p className="manual-empty">No events were recorded.</p>}
        </div>
      </section>

      {isHost ? (
        <section className="card again-card">
          <div className="section-head">
            <div className="section-title">
              <RotateCcw size={18} aria-hidden="true" />
              <h2>Run it back?</h2>
            </div>
            <span className="you-chip">
              <Crown size={11} /> Host
            </span>
          </div>
          <div className="field compact-field">
            <label htmlFor="again-seed">
              NEW TOURNAMENT SEED <span className="optional">OPTIONAL</span>
            </label>
            <div className="input-wrap">
              <Zap size={17} aria-hidden="true" />
              <input
                id="again-seed"
                name="new_seed"
                className="room-input seed-input"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                maxLength={24}
                placeholder="Blank = fresh Quick Play"
                value={seedDraft}
                onChange={(event) => {
                  setSeedDraft(event.target.value.toUpperCase());
                  setLocalError(null);
                }}
                disabled={starting}
              />
            </div>
            <p className="field-hint">
              Blank gives everyone a new random outage. A shared seed replays the same three puzzles for every team.
            </p>
          </div>
          {shownError && (
            <div className="form-error" role="alert">
              <TriangleAlert size={16} aria-hidden="true" />
              <span>{shownError}</span>
            </div>
          )}
          <button type="button" className="btn btn-primary btn-start" onClick={playAgain} disabled={starting}>
            {starting ? (
              <>
                <LoaderCircle className="spin" size={19} /> Resetting room…
              </>
            ) : (
              <>
                <RotateCcw size={19} /> Play Again
              </>
            )}
          </button>
        </section>
      ) : (
        <section className="card waiting-card">
          <span className="pulse-ring" aria-hidden="true" />
          <div>
            <h2>Waiting for {hostName}</h2>
            <p>The host can start another outage for everyone still in the room.</p>
          </div>
        </section>
      )}

      <button type="button" className="btn btn-leave" onClick={leave} disabled={leaving}>
        <LogOut size={17} /> {leaving ? 'Leaving…' : 'Leave Room'}
      </button>
      <RoomChat roomCode={state.room_code} messages={state.chat} onSend={onChat} />
    </div>
  );
}
