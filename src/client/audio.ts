let audioContext: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (audioContext) return audioContext;
  const Ctor =
    window.AudioContext ??
    (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    audioContext = new Ctor();
  } catch {
    audioContext = null;
  }
  return audioContext;
}

/** Call from the first user gesture so later server-driven tones are allowed. */
export function unlockAudio(): void {
  const ctx = getContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }
}

function tone(
  frequency: number,
  startOffset: number,
  duration: number,
  wave: OscillatorType,
  volume: number,
): void {
  const ctx = getContext();
  if (!ctx || ctx.state !== 'running') {
    if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    return;
  }
  try {
    const start = ctx.currentTime + startOffset;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.03);
  } catch {
    // Audio is a polish layer; never let it break a game action.
  }
}

export function playTap(): void {
  tone(560, 0, 0.055, 'triangle', 0.035);
}

export function playError(): void {
  tone(250, 0, 0.09, 'square', 0.03);
}

export function playSolve(): void {
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((note, index) => {
    tone(note, index * 0.085, 0.18, 'sine', 0.06);
    tone(note * 2, index * 0.085, 0.1, 'triangle', 0.018);
  });
}

export function playPenalty(): void {
  tone(185, 0, 0.17, 'sawtooth', 0.065);
  tone(130, 0.18, 0.26, 'sawtooth', 0.065);
}

export function playWin(): void {
  const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
  notes.forEach((note, index) => {
    tone(note, index * 0.1, 0.28, 'sine', 0.065);
  });
}

export function playLose(): void {
  const notes = [330, 277.18, 220, 164.81];
  notes.forEach((note, index) => {
    tone(note, index * 0.16, 0.32, 'sawtooth', 0.045);
  });
}

function vibrate(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Haptics are optional.
  }
}

export const vibrateTap = (): void => vibrate(8);
export const vibrateSolve = (): void => vibrate([25, 35, 45]);
export const vibratePenalty = (): void => vibrate([90, 45, 90]);
export const vibrateWin = (): void => vibrate([30, 40, 30, 40, 90]);
export const vibrateLose = (): void => vibrate([140, 60, 140]);
