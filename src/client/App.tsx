import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CircleAlert,
  LoaderCircle,
  LogOut,
  TriangleAlert,
} from 'lucide-react';
import {
  POLL_INTERVAL_MS,
  type ApiResponse,
  type RoleState,
} from '../shared/types';
import {
  createRoomRequest,
  fetchRoleState,
  joinRoomRequest,
  postIntent,
} from './api';
import {
  playError,
  playLose,
  playPenalty,
  playSolve,
  playTap,
  playWin,
  unlockAudio,
  vibrateLose,
  vibratePenalty,
  vibrateSolve,
  vibrateTap,
  vibrateWin,
} from './audio';
import { DebriefScreen } from './components/DebriefScreen';
import { GameScreen } from './components/GameScreen';
import { LobbyScreen, PreJoinScreen } from './components/LobbyScreen';
import type { ChatSendResult } from './components/RoomChat';
import { normalizeSeedInput } from './format';
import { useServerClock } from './useServerClock';

const SESSION_KEY = 'server-down-session-v1';
const NAME_KEY = 'server-down-name-v1';

interface StoredSession {
  room_code: string;
  player_token: string;
  display_name: string;
}

interface Prefill {
  name: string;
  room: string;
  seed: string;
}

interface Notice {
  id: number;
  message: string;
  kind: 'error' | 'info';
}

interface PenaltyToastState {
  id: number;
  reason: string;
}

