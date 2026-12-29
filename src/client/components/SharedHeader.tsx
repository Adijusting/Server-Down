import { TOTAL_STAGES } from '../../shared/types';
import { formatClock } from '../format';

interface SharedHeaderProps {
  roomCode: string;
  clockSec: number;
  stage: number;
  mistakes: number;
  maxMistakes: number;
  connection: 'online' | 'offline' | 'connecting';
}

export function SharedHeader({
  roomCode,
  clockSec,
  stage,
  mistakes,
  maxMistakes,
  connection,
}: SharedHeaderProps) {
  const online = connection === 'online';
  return (
    <header className="shared-header">
      <div className="sh-left">
        <span
          className={`conn-dot ${online ? 'online' : 'offline'}`}
          title={online ? 'Connected to server' : 'Reconnecting to server'}
          aria-label={online ? 'Connected to server' : 'Reconnecting to server'}
        />
        <span className="header-room">{roomCode}</span>
      </div>
      <div className="sh-center" aria-label={`Elapsed time ${formatClock(clockSec)}`}>
        <span className="clock-label">ELAPSED</span>
        <span className="clock-time">{formatClock(clockSec)}</span>
      </div>
      <div className="sh-right">
        <span className="stage-chip">
          STAGE {stage}/{TOTAL_STAGES}
        </span>
        <span
          className="strikes"
          role="img"
          aria-label={`${mistakes} of ${maxMistakes} strikes used`}
        >
          {Array.from({ length: maxMistakes }).map((_, index) => (
            <span
              key={index}
              className={`strike ${index < mistakes ? 'hit' : ''}`}
              title={`Strike ${index + 1}`}
            />
          ))}
        </span>
      </div>
    </header>
  );
}
