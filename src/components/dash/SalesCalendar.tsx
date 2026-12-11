"use client";
// Reports → Sales calendar: 26 weeks of daily sales as a heatmap (darker = more sales), plus the busiest weekday.
// Figures come from the day close / sales entries; an empty square = no figure, never 0.
import { useEffect, useState } from "react";
import { getSalesCalendar } from "@/lib/queries/labor";
import { salesHeatmap } from "@/lib/sales/heatmap";
import { formatEur } from "@/lib/format";
import { fmtDay } from "@/lib/time/berlinDate";

const DAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], DAYS_DE = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

export default function SalesCalendar({ locale }: { locale: string }) {
  const de = locale === "de", s = (en: string, g: string) => (de ? g : en), days = de ? DAYS_DE : DAYS_EN;
  const [h, setH] = useState<ReturnType<typeof salesHeatmap> | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => { getSalesCalendar().then((r) => r.ok ? setH(salesHeatmap(r.rows, r.today)) : setFailed(true)).catch(() => setFailed(true)); }, []);
  if (failed) return null;
  if (!h) return <section className="card u-mb-3" aria-busy="true"><div className="card-title">{s("Sales calendar", "Umsatzkalender")}</div></section>;
  return (
    <section className="card u-mb-3 sales-cal" aria-labelledby="sales-cal-title">
      <div className="card-title" id="sales-cal-title">{s("Sales calendar · last 26 weeks", "Umsatzkalender · letzte 26 Wochen")}</div>
      {h.daysWithSales === 0 ? <p className="ui-muted">{s("No sales entered yet. Sales come from the day close.", "Noch keine Umsätze erfasst. Sie kommen aus dem Tagesabschluss.")}</p> : <>
        <div className="sales-cal-grid" role="img" aria-label={s("Daily sales, darker means more", "Tagesumsatz, dunkler bedeutet mehr")}>
          <div className="sales-cal-days" aria-hidden="true">{days.map((d, i) => <span key={d}>{i % 2 === 0 ? d : ""}</span>)}</div>
          {h.cols.map((c) => <div className="sales-cal-col" key={c.monday}>{c.days.map((d) => <span key={d.date} className={`sales-cal-cell l${d.level}${d.future ? " is-future" : ""}`} title={d.future ? "" : `${fmtDay(d.date, locale)} · ${d.amount == null ? "—" : formatEur(d.amount, locale, 0)}`} />)}</div>)}
        </div>
        <p className="sales-cal-foot">
          {h.busiestWeekday != null && <span>{s("Busiest day", "Stärkster Tag")}: <strong>{(de ? ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"] : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"])[h.busiestWeekday]}</strong> · ø {formatEur(h.avgByWeekday[h.busiestWeekday], locale, 0)}</span>}
          <span className="sales-cal-legend" aria-hidden="true">{s("Less", "Weniger")} {[1, 2, 3, 4].map((l) => <i key={l} className={`sales-cal-cell l${l}`} />)} {s("More", "Mehr")}</span>
        </p>
      </>}
    </section>
  );
}
