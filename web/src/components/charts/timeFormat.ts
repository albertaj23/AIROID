const pad = (n: number) => String(n).padStart(2, '0');
export const hhmm = (ms: number): string => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const hhmmss = (ms: number): string => `${hhmm(ms)}:${pad(new Date(ms).getSeconds())}`;
export const dayLabel = (ms: number): string => {
  const d = new Date(ms);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
};
/** "HH:MM" for today, "DD/MM HH:MM" otherwise. */
export function whenLabel(ms: number, now: number): string {
  const same = new Date(ms).toDateString() === new Date(now).toDateString();
  return same ? hhmm(ms) : `${dayLabel(ms)} ${hhmm(ms)}`;
}
