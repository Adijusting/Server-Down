import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CalendarDays,
  Check,
  Copy,
  Crown,
  KeyRound,
  LoaderCircle,
  LogOut,
  Radio,
  ServerCrash,
  ShieldCheck,
  UserPlus,
  Users,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import {
  ROLE_LABELS,
  type LobbyPanel,
  type RoleState,
} from '../../shared/types';
import { normalizeSeedInput, isValidSeedInput, initials } from '../format';
import { dailySeedFor } from '../../shared/daily';
import { RoomChat, type ChatSendResult } from './RoomChat';

interface PreJoinProps {
  initialName: string;
  initialRoom: string;
  initialSeed: string;
  error: string | null;
  busy: boolean;
  onJoin: (input: { displayName: string; roomCode: string }) => Promise<void>;
  onCreate: (input: { displayName: string; seed?: string }) => Promise<void>;
}

export function PreJoinScreen({
  initialName,
  initialRoom,
  initialSeed,
  error,
  busy,
  onJoin,
  onCreate,
}: PreJoinProps) {
  const [mode, setMode] = useState<'host' | 'join'>(initialRoom ? 'join' : 'host');
  const [name, setName] = useState(initialName);
  const [room, setRoom] = useState(initialRoom);
  const [localError, setLocalError] = useState<string | null>(null);
  const [dailySelected, setDailySelected] = useState(false);
  const [seedCopied, setSeedCopied] = useState(false);
  const seedCopyTimer = useRef<number | null>(null);
  const daily = dailySeedFor();
  const shownError = localError ?? error;

  useEffect(() => {
    return () => {
      if (seedCopyTimer.current !== null) window.clearTimeout(seedCopyTimer.current);
    };
  }, []);

  const switchMode = (next: 'host' | 'join') => {
    setMode(next);
    if (next === 'join') setDailySelected(false);
    setLocalError(null);
  };

  const hostDaily = () => {
    setMode('host');
    setDailySelected(true);
    setLocalError(null);
  };

  const copyDailySeed = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(daily.seed);
      ok = true;
    } catch {
      ok = fallbackCopy(daily.seed);
    }
    if (!ok) ok = fallbackCopy(daily.seed);
    if (!ok) return;
    setSeedCopied(true);
    if (seedCopyTimer.current !== null) window.clearTimeout(seedCopyTimer.current);
    seedCopyTimer.current = window.setTimeout(() => setSeedCopied(false), 2000);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    const cleanName = name.trim();

    if ([...cleanName].length < 1 || [...cleanName].length > 20) {
      setLocalError('Enter a display name with 1–20 characters.');
      return;
    }
    if (mode === 'host') {
      await onCreate({ displayName: cleanName, seed: dailySelected ? daily.seed : initialSeed || undefined });
      return;
    }
    const cleanRoom = room.trim().toUpperCase();
    if (!/^[A-Z0-9-]{2,12}$/.test(cleanRoom)) {
      setLocalError('Room code must be 2–12 letters, numbers or hyphens.');
      return;
    }
    await onJoin({ displayName: cleanName, roomCode: cleanRoom });
  };

  return (
    <div className="screen prejoin-screen">
      <header className="prejoin-top">
        <div className="brand-mark">
          <ServerCrash size={20} strokeWidth={2.2} />
        </div>
        <div className="prejoin-top-text">
          <span className="mono-micro">INCIDENT RESPONSE SIM</span>
          <span className="prejoin-status">
            <span className="pulse-dot red" /> SYSTEM CRITICAL
          </span>
        </div>
        <span className="top-chip">CO-OP · 3–5</span>
      </header>

      <section className="hero" aria-labelledby="game-title">
        <div className="hero-kicker">
          <span className="pulse-dot amber" /> MAJOR OUTAGE IN PROGRESS
        </div>
        <h1 id="game-title" className="hero-title">
          <span className="title-server">SERVER</span>
          <span className="title-down" data-text="DOWN">
            DOWN
          </span>
        </h1>
        <p className="hero-sub">
          One office outage. One shared room. Nobody has the whole answer.
        </p>
        <div className="hero-tags" aria-label="Game facts">
          <span>
            <Users size={13} /> 3–5 players
          </span>
          <span>
            <Radio size={13} /> Talk out loud
          </span>
          <span>
            <Zap size={13} /> 5 min limit
          </span>
        </div>
      </section>

      <section className={`daily-card ${dailySelected && mode === 'host' ? 'selected' : ''}`} aria-label="Daily challenge">
        <div className="daily-top">
          <span className="daily-kicker">
            <CalendarDays size={14} aria-hidden="true" /> DAILY CHALLENGE · {daily.label} UTC
          </span>
          <span className="daily-chip">SAME FOR ALL</span>
        </div>
        <div className="daily-row">
          <div>
            <span className="mono-micro">TODAY&apos;S SEED</span>
            <strong className="daily-seed" data-testid="daily-seed">
              {daily.seed}
            </strong>
          </div>
          <button
            type="button"
            className="daily-copy"
            onClick={copyDailySeed}
            aria-label={seedCopied ? 'Daily seed copied' : 'Copy daily seed'}
            disabled={busy}
          >
            {seedCopied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            {seedCopied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <p className="daily-hint">
          Every team gets the same three puzzles today. Share your final score to compare.
        </p>
        <button
          type="button"
          className={`daily-host-btn ${dailySelected && mode === 'host' ? 'active' : ''}`}
          aria-pressed={dailySelected && mode === 'host'}
          onClick={hostDaily}
          disabled={busy}
        >
          {dailySelected && mode === 'host' ? (
            <>
              <Check size={16} aria-hidden="true" /> Today&apos;s Daily Challenge selected
            </>
          ) : (
            <>
              <Zap size={16} aria-hidden="true" /> Host Daily Challenge
            </>
          )}
        </button>
      </section>

      <form className="join-card" onSubmit={submit} noValidate>
        <div className="mode-switch" role="group" aria-label="Host or join">
          <button
            type="button"
            className={`mode-option ${mode === 'host' ? 'active' : ''}`}
            aria-pressed={mode === 'host'}
            onClick={() => switchMode('host')}
            disabled={busy}
          >
            <Crown size={18} aria-hidden="true" />
            <span>
              <strong>Host a room</strong>
              <small>Get a code to share</small>
            </span>
          </button>
          <button
            type="button"
            className={`mode-option ${mode === 'join' ? 'active' : ''}`}
            aria-pressed={mode === 'join'}
            onClick={() => switchMode('join')}
            disabled={busy}
          >
            <KeyRound size={18} aria-hidden="true" />
            <span>
              <strong>Join a room</strong>
              <small>Enter a room code</small>
            </span>
          </button>
        </div>

        <div className="card-heading">
          <div>
            <span className="eyebrow">DEPLOY TO THE INCIDENT</span>
            <h2>{mode === 'host' ? 'Host a room' : 'Join a room'}</h2>
          </div>
          <span className="no-login-chip">
            <ShieldCheck size={13} /> No login
          </span>
        </div>
        <p className="mode-hint">
          {mode === 'host'
            ? dailySelected
              ? `Create a room with today's seed ${daily.seed}. Share the code, then compare scores with other teams. You also hold the game controls as Operator.`
              : 'Create a room, then share its code with your team. You also hold the game controls as Operator.'
            : 'Enter the room code your host shared with you.'}
        </p>

        <div className="field">
          <label htmlFor="display-name">DISPLAY NAME</label>
          <div className="input-wrap">
            <Users size={18} aria-hidden="true" />
            <input
              id="display-name"
              name="display_name"
              type="text"
              autoComplete="nickname"
              autoCapitalize="words"
              maxLength={20}
              placeholder="e.g. Ada"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setLocalError(null);
              }}
              disabled={busy}
              enterKeyHint="next"
            />
          </div>
        </div>

        {mode === 'join' && (
          <div className="field">
            <label htmlFor="room-code">ROOM CODE</label>
            <div className="input-wrap">
              <KeyRound size={18} aria-hidden="true" />
              <input
                id="room-code"
                name="room_code"
                className="room-input"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                maxLength={12}
                placeholder="e.g. OPS-7K"
                value={room}
                onChange={(event) => {
                  setRoom(event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''));
                  setLocalError(null);
                }}
                disabled={busy}
                enterKeyHint="go"
              />
            </div>
            <p className="field-hint">Ask the host for the 2–12 character code.</p>
          </div>
        )}

        {shownError && (
          <div className="form-error" role="alert">
            <WifiOff size={16} aria-hidden="true" />
            <span>{shownError}</span>
          </div>
        )}

        <button className="btn btn-primary btn-join" type="submit" disabled={busy}>
          {busy ? (
            <>
              <LoaderCircle className="spin" size={19} />{' '}
              {mode === 'host' ? 'Creating room…' : 'Joining room…'}
            </>
          ) : mode === 'host' ? (
            <>
              Host Room <Crown size={19} />
            </>
          ) : (
            <>
              Join Room <ArrowRight size={19} />
            </>
          )}
        </button>
        <p className="privacy-note">
          No account. No download. Your session stays on this tab.
        </p>
      </form>

      <section className="how-strip" aria-label="How the game works">
        <div className="how-item">
          <span className="how-num">01</span>
          <span>Host or join</span>
        </div>
        <div className="how-arrow" aria-hidden="true">
          →
        </div>
        <div className="how-item">
          <span className="how-num">02</span>
          <span>Get a secret role</span>
        </div>
        <div className="how-arrow" aria-hidden="true">
          →
        </div>
        <div className="how-item">
          <span className="how-num">03</span>
          <span>Talk. Fix. Fast.</span>
        </div>
      </section>
    </div>
  );
}

