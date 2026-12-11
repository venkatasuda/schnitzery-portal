"use client";
// Dashboard tile → side panel with the last 8 weeks, so the manager stays on the dashboard.
// The tile itself is server-rendered; this island only gets plain, already formatted rows.
import { useState } from "react";
import Link from "next/link";
import NativeDialog from "@/components/NativeDialog";

export default function PerfDetail({ title, rows, href, hrefLabel, openLabel, children, className }: {
  title: string; rows: { week: string; value: string }[]; href: string; hrefLabel: string; openLabel: string; children: React.ReactNode; className: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={`${title} · ${openLabel}`}>{children}</button>
      {open && (
        <NativeDialog title={title} onClose={() => setOpen(false)}>
          <table className="data-table perf-detail">
            <tbody>{[...rows].reverse().map((r) => <tr key={r.week}><th scope="row">{r.week}</th><td className="numeric">{r.value}</td></tr>)}</tbody>
          </table>
          <div className="row-actions mt-3"><Link className="btn-secondary" href={href}>{hrefLabel} →</Link></div>
        </NativeDialog>
      )}
    </>
  );
}
