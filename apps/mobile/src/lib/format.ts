export const TZ = 'Asia/Kolkata';

/** 50000 paise -> "₹500"; keeps paise only when there are any. */
export function formatMoney(paise: number): string {
  const rupees = paise / 100;
  return `₹${Number.isInteger(rupees) ? rupees.toLocaleString('en-IN') : rupees.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
}

const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true });
const dateFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });

/** "10:30 am", always in Indian time whatever the phone's zone is. */
export const formatTime = (iso: string | Date) => timeFmt.format(new Date(iso)).toLowerCase();
/** "Mon, 4 Jan". */
export const formatDate = (iso: string | Date) => dateFmt.format(new Date(iso));
export const formatDateTime = (iso: string | Date) => `${formatDate(iso)}, ${formatTime(iso)}`;

/** The Asia/Kolkata calendar date of an instant, as YYYY-MM-DD. */
export function localDate(instant: Date): string {
  return new Date(instant.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

/** The next `count` local dates starting today, for the date strip. */
export function nextDates(now: Date, count: number): { date: string; weekday: string; day: number; month: string }[] {
  return Array.from({ length: count }, (_, i) => {
    const instant = new Date(now.getTime() + i * 86_400_000);
    return {
      date: localDate(instant),
      weekday: new Intl.DateTimeFormat('en-IN', { timeZone: TZ, weekday: 'short' }).format(instant),
      day: Number(localDate(instant).slice(8, 10)),
      month: new Intl.DateTimeFormat('en-IN', { timeZone: TZ, month: 'short' }).format(instant),
    };
  });
}

/** Whole seconds until `iso`, never below 0. Drives the 10-minute hold countdown. */
export function secondsLeft(iso: string | null, now: Date): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now.getTime()) / 1000));
}

/** 125 -> "2:05". */
export function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Minutes since local midnight -> "9:30 am". 1440 is "12:00 am" (end of day). */
export function formatMinute(minute: number): string {
  const h24 = Math.floor(minute / 60) % 24;
  const m = minute % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${m.toString().padStart(2, '0')} ${h24 < 12 ? 'am' : 'pm'}`;
}