interface LobbyProps {
  state: RoleState;
  connection: 'online' | 'offline' | 'connecting';
  starting: boolean;
  error: string | null;
  onStart: (seed?: string) => Promise<void>;
  onChat: (text: string) => Promise<ChatSendResult>;
  onLeave: () => Promise<void>;
}

function fallbackCopy(text: string): boolean {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function LobbyScreen({ state, connection, starting, error, onStart, onChat, onLeave }: LobbyProps) {
  const panel = state.panel as LobbyPanel;
  const me = state.players.find((player) => player.is_you);
  const isHost = Boolean(me?.is_host);
  const connectedCount = panel.connected_count;
  const maxPlayers = panel.max_players;
  const minPlayers = panel.min_players;
  const hostPlayer = state.players.find((player) => player.is_host);
  const emptySlots = Math.max(0, maxPlayers - state.players.length);

  const [seedDraft, setSeedDraft] = useState(
    panel.mode === 'tournament' && typeof panel.seed === 'string' ? panel.seed : '',
  );
  const [seedError, setSeedError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const copyTimer = useRef<number | null>(null);

  // A new lobby (for example after Play Again) resets the draft; ordinary polls do not.
  useEffect(() => {
    setSeedDraft(panel.mode === 'tournament' && typeof panel.seed === 'string' ? panel.seed : '');
    setSeedError(null);
  }, [state.room_code, panel.mode]);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const normalizedDraft = normalizeSeedInput(seedDraft);
  const draftIsValid = normalizedDraft.length > 0 && isValidSeedInput(normalizedDraft);
  const existingTournamentSeed =
    panel.mode === 'tournament' && typeof panel.seed === 'string' ? panel.seed : '';
  const effectiveSeed = draftIsValid ? normalizedDraft : existingTournamentSeed;

  const inviteLink = (() => {
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('room', state.room_code);
    if (effectiveSeed) url.searchParams.set('seed', effectiveSeed);
    url.hash = '';
    return url.toString();
  })();

  const copyInvite = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(inviteLink);
      ok = true;
    } catch {
      ok = fallbackCopy(inviteLink);
    }
    if (!ok) ok = fallbackCopy(inviteLink);
    if (ok) {
      setCopied(true);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const start = async () => {
    setSeedError(null);
    if (normalizedDraft.length > 0 && !draftIsValid) {
      setSeedError('Seed must be 2–24 characters (A–Z, 0–9, - or _).');
      return;
    }
    const passSeed = draftIsValid ? normalizedDraft : existingTournamentSeed || undefined;
    await onStart(passSeed);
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
    <div className="screen lobby-screen">
      <header className="lobby-head">
        <div className="lobby-brand">
          <span className="brand-mark small">
            <ServerCrash size={17} />
          </span>
          <span>
            <strong>SERVER DOWN</strong>
            <small>INCIDENT LOBBY</small>
          </span>
        </div>
        <span className={`conn-pill ${connection === 'online' ? 'online' : 'offline'}`}>
          {connection === 'online' ? <Wifi size={12} /> : <WifiOff size={12} />}
          {connection === 'online' ? 'LIVE' : 'SYNCING'}
        </span>
      </header>

      <section className="room-card" aria-label="Room code">
        <div className="room-card-top">
          <span className="eyebrow">YOUR INCIDENT ROOM</span>
          <span className="mode-chip">
            {panel.mode === 'tournament' ? 'TOURNAMENT' : 'QUICK PLAY'}
          </span>
        </div>
        <div className="room-code-value" data-testid="room-code">
          {state.room_code}
        </div>
        <p className="room-card-hint">Share this code. Every player joins on their own phone.</p>
        <button type="button" className="btn btn-copy" onClick={copyInvite}>
          {copied ? <Check size={18} /> : <Copy size={18} />}
          {copied ? 'Invite Link Copied' : 'Copy Invite Link'}
        </button>
        <p className="invite-url" title={inviteLink}>
          {inviteLink.replace(/^https?:\/\//, '')}
        </p>
      </section>

      <section className="card squad-card" aria-label="Squad">
        <div className="section-head">
          <div className="section-title">
            <Users size={18} aria-hidden="true" />
            <h2>Squad</h2>
          </div>
          <span className={`count-badge ${connectedCount >= minPlayers ? 'ready' : ''}`}>
            {connectedCount}/{maxPlayers} online
          </span>
        </div>

        <ul className="squad-list">
          {state.players.map((player, index) => (
            <li className={`squad-row ${player.connected ? '' : 'offline'}`} key={`${player.display_name}-${index}`}>
              <span className={`presence-dot ${player.connected ? 'online' : 'offline'}`} aria-label={player.connected ? 'Connected' : 'Disconnected'} />
              <span className="avatar">{initials(player.display_name)}</span>
              <span className="squad-name">
                {player.display_name}
                {player.is_you && <em>(You)</em>}
              </span>
              {player.is_host && (
                <span className="host-chip">
                  <Crown size={11} /> HOST
                </span>
              )}
              {!player.connected && <span className="offline-chip">AWAY</span>}
            </li>
          ))}
          {Array.from({ length: emptySlots }).map((_, index) => (
            <li className="squad-row empty" key={`empty-${index}`}>
              <span className="presence-dot waiting" />
              <span className="avatar empty-avatar">
                <UserPlus size={15} />
              </span>
              <span className="squad-name">Open slot</span>
              <span className="waiting-text">Waiting…</span>
            </li>
          ))}
        </ul>

        <div className="squad-foot">
          {connectedCount >= minPlayers ? (
            <>
              <ShieldCheck size={15} /> Squad ready. {minPlayers}–{maxPlayers} players can start.
            </>
          ) : (
            <>
              <Radio size={15} /> Need {minPlayers - connectedCount} more connected player
              {minPlayers - connectedCount === 1 ? '' : 's'} to start.
            </>
          )}
        </div>
      </section>

      {isHost ? (
        <section className="card host-card">
          <div className="section-head">
            <div className="section-title">
              <Crown size={18} aria-hidden="true" />
              <h2>Host controls</h2>
            </div>
            <span className="you-chip">You host</span>
          </div>

          <div className="field compact-field">
            <label htmlFor="tournament-seed">
              TOURNAMENT SEED <span className="optional">OPTIONAL</span>
            </label>
            <div className="input-wrap">
              <Zap size={17} aria-hidden="true" />
              <input
                id="tournament-seed"
                name="tournament_seed"
                className="room-input seed-input"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                maxLength={24}
                placeholder="Leave blank for Quick Play"
                value={seedDraft}
                onChange={(event) => {
                  setSeedDraft(event.target.value.toUpperCase());
                  setSeedError(null);
                }}
                disabled={starting}
              />
            </div>
            <p className="field-hint">
              Teams that enter the same seed get identical puzzles and a fair race.
            </p>
          </div>

          {(seedError || error) && (
            <div className="form-error" role="alert">
              <WifiOff size={16} aria-hidden="true" />
              <span>{seedError ?? error}</span>
            </div>
          )}

          <button
            type="button"
            className="btn btn-primary btn-start"
            onClick={start}
            disabled={!panel.can_start || starting}
          >
            {starting ? (
              <>
                <LoaderCircle className="spin" size={19} /> Starting outage…
              </>
            ) : (
              <>
                <Zap size={19} fill="currentColor" /> Start Outage
              </>
            )}
          </button>
          {!panel.can_start && (
            <p className="start-hint">
              {state.players.some((p) => p.is_you && !p.connected)
                ? 'Reconnecting…'
                : `Start unlocks when ${minPlayers}–${maxPlayers} players are connected.`}
            </p>
          )}
        </section>
      ) : (
        <section className="card waiting-card">
          <span className="pulse-ring" aria-hidden="true" />
          <div>
            <h2>Waiting for the host</h2>
            <p>
              {hostPlayer ? `${hostPlayer.display_name} will start the outage.` : 'The host will start the outage.'}{' '}
              Keep this screen open.
            </p>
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

// Keeps role labels available if a future lobby preview shows assigned roles.
export const lobbyRoleLabel = (role: keyof typeof ROLE_LABELS): string => ROLE_LABELS[role];
