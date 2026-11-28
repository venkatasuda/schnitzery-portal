// Purchase order progress: Draft → Approved → Sent → Partly received → Closed (or Cancelled).
// Derived from the existing status only; actions stay on the order panel.
const STEPS = ["draft", "approved", "sent", "partial", "closed"] as const;

export default function OrderSteps({ status, locale }: { status: string; locale: string }) {
  const de = locale === "de";
  const label: Record<string, string> = de
    ? { draft: "Entwurf", approved: "Freigegeben", sent: "Gesendet", partial: "Teilweise erhalten", closed: "Abgeschlossen" }
    : { draft: "Draft", approved: "Approved", sent: "Sent", partial: "Partly received", closed: "Closed" };
  if (status === "cancelled") return <p className="order-steps-cancelled tone-danger">{de ? "Storniert" : "Cancelled"}</p>;
  const at = STEPS.indexOf(status as (typeof STEPS)[number]);
  return (
    <ol className="order-steps" aria-label={de ? "Bestellstatus" : "Order status"}>
      {STEPS.map((k, i) => <li key={k} className={i < at ? "is-done" : i === at ? "is-now" : undefined} aria-current={i === at ? "step" : undefined}>{label[k]}</li>)}
    </ol>
  );
}
