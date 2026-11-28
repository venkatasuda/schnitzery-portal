// Consecutive complete days ending yesterday (plus today once it is complete), and the longest run in the window.
// `done` = per date the set of checks done; `needed` = checks a complete day needs. Pure.
export function tempStreak(done: Map<string, Set<string>>, needed: number, today: string): { current: number; longest: number } {
  if (needed <= 0) return { current: 0, longest: 0 };
  const full = (d: string) => (done.get(d)?.size ?? 0) >= needed;
  const back = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") - n * 864e5).toISOString().slice(0, 10);
  let current = 0;
  for (let i = full(today) ? 0 : 1; full(back(today, i)); i++) current++;
  let longest = 0, run = 0;
  const days = [...done.keys()].sort();
  if (days.length) for (let d = days[0]; d <= today; d = back(d, -1)) { run = full(d) ? run + 1 : 0; longest = Math.max(longest, run); }
  return { current, longest };
}
