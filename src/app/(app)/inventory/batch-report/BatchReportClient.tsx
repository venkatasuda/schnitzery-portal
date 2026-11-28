"use client";
import {useState} from "react";
import Link from "next/link";
import InventoryNav from "@/components/InventoryNav";
import {Field,PageHeader,Panel} from "@/components/ui";
import {useLang} from "@/components/LanguageProvider";
import {formatEur} from "@/lib/format";
import {fmtDay} from "@/lib/time/berlinDate";
import {batchCostReport,batchTrace} from "@/lib/inventory/batch-costs";
import {getInventoryBatchReport} from "@/lib/queries/inventory-batch-report";
type Data=Extract<Awaited<ReturnType<typeof getInventoryBatchReport>>,{ok:true}>;
export default function BatchReportClient({initial}:{initial:Awaited<ReturnType<typeof getInventoryBatchReport>>}){
 const {locale}=useLang(),s=(en:string,de:string)=>locale==="de"?de:en;
 const [data,setData]=useState<Data|null>(initial.ok?initial:null),[error,setError]=useState(!initial.ok),[loading,setLoading]=useState(false),[search,setSearch]=useState(""),[selected,setSelected]=useState("");
 async function load(){setLoading(true);setError(false);try{const r=await getInventoryBatchReport();if(r.ok)setData(r);else setError(true);}catch{setError(true);}finally{setLoading(false);}}
 function exportEvidence(){if(!data)return;const blob=new Blob([JSON.stringify({format:"schnitzery-inventory-evidence-v1",...data},null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="inventory-evidence.json";a.click();URL.revokeObjectURL(url);}
 const report=data?batchCostReport(data.batches,data.inputs,data.runs,data.purchases,data.transfers):null;
 const batch=data?.batches.find(b=>b.id===selected),trace=data&&batch?batchTrace(batch.id,data.batches,data.inputs,data.runs,data.transfers):null;
 const number=(n:number)=>Number(n).toLocaleString(locale==="de"?"de-DE":"en-GB",{maximumFractionDigits:4});
 const status=(id:string)=>data?.runs.some(r=>r.output_batch_id===id&&r.reversed_at)?s("Reversed","Storniert"):data?.batches.find(b=>b.id===id)?.status;
 const label=(id:string)=>{const b=data?.batches.find(b=>b.id===id);return b?`${b.product} · ${b.lot_number||id.slice(0,8)}`:id;};
 return <div className="inventory-page"><InventoryNav active="reports"/><PageHeader title={s("Batch costs & traceability","Chargenkosten und Rückverfolgung")} subtitle={data?.branch} actions={<button className="btn-secondary" disabled={loading} onClick={()=>void load()}>{s("Refresh evidence","Nachweise aktualisieren")}</button>}/>

 <div className="row-actions"><button className="btn-secondary" disabled={!data||loading||error} onClick={exportEvidence}>{s("Export evidence JSON","Nachweise als JSON exportieren")}</button><Link className="btn-secondary" href="/inventory/production">{s("Kitchen production","Küchenproduktion")}</Link><Link className="btn-secondary" href="/inventory?view=reconcile">{s("Physical-count reconciliation","Zählabgleich")}</Link></div>
 {error&&<p role="alert">{s("Could not load batches.", "Chargen konnten nicht geladen werden.")}</p>}
 {loading?<p role="status">{s("Loading batch evidence…","Chargennachweise werden geladen…")}</p>:data&&report&&<>
 <Panel title={s("Tracked stock value","Wert erfasster Chargen")}><p><strong>{formatEur(report.knownValue,locale,2)}</strong> · {s("Known subtotal; invoice basis","Bekannte Zwischensumme; Rechnungsbasis")}</p><p>{report.unpriced} {s("unpriced batches","Chargen ohne Preis")} · {report.rows.length} {s("active batches","aktive Chargen")}</p><p>{s("Loaded","Geladen")}: {new Date(data.loadedAt).toLocaleString(locale==="de"?"de-DE":"en-GB",{timeZone:"Europe/Berlin"})}</p>
 <Field label={s("Search product or lot","Produkt oder Charge suchen")}><input className="form-input" type="search" value={search} onChange={e=>setSearch(e.target.value)}/></Field>
 {!report.rows.length&&<p>{s("No active batches.", "Keine aktiven Chargen.")}</p>}
 {report.rows.filter(r=>`${r.product} ${r.lot_number}`.toLowerCase().includes(search.toLowerCase())).map(r=><details className="inventory-receipt" key={r.id}><summary>{r.product} · {number(r.remaining_qty)} {r.unit} · {formatEur(r.value,locale,2)}</summary><p>{s("Expiry","Ablauf")}: {r.expiry_date?fmtDay(r.expiry_date,locale):s("Unknown","Unbekannt")} · {r.source==="receipt"?s("Current invoice amount","Aktueller Rechnungsbetrag"):r.source==="production"?s("Frozen production allocation","Eingefrorene Produktionszuordnung"):r.source==="transfer"?s("Frozen transfer cost","Eingefrorene Transferkosten"):s("Cost evidence missing","Kostennachweis fehlt")}</p><button className="btn-secondary" onClick={()=>setSelected(r.id)}>{s("Trace this batch","Diese Charge verfolgen")}</button></details>)}
 </Panel>
 <Panel title={s("Batch lineage and affected production","Chargenherkunft und betroffene Produktion")}><Field label={s("Select any batch (including closed)","Beliebige Charge wählen (auch abgeschlossene)")}><select className="form-select" aria-label={s("Select any batch (including closed)","Beliebige Charge wählen (auch abgeschlossene)")} value={selected} onChange={e=>setSelected(e.target.value)}><option value="">—</option>{data.batches.map(b=><option key={b.id} value={b.id}>{label(b.id)} · {status(b.id)}</option>)}</select></Field>
 {batch&&trace&&<><p>{batch.receipt_reference||s("No supplier receipt linked","Kein Lieferantenbeleg verknüpft")} · {batch.id}</p><h3>{s("Source ingredient batches","Ursprüngliche Zutatenchargen")}</h3>{trace.ancestors.length?<ul>{trace.ancestors.map(b=><li key={b.id}>{label(b.id)} · {b.receipt_reference}</li>)}</ul>:<p>{s("No earlier production links. Check the supplier receipt or manual registration.","Keine frühere Produktionsverknüpfung. Lieferantenbeleg oder manuelle Registrierung prüfen.")}</p>}{!!trace.ancestorRefs.length&&<p>{s("Source batch references outside this branch view","Quellchargen außerhalb dieser Filialansicht")}: {trace.ancestorRefs.join(", ")}</p>}<h3>{s("Affected finished batches","Betroffene Fertigchargen")}</h3>{trace.descendants.length?<ul>{trace.descendants.map(b=><li key={b.id}>{label(b.id)} · {status(b.id)}</li>)}</ul>:<p>{s("No linked downstream production recorded.","Keine verknüpfte Folgeproduktion erfasst.")}</p>}
 <h3>{s("Recorded use and corrections","Erfasster Verbrauch und Korrekturen")}</h3><ul>{data.actions.filter(a=>a.batch_id===batch.id).map(a=><li key={a.id}>{a.action} · {number(a.qty)} {batch.unit} · {a.note}</li>)}</ul>{data.reversals.filter(r=>data.inputs.some(i=>i.run_id===r.run_id&&i.batch_id===batch.id)||batch.production_id===r.run_id).map(r=><p key={r.id}>{s("Reversal retained in history","Storno im Verlauf erhalten")}: {r.reason}</p>)}</>}
</Panel>
 <Panel title={s("Actual versus planned ingredient use","Tatsächlicher und geplanter Zutatenverbrauch")}>
 {data.runs.filter(r=>r.status==="posted"&&!r.reversed_at).map(r=>{const lines=data.inputs.filter(i=>i.run_id===r.id);return <details className="inventory-receipt" key={r.id}><summary>{r.product} · {r.production_date?fmtDay(r.production_date,locale):"—"}</summary><p>{s("Finished output","Fertigmenge")}: {r.qty==null?"—":number(r.qty)} {r.unit} · {s("Planned","Geplant")}: {r.expected_qty==null?"—":number(r.expected_qty)}</p><ul>{lines.map(i=><li key={i.id}>{i.product}: {number(i.qty)} {i.unit} · {s("Planned","Geplant")}: {i.planned_qty==null?"—":number(i.planned_qty)} · Δ {i.planned_qty==null?"—":number(i.qty-i.planned_qty)} {i.unit} · {formatEur(i.unit_cost==null?null:i.qty*i.unit_cost,locale,2)}</li>)}</ul><Link href={`/inventory/production?run=${r.id}`}>{s("Open production evidence","Produktionsnachweis öffnen")}</Link></details>;})}
 {!data.runs.some(r=>r.status==="posted"&&!r.reversed_at)&&<p>{s("No posted production.", "Keine gebuchte Produktion.")}</p>}
 </Panel></>}
 </div>;
}
