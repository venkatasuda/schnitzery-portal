"use client";
import ActionsMenu from "@/components/ActionsMenu";

import { serverText } from "@/lib/i18n/serverMessages";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { getStaffList, updateStaff } from "@/lib/queries/people";
import { setShiftLeader } from "@/lib/queries/prep-list";
import { CardSkeleton } from "@/components/Skeleton";
import { useLang } from "@/components/LanguageProvider";
import Icon from "@/components/Icon";
import { PageHeader,  Field } from "@/components/ui";
import { TEAMS } from "@/lib/queries/schedule-constants";
import { skillTeam, workTeams } from "@/lib/roster/teams";
import ReportTabs from "@/components/ReportTabs";
import { addDays, berlinToday, fmtDay } from "@/lib/time/berlinDate";

// Fixed-term contract / probation ending within the next 30 days (same window as the bell alert).
const endsSoon = (d?: string | null) => !!d && d >= berlinToday() && d <= addDays(berlinToday(), 30);

const CONTRACTS = ["Working Student", "Part Time", "Full Time", "Mini Job"];
const ROLES = ["staff", "manager", "branch_owner", "brand_owner"];
const TEAM_COLORS: Record<string, string> = { Manager: "var(--info)", Preparation: "var(--gold-ink)", Kitchen: "var(--success)", Cashier: "#9b59b6" };

