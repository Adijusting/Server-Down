import {
  Activity,
  BookOpenText,
  SlidersHorizontal,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import {
  PUZZLE_TITLES,
  ROLE_LABELS,
  type Role,
  type RoleState,
} from '../../shared/types';
import type { ActionHandler } from '../useTapGuard';
import { SharedHeader } from './SharedHeader';
import { DiagnosticsView } from './DiagnosticsView';
import { ManualView } from './ManualView';
import { OperatorView } from './OperatorView';
import { RoomChat, type ChatSendResult } from './RoomChat';

interface GameScreenProps {
  state: RoleState;
  connection: 'online' | 'offline' | 'connecting';
  clockSec: number;
  onAction: ActionHandler;
  onChat: (text: string) => Promise<ChatSendResult>;
}

const ROLE_ICONS: Record<Role, LucideIcon> = {
  operator: Wrench,
  operator_console: SlidersHorizontal,
  diagnostics: Activity,
  manual: BookOpenText,
  manual_a: BookOpenText,
  manual_b: BookOpenText,
};

function roleTip(role: Role, stage: number, playerCount: number): string {
  const five = playerCount === 5;
  if (stage === 1) {
    if (role === 'operator') {
      return five
        ? 'You are the host and the only one who taps. Ask Diagnostics for the error code, Console Op for the blinking LED, and Manual for the matching wire. Then cut it.'
        : 'You are the host and the only one who taps. Ask Diagnostics for the error code and Manual for the matching wire. Then cut it.';
    }
    if (role === 'operator_console') {
      return 'You hold the LED readout. Tell the host which LED is blinking. You do not tap game controls.';
    }
    if (role === 'diagnostics') {
      return 'Read the error code and affected service aloud. Manual turns them into one wire for the host.';
    }
    if (role === 'manual_a') {
      return 'Part A holds the first 5 rules. Match the error code and blinking LED, then tell the host the wire.';
    }
    if (role === 'manual_b') {
      return 'Part B holds the last 4 rules. If the pair is not on your screen, ask Manual Part A.';
    }
    return 'Match the error code and blinking LED to one rule. Tell the host the wire color and pattern.';
  }
  if (stage === 2) {
    if (role === 'operator') {
      return five
        ? 'You are the host and the only one who taps. Ask Console Op for Panel Mode, Diagnostics for the incident, and Manual for the port rules. Toggle the ports, then press Apply.'
        : 'You are the host and the only one who taps. Toggle the ports as Manual and Diagnostics call them. Press Apply only when the port states match the rules.';
    }
    if (role === 'operator_console') {
      return 'Read Panel Mode aloud to the host. You can watch the ports, but you cannot change them.';
    }
    if (role === 'diagnostics') {
      return 'Read the incident profile and replication status aloud. Manual has the base rules.';
    }
    if (role === 'manual_a') {
      return 'Part A holds the base rules. Use the profile tab, then read each port state to the host.';
    }
    if (role === 'manual_b') {
      return 'Part B holds the overrides only. Read both amber rules aloud; they apply after the base rules.';
    }
    return 'Use the profile tab and the amber overrides. Apply overrides after the base row, then read every port to the host.';
  }
  if (role === 'operator') {
    return five
      ? 'You are the host and the only one who taps. Ask Diagnostics for the tier and shard, Console Op for the WAL status, and Manual for the token order. Then press the three tokens.'
      : 'You are the host and the only one who taps. Enter the three tokens in the exact order that Manual and Diagnostics call out.';
  }
  if (role === 'operator_console') {
    return 'Read the WAL status aloud to the host. You do not press game controls.';
  }
  if (role === 'diagnostics') {
    return five
      ? 'Read the cluster tier and shard prefix aloud. Console Op has the WAL status.'
      : 'Read the cluster tier, shard prefix and WAL status aloud, one at a time.';
  }
  if (role === 'manual_a') {
    return 'Part A holds Step 1 only. Find the sequence for Diagnostics’ cluster tier and read it aloud to the host.';
  }
  if (role === 'manual_b') {
    return 'Part B holds Steps 2 and 3. Apply the shard order rule, then the WAL override, and tell the host the final order.';
  }
  return 'Find the tier sequence in Step 1, apply the shard rule in Step 2, then the WAL override in Step 3. Tell the host the final order.';
}

function RoleBanner({ role, stage, playerCount }: { role: Role; stage: number; playerCount: number }) {
  const Icon = ROLE_ICONS[role];
  return (
    <section className={`role-banner role-${role}`} aria-label="Your role and puzzle">
      <div className="rb-top">
        <span className="role-badge">
          <Icon size={14} strokeWidth={2.4} /> {ROLE_LABELS[role]}
        </span>
        <span className="puzzle-step">PUZZLE {stage} OF 3</span>
      </div>
      <h1>{PUZZLE_TITLES[stage] ?? 'Outage'}</h1>
      <p>{roleTip(role, stage, playerCount)}</p>
    </section>
  );
}

export function GameScreen({ state, connection, clockSec, onAction, onChat }: GameScreenProps) {
  const role = state.role;
  if (!role) return null;
  const playerCount = state.players.length;

  return (
    <div className="screen game-screen">
      <SharedHeader
        roomCode={state.room_code}
        clockSec={clockSec}
        stage={state.stage}
        mistakes={state.mistakes}
        maxMistakes={state.max_mistakes}
        connection={connection}
      />
      <div className="game-content">
        <RoleBanner role={role} stage={state.stage} playerCount={playerCount} />
        {role === 'operator' || role === 'operator_console' ? (
          <OperatorView state={state} onAction={onAction} />
        ) : role === 'diagnostics' ? (
          <DiagnosticsView state={state} />
        ) : (
          <ManualView state={state} />
        )}
        <footer className="game-footer">
          <span>Resolve all 3 outages before 05:00.</span>
          <span className="game-footer-dots" aria-hidden="true">
            <i className={state.stage >= 1 ? 'done' : ''} />
            <i className={state.stage >= 2 ? 'done' : ''} />
            <i className={state.stage >= 3 ? 'done' : ''} />
          </span>
        </footer>
      </div>
      <RoomChat roomCode={state.room_code} messages={state.chat} onSend={onChat} />
    </div>
  );
}
