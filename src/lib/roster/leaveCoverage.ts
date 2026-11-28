// Before approving time off: which of the person's rostered shifts would be left (nearly) empty?
// For each day of the request that has a published roster, every shift the person is on is checked: how many
// colleagues stay on that team + shift, not counting people already on approved leave that day. Pure.
import { addDays, mondayOfDate, berlinWeekdayIndex } from "@/lib/time/berlinDate";

const DAY_KEYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const MIN_ON_SHIFT = 2; // fewer than this left on the shift → warning
export type RosterWeek = { week_start: string; roster_data: Record<string, { user_id?: string; team?: string; shift?: string }[]> | null };
export type LeaveSpan = { user_id: string; from: string; to: string };
export type CoverageGap = { date: string; team: string; shift: string; left: number };

export function leaveCoverageGaps(req: LeaveSpan, rosters: RosterWeek[], approved: LeaveSpan[], maxDays = 62): CoverageGap[] {
  const week = new Map(rosters.map((r) => [r.week_start, r.roster_data || {}]));
  const gaps: CoverageGap[] = [];
  let n = 0;
  for (let d = req.from; d <= req.to && n < maxDays; d = addDays(d, 1), n++) {
    const entries = week.get(mondayOfDate(d))?.[DAY_KEYS[berlinWeekdayIndex(d)]] || [];
    const away = new Set(approved.filter((l) => l.from <= d && l.to >= d).map((l) => l.user_id));
    for (const mine of entries.filter((e) => e?.user_id === req.user_id)) {
      const left = new Set(entries.filter((e) => e?.user_id && e.user_id !== req.user_id && !away.has(e.user_id) && e.team === mine.team && e.shift === mine.shift).map((e) => e.user_id)).size;
      if (left < MIN_ON_SHIFT) gaps.push({ date: d, team: mine.team || "", shift: mine.shift || "", left });
    }
  }
  return gaps;
}
