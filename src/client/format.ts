export function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return [...parts[0]!].slice(0, 2).join('').toUpperCase();
  return `${[...parts[0]!][0] ?? ''}${[...parts[parts.length - 1]!][0] ?? ''}`.toUpperCase();
}

export function normalizeSeedInput(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidSeedInput(raw: string): boolean {
  return /^[A-Z0-9_-]{2,24}$/.test(normalizeSeedInput(raw));
}