function readStoredSession(): StoredSession | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (
      typeof parsed.room_code === 'string' &&
      /^[A-Z0-9-]{2,12}$/.test(parsed.room_code) &&
      typeof parsed.player_token === 'string' &&
      parsed.player_token.length >= 16 &&
      typeof parsed.display_name === 'string'
    ) {
      return {
        room_code: parsed.room_code,
        player_token: parsed.player_token,
        display_name: parsed.display_name,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredSession(session: StoredSession | null): void {
  try {
    if (session) window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // The in-memory session still works for this page load.
  }
}

function readLastName(): string {
  try {
    return window.localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

function writeLastName(name: string): void {
  try {
    window.localStorage.setItem(NAME_KEY, name);
  } catch {
    // Optional convenience only.
  }
}

function readInviteFromUrl(): Prefill {
  const params = new URLSearchParams(window.location.search);
  const rawRoom = (params.get('room') ?? '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const room = /^[A-Z0-9-]{2,12}$/.test(rawRoom) ? rawRoom : '';
  const seed = (params.get('seed') ?? '').trim().toUpperCase().slice(0, 24);
  const saved = readStoredSession();
  const savedMatches = saved && (!room || saved.room_code === room);
  const name = savedMatches ? saved.display_name : readLastName();
  return { name, room, seed };
}

function initialBootState(): { session: StoredSession | null; prefill: Prefill } {
  const prefill = readInviteFromUrl();
  const saved = readStoredSession();
  const urlRoom = prefill.room;
  // A token only reattaches to its own room. Opening a different invite starts fresh.
  const session = saved && (!urlRoom || saved.room_code === urlRoom) ? saved : null;
  return { session, prefill };
}

const BOOT = initialBootState();

export default function App() {
  const [session, setSession] = useState<StoredSession | null>(BOOT.session);
  const [prefill, setPrefill] = useState<Prefill>(BOOT.prefill);
  const [state, setState] = useState<RoleState | null>(null);
  const [connection, setConnection] = useState<'online' | 'offline' | 'connecting'>('connecting');
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [startBusy, setStartBusy] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [penaltyToast, setPenaltyToast] = useState<PenaltyToastState | null>(null);

  const stateRef = useRef<RoleState | null>(null);
  const firstSyncRef = useRef(true);
  const applyStateRef = useRef<(incoming: RoleState) => void>(() => undefined);
  const penaltyTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const noticeIdRef = useRef(0);
  const penaltyIdRef = useRef(0);

  const clockSec = useServerClock(state);

  const showNotice = useCallback((message: string, kind: 'error' | 'info' = 'error') => {
    noticeIdRef.current += 1;
    setNotice({ id: noticeIdRef.current, message, kind });
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 3600);
  }, []);

  const showPenalty = useCallback((reason: string) => {
    penaltyIdRef.current += 1;
    setPenaltyToast({ id: penaltyIdRef.current, reason });
    if (penaltyTimerRef.current !== null) window.clearTimeout(penaltyTimerRef.current);
    penaltyTimerRef.current = window.setTimeout(() => setPenaltyToast(null), 3500);
  }, []);

  const applyState = useCallback(
    (incoming: RoleState) => {
      const prev = stateRef.current;
      if (!firstSyncRef.current && prev) {
        const newPenalty =
          incoming.status !== 'lobby' &&
          incoming.latest_penalty !== null &&
          incoming.latest_penalty.id !== prev.latest_penalty?.id;

        if (prev.status === 'active' && newPenalty && incoming.latest_penalty) {
          playPenalty();
          vibratePenalty();
          showPenalty(incoming.latest_penalty.reason);
        }

        if (incoming.status === 'won' && prev.status !== 'won') {
          playWin();
          vibrateWin();
        } else if (
          prev.status === 'active' &&
          incoming.status === 'active' &&
          incoming.stage > prev.stage
        ) {
          playSolve();
          vibrateSolve();
        } else if (incoming.status === 'failed' && prev.status === 'active' && !newPenalty) {
          playLose();
          vibrateLose();
        }
      }

      stateRef.current = incoming;
      firstSyncRef.current = false;
      setState(incoming);
    },
    [showPenalty],
  );
  applyStateRef.current = applyState;

  // Unlock Web Audio on the first user gesture.
  useEffect(() => {
    let done = false;
    const unlock = () => {
      if (done) return;
      done = true;
      unlockAudio();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (penaltyTimerRef.current !== null) window.clearTimeout(penaltyTimerRef.current);
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  // Poll the server every 750ms while in a room. Also re-sync as soon as a locked
  // phone becomes visible or the network comes back.
  useEffect(() => {
    if (!session) return;
    const current = session;
    let cancelled = false;
    let inFlight = false;
    setConnection('connecting');

    const poll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      const response = await fetchRoleState(current.room_code, current.player_token);
      if (cancelled) return;
      inFlight = false;

      if (response.ok && response.state) {
        setConnection('online');
        applyStateRef.current(response.state);
        return;
      }

      if (!response.ok) {
        const code = response.error.code;
        if (code === 'SESSION_INVALID' || code === 'ROOM_NOT_FOUND') {
          firstSyncRef.current = true;
          stateRef.current = null;
          setState(null);
          setSession(null);
          writeStoredSession(null);
          setPrefill({
            name: current.display_name,
            room: current.room_code,
            seed: readInviteFromUrl().seed,
          });
          setJoinError(
            code === 'ROOM_NOT_FOUND'
              ? 'That room no longer exists. Check the code and try again.'
              : 'Your session expired. Join the room again.',
          );
          setConnection('offline');
          return;
        }
      }
      setConnection('offline');
    };

    void poll();
    const timer = window.setInterval(() => void poll(), POLL_INTERVAL_MS);
    const resync = () => {
      if (document.visibilityState === 'visible') void poll();
    };
    const online = () => void poll();
    document.addEventListener('visibilitychange', resync);
    window.addEventListener('online', online);
    window.addEventListener('focus', online);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', resync);
      window.removeEventListener('online', online);
      window.removeEventListener('focus', online);
    };
  }, [session?.room_code, session?.player_token]);

  const completeJoin = useCallback(
    (params: { displayName: string; playerToken: string; state: RoleState; seed?: string }) => {
      const { displayName, playerToken, state: joinedState, seed } = params;
      const nextSession: StoredSession = {
        room_code: joinedState.room_code,
        player_token: playerToken,
        display_name: displayName,
      };
      writeStoredSession(nextSession);
      writeLastName(displayName);
      firstSyncRef.current = true;
      stateRef.current = null;
      applyState(joinedState);
      setConnection('online');
      setSession(nextSession);
      setJoinBusy(false);

      const url = new URL(window.location.href);
      url.search = '';
      url.searchParams.set('room', nextSession.room_code);
      const mode = joinedState.panel.mode;
      if (mode === 'tournament') {
        const roomSeed =
          typeof joinedState.panel.seed === 'string' ? joinedState.panel.seed : seed;
        if (roomSeed) url.searchParams.set('seed', normalizeSeedInput(roomSeed));
      }
      url.hash = '';
      window.history.replaceState(null, '', url.toString());
    },
    [applyState],
  );

  const handleJoin = useCallback(
    async (input: { displayName: string; roomCode: string }) => {
      setJoinBusy(true);
      setJoinError(null);
      playTap();
      vibrateTap();
      const result = await joinRoomRequest(input);
      if (!result.ok) {
        setJoinError(result.message);
        playError();
        setJoinBusy(false);
        return;
      }
      completeJoin({
        displayName: input.displayName,
        playerToken: result.playerToken,
        state: result.state,
      });
    },
    [completeJoin],
  );

  const handleCreate = useCallback(
    async (input: { displayName: string; seed?: string }) => {
      setJoinBusy(true);
      setJoinError(null);
      playTap();
      vibrateTap();
      const result = await createRoomRequest(input);
      if (!result.ok) {
        setJoinError(result.message);
        playError();
        setJoinBusy(false);
        return;
      }
      completeJoin({
        displayName: input.displayName,
        playerToken: result.playerToken,
        state: result.state,
        seed: input.seed,
      });
    },
    [completeJoin],
  );

  const handleStart = useCallback(
    async (seed?: string) => {
      if (!session) return;
      setStartBusy(true);
      setStartError(null);
      playTap();
      vibrateTap();
      const response = await postIntent({
        intent: 'startGame',
        room_code: session.room_code,
        player_token: session.player_token,
        ...(seed ? { seed: normalizeSeedInput(seed) } : {}),
      });
      setStartBusy(false);

      if (response.ok && response.state) {
        if (response.state.status === 'active') {
          setConnection('online');
          applyStateRef.current(response.state);
        }
        const url = new URL(window.location.href);
        url.search = '';
        url.searchParams.set('room', session.room_code);
        if (seed) url.searchParams.set('seed', normalizeSeedInput(seed));
        url.hash = '';
        window.history.replaceState(null, '', url.toString());
        return;
      }
      const message = response.ok ? 'Could not start the outage. Try again.' : response.error.message;
      setStartError(message);
      if (!response.ok && response.error.code === 'NETWORK_ERROR') setConnection('offline');
      playError();
    },
    [session],
  );

  const handleAction = useCallback(
    async (op: string, payload: Record<string, unknown>) => {
      if (!session) return;
      const response: ApiResponse = await postIntent({
        intent: 'submitAction',
        room_code: session.room_code,
        player_token: session.player_token,
        op,
        payload,
      });
      if (response.ok && response.state) {
        setConnection('online');
        applyStateRef.current(response.state);
        return;
      }
      if (response.ok) return;
      if (response.error.code === 'NETWORK_ERROR') setConnection('offline');
      showNotice(response.error.message);
      playError();
    },
    [session, showNotice],
  );

  const handleChat = useCallback(
    async (text: string): Promise<ChatSendResult> => {
      if (!session) return { ok: false, message: 'You are not in a room.' };
      const response = await postIntent({
        intent: 'sendChat',
        room_code: session.room_code,
        player_token: session.player_token,
        text,
      });
      if (response.ok && response.state) {
        setConnection('online');
        applyStateRef.current(response.state);
        return { ok: true };
      }
      if (!response.ok && response.error.code === 'NETWORK_ERROR') setConnection('offline');
      return {
        ok: false,
        message: response.ok ? 'Could not send the message. Try again.' : response.error.message,
      };
    },
    [session],
  );

  const handleLeave = useCallback(async () => {
    if (!session) return;
    const leaving = session;
    setStartError(null);
    setStartBusy(false);
    const response = await postIntent({
      intent: 'leave',
      room_code: leaving.room_code,
      player_token: leaving.player_token,
    });
    if (!response.ok && response.error.code !== 'SESSION_INVALID' && response.error.code !== 'ROOM_NOT_FOUND') {
      showNotice(response.error.message);
    }

    firstSyncRef.current = true;
    stateRef.current = null;
    setState(null);
    setSession(null);
    writeStoredSession(null);
    setConnection('connecting');
    setPenaltyToast(null);
    setNotice(null);
    setJoinError(null);
    setPrefill({ name: leaving.display_name, room: '', seed: '' });

    window.history.replaceState(null, '', window.location.pathname);
  }, [session, showNotice]);

  return (
    <div className="app-frame">
      {!session && (
        <PreJoinScreen
          key={`${prefill.room}|${prefill.seed}|${prefill.name}`}
          initialName={prefill.name}
          initialRoom={prefill.room}
          initialSeed={prefill.seed}
          error={joinError}
          busy={joinBusy}
          onJoin={handleJoin}
          onCreate={handleCreate}
        />
      )}

      {session && !state && (
        <div className="screen boot-screen">
          <div className="boot-orb" aria-hidden="true">
            <LoaderCircle className="spin" size={34} />
          </div>
          <div className="boot-kicker">SERVER DOWN · INCIDENT LINK</div>
          <h1>{connection === 'offline' ? 'Connection lost' : 'Reconnecting'}</h1>
          <p>
            {connection === 'offline'
              ? 'Cannot reach the server. Retrying automatically…'
              : `Reattaching your phone to room ${session.room_code}…`}
          </p>
          <button type="button" className="btn btn-leave boot-leave" onClick={handleLeave}>
            <LogOut size={17} /> Leave Room
          </button>
        </div>
      )}

      {session && state && state.status === 'lobby' && (
        <LobbyScreen
          state={state}
          connection={connection}
          starting={startBusy}
          error={startError}
          onStart={handleStart}
          onChat={handleChat}
          onLeave={handleLeave}
        />
      )}

      {session && state && state.status === 'active' && (
        <GameScreen
          state={state}
          connection={connection}
          clockSec={clockSec}
          onAction={handleAction}
          onChat={handleChat}
        />
      )}

      {session && state && (state.status === 'won' || state.status === 'failed') && (
        <DebriefScreen
          state={state}
          starting={startBusy}
          error={startError}
          onPlayAgain={handleStart}
          onChat={handleChat}
          onLeave={handleLeave}
        />
      )}

      {penaltyToast && (
        <div className="penalty-toast" role="alert" key={penaltyToast.id}>
          <TriangleAlert size={21} aria-hidden="true" />
          <span>+20s PENALTY — {penaltyToast.reason}</span>
        </div>
      )}

      {notice && (
        <div className={`notice-toast ${notice.kind}`} role="status" key={notice.id}>
          <CircleAlert size={18} aria-hidden="true" />
          <span>{notice.message}</span>
        </div>
      )}
    </div>
  );
}

