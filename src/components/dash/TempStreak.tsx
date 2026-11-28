"use client";
// Dashboard → Routine checks: "Temperature checks complete N days in a row" (src/lib/ops/streak.ts).
// Hidden until there is a streak or a record; a failed read shows nothing rather than a false 0.
import { useEffect, useState } from "react";
import { getTempStreak } from "@/lib/queries/temp";

export default function TempStreak({ locale }: { locale: string }) {
  const [s, setS] = useState<{ current: number; longest: number } | null>(null);
  useEffect(() => { getTempStreak().then((r) => setS(r.ok ? { current: r.current, longest: r.longest } : null)).catch(() => setS(null)); }, []);
  if (!s || (!s.current && !s.longest)) return null;
  const de = locale === "de";
  return (
    <p className="temp-streak">
      <strong>{s.current}</strong> {de ? `Tag${s.current === 1 ? "" : "e"} in Folge alle Temperaturkontrollen erledigt` : `day${s.current === 1 ? "" : "s"} in a row with all temperature checks`}
      {s.longest > s.current && <span className="ui-muted"> · {de ? "Rekord" : "best"} {s.longest}</span>}
    </p>
  );
}
