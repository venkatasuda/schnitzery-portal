// Sales calendar for Reports: one square per day for the last N weeks (Monday-first columns), darker = more sales.
// A day without a figure stays empty (unknown, never 0). Levels 1–4 split the known days into quartiles. Pure.
import { addDays, mondayOfDate, berlinWeekdayIndex } from "@/lib/time/berlinDate";

export type HeatDay = { date: string; amount: number | null; level: 0 | 1 | 2 | 3 | 4; future: boolean };
export function salesHeatmap(rows: { sale_date: string; amount: number | string | null }[], today: string, weeks = 26) {
  const byDate = new Map<string, number>();
  for (const r of rows) if (r.amount != null && Number.isFinite(Number(r.amount))) byDate.set(r.sale_date, (byDate.get(r.sale_date) ?? 0) + Number(r.amount));
  const known = [...byDate.values()].filter((v) => v > 0).sort((a, b) => a - b);
  // Level = quartile by rank: share of known days at or below this value, ×4, rounded up.
  const level = (v: number | null): HeatDay["level"] => {
    if (v == null || v <= 0 || !known.length) return 0;
    let atOrBelow = 0; for (const k of known) if (k <= v) atOrBelow++;
    return Math.max(1, Math.min(4, Math.ceil((atOrBelow / known.length) * 4))) as HeatDay["level"];
  };
  const start = mondayOfDate(today, -(weeks - 1));
  const cols: { monday: string; days: HeatDay[] }[] = [];
  const sum = [0, 0, 0, 0, 0, 0, 0], n = [0, 0, 0, 0, 0, 0, 0];
  for (let w = 0; w < weeks; w++) {
    const monday = addDays(start, w * 7), days: HeatDay[] = [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(monday, d), amount = byDate.get(date) ?? null;
      days.push({ date, amount, level: level(amount), future: date > today });
      if (amount != null && amount > 0) { sum[berlinWeekdayIndex(date)] += amount; n[berlinWeekdayIndex(date)]++; }
    }
    cols.push({ monday, days });
  }
  const avg = sum.map((s, i) => (n[i] ? Math.round(s / n[i]) : null));
  let busiest: number | null = null;
  avg.forEach((a, i) => { if (a != null && (busiest == null || a > (avg[busiest] ?? 0))) busiest = i; });
  return { cols, avgByWeekday: avg, busiestWeekday: busiest as number | null, daysWithSales: known.length };
}
