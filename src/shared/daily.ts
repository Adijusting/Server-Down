const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export interface DailyChallenge {
  /** Tournament seed shared by every team on the same UTC day. */
  seed: string;
  /** UTC calendar day as YYYY-MM-DD. */
  day: string;
  /** Short date label, for example "Dec 29". */
  label: string;
}

/** The daily challenge rolls over at 00:00 UTC, so all time zones get the same seed. */
export function dailySeedFor(date: Date = new Date()): DailyChallenge {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const dayOfMonth = date.getUTCDate();
  const mm = String(month + 1).padStart(2, '0');
  const dd = String(dayOfMonth).padStart(2, '0');
  return {
    seed: `DAILY-${year}${mm}${dd}`,
    day: `${year}-${mm}-${dd}`,
    label: `${MONTHS[month]} ${dayOfMonth}`,
  };
}