export default function StaffPage() {
  const { t, locale } = useLang();
  const teamLabel = (k: string) => (TEAMS.includes(k) ? t("teams." + k) : k);
  const roleLabel = (k: string) => (ROLES.includes(k) || k === "super_admin" ? t("roles." + k) : k); // super_admin: label only, not assignable
  // "Shift leader" sits in the Role list but is stored as role staff + a shift_leaders row (a permission, not a role),
  // so pay, roster and minimum-hours rules stay those of an employee.
  const leadLabel = locale === "de" ? "Schichtleitung" : "Shift leader";
  const pickRole = (v: string) => (v === "shift_leader" ? { role: "staff", shift_leader: true } : { role: v, shift_leader: false });
  const roleOptions = ["staff", "shift_leader", ...ROLES.slice(1)].map((rl) => <option key={rl} value={rl}>{rl === "shift_leader" ? leadLabel : roleLabel(rl)}</option>);
  const contractLabel = (k: string) => (CONTRACTS.includes(k) ? t("contracts." + k) : k);
  const statusLabel = (k: string) => (["active", "inactive"].includes(k) ? t("status." + k) : k);
  const [staff, setStaff] = useState<any[]>([]);
  const [teamFilter, setTeamFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<any>({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<"active" | "former">("active");
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [resetInfo, setResetInfo] = useState<{ name: string; temp: string } | null>(null);

  // add new staff
  const [showAdd, setShowAdd] = useState(false);
  const addDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (showAdd) addDialog.current?.showModal(); }, [showAdd]);
  const [addForm, setAddForm] = useState<any>({ email: "", password: "", full_name: "", team: "", role: "staff", employee_code: "", contract_type: "", contract_hours: "", phone: "" });
  const [adding, setAdding] = useState(false);
  const [addMsg, setAddMsg] = useState<string | null>(null);

  async function load() {
    setLoading(true); setLoadError(null); setDenied(false);
    try {
      const res = await getStaffList();
      if (!res.ok) { if (res.error?.includes("Managers")) setDenied(true); else setLoadError(serverText(res.error ?? "", locale) || t("staff.failed")); return; }
      setStaff(res.staff);
    } catch { setLoadError(t("staff.networkErr")); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  function startEdit(p: any) {
    setEditId(p.id);
    setForm({
      full_name: p.full_name || "", employee_code: p.employee_code || "",
      team: p.team || "", contract_type: p.contract_type || "",
      contract_hours: p.contract_hours ?? "", phone: p.phone || "",
      contract_end: p.contract_end || "", probation_end: p.probation_end || "", start_date: p.start_date || "",
      role: p.role || "staff", status: p.status || "active", shift_leader: !!p.shift_leader,
      // Skill 1 is the Team above; Skill 2 and 3 are the other teams this person can work, in order of preference.
      skill2: workTeams(p.team, p.skills)[1] || "", skill3: workTeams(p.team, p.skills)[2] || "",
      skills: (p.skills || []).filter((s: string) => !skillTeam(s)).join(", "),
    });
    setMsg(null);
  }

  // Sends only the fields that were changed, with the values they had when the form opened, so the server
  // can refuse the save if someone else changed the same field in the meantime.
  async function save() {
    setSaving(true); setMsg(null);
    try {
    const p = staff.find((x: any) => x.id === editId) || {};
    const next: Record<string, any> = {
      full_name: form.full_name, employee_code: form.employee_code,
      team: form.team, contract_type: form.contract_type,
      contract_hours: form.contract_hours === "" ? null : Number(form.contract_hours),
      phone: form.phone, role: form.role,
      contract_end: form.contract_end || null, probation_end: form.probation_end || null, start_date: form.start_date || null,
      skills: [...new Set([form.skill2, form.skill3].filter((x: string) => x && x !== form.team)), ...form.skills.split(",").map((s: string) => s.trim()).filter((s: string) => s && !skillTeam(s))],
    };
    const same = (k: string) => k === "skills" ? JSON.stringify(next.skills) === JSON.stringify(p.skills || [])
      : k === "contract_hours" || k === "contract_end" || k === "probation_end" || k === "start_date" ? next[k] === (p[k] ?? null) : next[k] === (k === "role" ? p.role || "staff" : p[k] || "");
    const changed = Object.keys(next).filter((k) => !same(k));
    // Shift leader (staff only): its own permission table, saved separately.
    const wantLead = form.role === "staff" && form.shift_leader;
    if (wantLead !== !!p.shift_leader) {
      const r = await setShiftLeader(editId!, wantLead);
      if (!r.ok) { setMsg(t("staff.failed")); return; }
    }
    if (!changed.length) { setEditId(null); if (wantLead !== !!p.shift_leader) { setMsg(t("staff.saved")); load(); } return; }
    const res = await updateStaff(editId!, Object.fromEntries(changed.map((k) => [k, next[k]])),
      Object.fromEntries(changed.filter((k) => k !== "skills").map((k) => [k, p[k] ?? null])));
    if (res.ok) { setMsg(t("staff.saved")); setEditId(null); load(); }
    else setMsg(serverText(res.error ?? "", locale) || t("staff.failed"));
    } catch { setMsg(t("staff.networkErr")); }
    finally { setSaving(false); }
  }

  // Remove = deactivate + disable login; Reactivate = restore both. Data is always kept.
  async function setActive(id: string, active: boolean) {
    try {
    const res = await fetch("/api/set-staff-active", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: id, active }),
    });
    return res.json().catch(() => ({ ok: false, error: t("staff.networkErr") }));
    } catch { return { ok: false, error: t("staff.networkErr") }; }
  }

  async function remove(id: string) {
    setRemoving(true); setMsg(null);
    const res = await setActive(id, false);
    setRemoving(false);
    if (res.ok) { setConfirmRemoveId(null); setMsg(t("staff.removed")); load(); }
    else setMsg(serverText(res.error ?? "", locale) || t("staff.failed"));
  }

  async function reactivate(id: string) {
    setMsg(null);
    const res = await setActive(id, true);
    if (res.ok) { setMsg(t("staff.reactivated")); load(); }
    else setMsg(serverText(res.error ?? "", locale) || t("staff.failed"));
  }

  async function unlock(id: string) {
    setMsg(null);
    const res = await fetch("/api/unlock-login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: id }),
    }).then((r) => r.json()).catch(() => ({ ok: false, error: t("staff.networkErr") }));
    if (res.ok) { setMsg(t("staff.unlocked")); load(); }
    else setMsg(serverText(res.error ?? "", locale) || t("staff.unlockFailed"));
  }

  async function resetPassword(id: string) {
    setMsg(null); setResetInfo(null);
    const res = await fetch("/api/reset-staff-password", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: id }),
    }).then((r) => r.json()).catch(() => ({ ok: false, error: t("staff.networkErr") }));
    if (res.ok) { setResetInfo({ name: res.name || "", temp: res.tempPassword }); load(); }
    else setMsg(serverText(res.error ?? "", locale) || t("staff.failed"));
  }

  async function createStaff() {
    setAdding(true); setAddMsg(null);
    if (!addForm.email || !addForm.password) { setAddMsg(t("staff.emailReqMsg")); setAdding(false); return; }
    try {
      const res = await fetch("/api/create-staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...addForm, shift_leader: undefined,
          contract_hours: addForm.contract_hours === "" ? null : Number(addForm.contract_hours),
        }),
      });
      const data = await res.json();
      if (data.ok && addForm.shift_leader && !(await setShiftLeader(data.id, true)).ok) setAddMsg(t("staff.failed"));
      else if (data.ok) {
        setAddMsg(t("staff.created"));
        setAddForm({ email: "", password: "", full_name: "", team: "", role: "staff", employee_code: "", contract_type: "", contract_hours: "", phone: "" });
        load();
        setTimeout(() => { setShowAdd(false); setAddMsg(null); }, 1500);
      } else {
        setAddMsg(data.error || t("staff.failCreate"));
      }
    } catch (e: any) {
      setAddMsg(t("staff.networkErr"));
    }
    setAdding(false);
  }

  const activeStaff = staff.filter((p) => (p.status || "active") === "active");
  const formerStaff = staff.filter((p) => (p.status || "active") !== "active");
  const query = search.trim().toLocaleLowerCase();
  const visible = loading || loadError ? [] : (filter === "active" ? activeStaff : formerStaff).filter(p => (!teamFilter || p.team === teamFilter) &&
    [p.full_name, p.employee_code, p.team, teamLabel(p.team || "")].some(value => String(value || "").toLocaleLowerCase().includes(query)));

  if (denied) return <div className="card ui-denied">{t("common.managersOnly")}</div>;

  return (
    <div className="workspace-page">
      <ReportTabs group="team" />
      <PageHeader title={ <><Icon e="👥" size={22} /> {t("staff.title")}</> } subtitle={loading ? t("common.loading") : t("staff.memberCount", { n: activeStaff.length })} actions={<button className="btn-gold" onClick={() => { setShowAdd(true); setAddMsg(null); }}>{t("staff.addNew")}</button>} />

      {msg && <div className="mb-4 t-md u-text" role="status">{msg}</div>}

      {resetInfo && (
        <div className="card ui-callout" role="status">
          <div className="t-sm tone-action fw-6 mb-2">{t("staff.resetPwFor", { name: resetInfo.name })}</div>
          <div className="d-flex ai-c gap-2 f-wrap">
            <code className="ui-secret">{resetInfo.temp}</code>
            <button onClick={() => { navigator.clipboard?.writeText(resetInfo.temp).catch(() => {}); }} className="workspace-button">⧉ {t("common.copy")}</button>
            <button onClick={() => setResetInfo(null)} className="workspace-button">{t("common.cancel")}</button>
          </div>
          <div className="ui-note">{t("staff.resetPwHint")}</div>
        </div>
      )}


      {showAdd && (
        <dialog ref={addDialog} className="workspace-dialog" aria-labelledby="add-staff-title" onCancel={(e) => { if (adding) e.preventDefault(); else setShowAdd(false); }} onClose={() => setShowAdd(false)}>
          <div>
            <h2 id="add-staff-title" className="ui-dialog-title">{t("staff.addNewTitle")}</h2>
            <div className="workspace-form-grid">
              <Field label={t("staff.emailReq")}><input className="form-input" autoFocus type="email" autoComplete="off" value={addForm.email} onChange={(e) => setAddForm({ ...addForm, email: e.target.value })} placeholder="name@email.com" /></Field>
              <Field label={t("staff.tempPw")}><input className="form-input" type="password" autoComplete="new-password" value={addForm.password} onChange={(e) => setAddForm({ ...addForm, password: e.target.value })} placeholder={t("staff.minChars")} /></Field>
              <Field label={t("profile.fullName")}><input className="form-input" value={addForm.full_name} onChange={(e) => setAddForm({ ...addForm, full_name: e.target.value })} /></Field>
              <Field label={t("profile.employeeCode")}><input className="form-input" value={addForm.employee_code} onChange={(e) => setAddForm({ ...addForm, employee_code: e.target.value })} placeholder={t("staff.codeAuto")} /></Field>
              <Field label={t("staff.team")}>
                <select className="form-input" value={addForm.team} onChange={(e) => setAddForm({ ...addForm, team: e.target.value })}>
                  <option value="">—</option>{TEAMS.map((tm) => <option key={tm} value={tm}>{teamLabel(tm)}</option>)}
                </select>
              </Field>
              <Field label={t("staff.role")}>
                <select className="form-input" value={addForm.role === "staff" && addForm.shift_leader ? "shift_leader" : addForm.role}
                  onChange={(e) => setAddForm({ ...addForm, ...pickRole(e.target.value) })}>
                  {roleOptions}
                </select>
              </Field>
              <Field label={t("profile.contract")}>
                <select className="form-input" value={addForm.contract_type} onChange={(e) => setAddForm({ ...addForm, contract_type: e.target.value })}>
                  <option value="">—</option>{CONTRACTS.map((c) => <option key={c} value={c}>{contractLabel(c)}</option>)}
                </select>
              </Field>
              <Field label={t("profile.contractHours")}><input className="form-input" type="number" value={addForm.contract_hours} onChange={(e) => setAddForm({ ...addForm, contract_hours: e.target.value })} /></Field>
            </div>
            <Field label={t("profile.phone")}><input className="form-input" value={addForm.phone} onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })} /></Field>
            {addMsg && <div className={`t-sm u-center mb-3 ${addMsg === t("staff.created") ? "ui-msg-ok" : "ui-msg-err"}`} role="status">{addMsg}</div>}
            <div className="u-hstack">
              <button disabled={adding} onClick={() => setShowAdd(false)} className="btn-secondary u-flex1">{t("common.cancel")}</button>
              <button className="btn-gold u-flex1" onClick={createStaff} disabled={adding}>{adding ? t("staff.creating") : t("staff.createStaff")}</button>
            </div>
          </div>
        </dialog>
      )}

      {loading && <CardSkeleton rows={5} />}
      {loadError && <div className="card" role="alert"><p>{loadError}</p><button className="workspace-button" onClick={load}>{t("business.retry")}</button></div>}

      {!loading && !loadError && (
        <div className="workspace-toolbar" role="group" aria-label={t("staff.filters")}>
          <input type="search" className="form-input" aria-label={t("staff.search")} placeholder={t("staff.search")} value={search} onChange={e => { setSearch(e.target.value); setConfirmRemoveId(null); }} />
          <FilterBtn active={filter === "active"} onClick={() => { setFilter("active"); setConfirmRemoveId(null); }}>{t("staff.filterActive")} ({activeStaff.length})</FilterBtn>
          <FilterBtn active={filter === "former"} onClick={() => { setFilter("former"); setConfirmRemoveId(null); }}>{t("staff.filterFormer")} ({formerStaff.length})</FilterBtn>
        </div>
      )}
      {!loading && !loadError && (
        <div className="ui-segmented batch-chips" role="group" aria-label={t("staff.team")}>
          {["", ...TEAMS].map((tm) => {
            const n = (filter === "active" ? activeStaff : formerStaff).filter((p) => !tm || p.team === tm).length;
            return (!tm || n > 0) && <button type="button" key={tm || "all"} aria-pressed={teamFilter === tm} onClick={() => setTeamFilter(tm)}>{tm ? teamLabel(tm) : (locale === "de" ? "Alle Teams" : "All teams")}<span className="batch-chip-n">{n}</span></button>;
          })}
        </div>
      )}

      {visible.map((p) => (
        <div key={p.id} className="card mb-2">
          {editId !== p.id ? (
            <div>
              <div className="d-flex ai-c gap-4">
                <div className={`ui-avatar${filter === "former" ? " muted" : ""}`} style={{ background: TEAM_COLORS[p.team] || "#666" }} aria-hidden="true">
                  {(p.full_name || "?")[0].toUpperCase()}
                </div>
                <div className="u-flex1">
                  <div className="t-lg fw-6">{p.full_name || "—"} {p.employee_code && <span className="ui-muted">· {p.employee_code}</span>}{filter === "former" && <span className="ui-muted"> · {t("staff.former")}</span>}{p.login_locked && <span className="ui-tag-danger"><Icon className="u-icon-inline" e="🔒" size={12} /> {t("staff.locked")}</span>}{endsSoon(p.contract_end) && <span className="ui-tag-warn">{locale === "de" ? `Vertrag endet ${fmtDay(p.contract_end, locale)}` : `Contract ends ${fmtDay(p.contract_end, locale)}`}</span>}{endsSoon(p.probation_end) && <span className="ui-tag-warn">{locale === "de" ? `Probezeit endet ${fmtDay(p.probation_end, locale)}` : `Probation ends ${fmtDay(p.probation_end, locale)}`}</span>}</div>
                  <div className="ui-muted">{p.team ? teamLabel(p.team) : t("directory.noTeam")} · {p.shift_leader && p.role === "staff" ? leadLabel : roleLabel(p.role)} · {p.contract_type ? contractLabel(p.contract_type) : "—"}</div>
                </div>
              </div>

              {confirmRemoveId === p.id ? (
                <div className="ui-confirm" role="alertdialog" aria-label={t("staff.remove")}>
                  <div className="t-sm mb-3">{t("staff.confirmRemove", { name: p.full_name || "—" })}</div>
                  <div className="u-hstack">
                    <button onClick={() => setConfirmRemoveId(null)} className="workspace-button">{t("common.cancel")}</button>
                    <button onClick={() => remove(p.id)} disabled={removing} className="workspace-button danger">{removing ? t("common.saving") : t("staff.remove")}</button>
                  </div>
                </div>
              ) : (
                <div className="workspace-toolbar mt-4">
                  <Link href={`/staff/${p.id}`} className="workspace-button">{t("staff.view")}</Link>
                  {filter === "active" ? (
                    <>
                      <button onClick={() => startEdit(p)} className="workspace-button">{t("common.edit")}</button>
                      <ActionsMenu label={locale === "de" ? "Weitere Aktionen" : "More actions"}>
                      <button onClick={() => resetPassword(p.id)} className="workspace-button"><Icon className="u-icon-inline" e="🔑" size={14} /> {t("staff.resetPw")}</button>
                      {p.login_locked && <button onClick={() => unlock(p.id)} className="workspace-button success"><Icon className="u-icon-inline" e="🔓" size={14} /> {t("staff.unlock")}</button>}
                      <button onClick={() => setConfirmRemoveId(p.id)} className="workspace-button danger">{t("staff.remove")}</button>
                      </ActionsMenu>
                    </>
                  ) : (
                    <button onClick={() => reactivate(p.id)} className="workspace-button success">{t("staff.reactivate")}</button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div>
              <div className="t-md fw-7 mb-3">{t("staff.editName", { name: p.full_name })}</div>
              <div className="workspace-form-grid">
                <Field label={t("profile.fullName")}><input className="form-input" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></Field>
                <Field label={t("profile.employeeCode")}><input className="form-input" value={form.employee_code} onChange={(e) => setForm({ ...form, employee_code: e.target.value })} placeholder="KIT-020" /></Field>
                <Field label={t("staff.team")}>
                  <select className="form-input" value={form.team} onChange={(e) => setForm({ ...form, team: e.target.value })}>
                    <option value="">—</option>{TEAMS.map((tm) => <option key={tm} value={tm}>{teamLabel(tm)}</option>)}
                  </select>
                </Field>
                <Field label={t("staff.role")}>
                  <select className="form-input" value={form.role === "staff" && form.shift_leader ? "shift_leader" : form.role}
                    onChange={(e) => setForm({ ...form, ...pickRole(e.target.value) })}>
                    {roleOptions}
                  </select>
                </Field>
                <Field label={t("profile.contract")}>
                  <select className="form-input" value={form.contract_type} onChange={(e) => setForm({ ...form, contract_type: e.target.value })}>
                    <option value="">—</option>{CONTRACTS.map((c) => <option key={c} value={c}>{contractLabel(c)}</option>)}
                  </select>
                </Field>
                <Field label={t("profile.contractHours")}><input className="form-input" type="number" value={form.contract_hours} onChange={(e) => setForm({ ...form, contract_hours: e.target.value })} placeholder="20" /></Field>
                <Field label={t("profile.phone")}><input className="form-input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
                <Field label={locale === "de" ? "Befristet bis (leer = unbefristet)" : "Fixed-term until (empty = open-ended)"}><input className="form-input" type="date" value={form.contract_end} onChange={(e) => setForm({ ...form, contract_end: e.target.value })} /></Field>
                <Field label={locale === "de" ? "Eintrittsdatum" : "Start date"}><input className="form-input" type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /></Field>
                <Field label={locale === "de" ? "Probezeit bis" : "Probation until"}><input className="form-input" type="date" value={form.probation_end} onChange={(e) => setForm({ ...form, probation_end: e.target.value })} /></Field>
              </div>
              <div className="inventory-insight-coverage">
                {(["skill2", "skill3"] as const).map((k, n) => (
                  <Field key={k} label={t("staff.skillN", { n: n + 2 })}>
                    <select className="form-input" value={form[k] || ""} onChange={(e) => setForm({ ...form, [k]: e.target.value })}>
                      <option value="">—</option>{TEAMS.filter((tm) => tm !== form.team && tm !== "Manager").map((tm) => <option key={tm} value={tm}>{teamLabel(tm)}</option>)}
                    </select>
                  </Field>))}
              </div>
              <Field label={t("staff.otherSkills")}><input className="form-input" value={form.skills} onChange={(e) => setForm({ ...form, skills: e.target.value })} placeholder={t("misc.skillsPh")} /></Field>
              <div className="d-flex gap-2 mt-2">
                <button onClick={() => setEditId(null)} className="btn-secondary u-flex1">{t("common.cancel")}</button>
                <button className="btn-gold u-flex1" onClick={save} disabled={saving}>{saving ? t("common.saving") : t("common.save")}</button>
              </div>
            </div>
          )}
        </div>
      ))}

      {!loading && !loadError && visible.length === 0 && (
        <div className="card ui-empty-msg">
          {query ? t("staff.noMatches") : filter === "active" ? t("staff.noActive") : t("staff.noFormer")}
        </div>
      )}


    </div>
  );
}

function FilterBtn({ active, onClick, children }: any) {
  return <button aria-pressed={active} onClick={onClick} className="workspace-button">{children}</button>;
}
