"use server";
import { readAll } from "@/lib/supabase/readAll";
import { figure, missingSalesDays, pctOf, spendFigure } from "@/lib/analytics/coverage";


import { createClient } from "@/lib/supabase/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { monthRange, isCalendarDate, berlinToday, mondayOfDate } from "@/lib/time/berlinDate";
import { shiftMinutes, payForMinutes } from "@/lib/pay/calculations";
import { wageMapForBranches, setWage } from "@/lib/pay/wages";
import { wageIssue, nextMinimumWage, MINIMUM_WAGE } from "@/lib/pay/legal";
import { activeBranchFor } from "@/lib/activeBranch";
import { rankOf } from "@/lib/auth/rank";

// Sanity cap per day: a typo like 1e15 would otherwise wreck every percentage and chart.
const MAX_DAILY_SALES = 1_000_000;

// Labor cost = Σ(hours worked × hourly wage). Labor cost % = labor ÷ sales.
// Managers enter daily sales + each person's wage. All branch-scoped, manager-only.

async function getMgr() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { supabase, user: null, role: null, branchId: null };
  const { data: p } = await supabase.from("users").select("role, branch_id").eq("id", user.id).single();
  return { supabase, user, role: p?.role ?? null, branchId: await activeBranchFor(supabase, p), homeBranchId: p?.branch_id ?? null };
}
function isManager(r?: string | null) {
  return ["manager", "branch_owner", "brand_owner", "super_admin"].includes(r || "");
}

export async function getLaborSummary() {
  const { supabase, user, role, branchId } = await getMgr();
  if (!user) return { ok: false, error: "Not logged in." };
  if (!isManager(role)) return { ok: false, error: "Managers only." };

  const { from: first, next } = monthRange();

  // Independent reads in parallel: wages (user_pay, see src/lib/pay/wages.ts), headcount,
  // this month's completed shifts, sales and deliveries.
  const today = berlinToday();
  const [wages, headcount, logsRes, salesRes, purchRes] = await Promise.all([
    wageMapForBranches(supabase, [branchId]),
    supabase.from("users").select("id, contract_type", { count: "exact" }).eq("branch_id", branchId),
    readAll(supabase.from("attendance_logs").select("user_id, work_date, duration_mins, breaks, clock_in, clock_out, status")
      .eq("branch_id", branchId).gte("work_date", first).lt("work_date", next).lte("work_date", today).eq("status", "complete").order("id")),
    readAll(supabase.from("daily_sales").select("amount, sale_date").eq("branch_id", branchId).gte("sale_date", first).lt("sale_date", next).lte("sale_date", today).order("id")),
    readAll(supabase.from("inventory_purchases").select("cost").eq("branch_id", branchId).gte("purchase_date", first).lt("purchase_date", next).lte("purchase_date", today).order("id")),
  ]);
  const wageOf: Record<string, number> = {};
  let withWage = 0;
  for (const [id, w] of Object.entries(wages)) { wageOf[id] = w ?? 0; if (w != null) withWage++; }
  const staffCount = headcount.count;
  // Mindestlohn check (warning only: trainees/interns can be exempt).
  let belowMinNow = 0, belowMinSoon = 0;
  for (const u of headcount.data || []) {
    const w = wageIssue(wages[u.id], u.contract_type, today);
    if (w?.kind === "below_now") belowMinNow++; else if (w) belowMinSoon++;
  }
  const nextMin = nextMinimumWage(today);

  // labor cost from completed attendance this month
  const { data: logs, error: logsError } = logsRes;
  if (logsError) return { ok: false, error: logsError.message };
  const paidByUser: Record<string, number> = {};
  for (const l of logs || []) paidByUser[l.user_id] = (paidByUser[l.user_id] || 0) + shiftMinutes(l).paidMin;
  const laborCost = Object.entries(paidByUser).reduce((sum, [id, minutes]) => sum + payForMinutes(minutes, wageOf[id] || 0), 0);
  const missingWageStaff = Object.keys(paidByUser).filter(id => wages[id] == null).length;

  // sales this month
  const { data: sales, error: salesError } = salesRes;
  if (salesError) return { ok: false, error: salesError.message };
  let monthSales = 0;
  for (const s of sales || []) monthSales += Number(s.amount) || 0;


  // inventory spend this month → food cost % (safe if the deliveries table doesn't exist yet)
  const { data: purch, error: purchErr } = purchRes;
  if (purchErr) return { ok: false, error: purchErr.message };
  // Release D: missing sales days, wages or delivery costs are never zero; ratios need complete inputs.
  const worked = (logs || []).filter(l => shiftMinutes(l).paidMin > 0).map(l => ({ branch_id: branchId ?? "", work_date: l.work_date }));
  const coverage = {
    sales: figure(monthSales, { salesDays: missingSalesDays(worked, (sales || []).map(s => ({ branch_id: branchId ?? "", sale_date: s.sale_date })), berlinToday()) }),
    labor: figure(laborCost, { wages: missingWageStaff }),
    spend: spendFigure(purch || []),
  };
  const monthInvSpend = coverage.spend.value;
  // Nothing recorded is "unknown", not 0%: sales with no clocked hours / no purchase entries
  // means the data is missing, so the ratio stays hidden ("—").
  const laborPct = worked.length ? pctOf(coverage.labor, coverage.sales) : null;
  const foodCostPct = (purch || []).length ? pctOf(coverage.spend, coverage.sales) : null; // purchases ÷ sales, labelled as such

  return {
    ok: true,
    laborCost: Math.round(laborCost),
    monthSales: sales?.length ? Math.round(monthSales) : null, // no sales entered = unknown ("—"), not €0
    recordedSalesDays: sales?.length || 0,
    laborPct,
    invSpend: (purch || []).length ? Math.round(monthInvSpend) : null, // no deliveries entered = unknown ("—"), not €0
    foodCostPct,
    staffCount: staffCount || 0,
    withWage,
    missingWageStaff,
    belowMinNow,
    belowMinSoon,
    nextMin,
    coverage,
  };
}

export async function setDailySales(saleDate: string, amount: number) {
  const { supabase, user, role, branchId } = await getMgr();
  if (!user) return { ok: false, error: "Not logged in." };
  if (!isManager(role)) return { ok: false, error: "Managers only." };
  if (!isCalendarDate(saleDate) || saleDate > berlinToday() || !Number.isFinite(amount) || amount < 0 || amount > MAX_DAILY_SALES) return { ok: false, error: "Invalid sales date or amount." };
  const { error } = await supabase
    .from("daily_sales")
    .upsert({ branch_id: branchId, sale_date: saleDate, amount }, { onConflict: "branch_id,sale_date" });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// Till CSV import (parsed in the browser by lib/sales/parseSalesCsv): one upsert per
// day, same rules as manual entry. Re-importing a day overwrites it, never doubles it.
export async function importDailySales(rows: { date: string; amount: number }[]) {
  const { supabase, user, role, branchId } = await getMgr();
  if (!user) return { ok: false as const, error: "Not logged in." };
  if (!isManager(role)) return { ok: false as const, error: "Managers only." };
  if (!branchId) return { ok: false as const, error: "No branch." };
  const today = berlinToday();
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 400 || new Set(rows.map((r) => r?.date)).size !== rows.length
    || !rows.every((r) => r && isCalendarDate(r.date) && r.date <= today && typeof r.amount === "number" && Number.isFinite(r.amount) && r.amount >= 0 && r.amount <= MAX_DAILY_SALES)) {
    return { ok: false as const, error: "Invalid sales date or amount." };
  }
  const { error } = await supabase.from("daily_sales")
    .upsert(rows.map((r) => ({ branch_id: branchId, sale_date: r.date, amount: r.amount })), { onConflict: "branch_id,sale_date" });
  if (error) return { ok: false as const, error: error.message };
  return { ok: true as const, count: rows.length };
}

export async function getRecentSales() {
  const { supabase, user, role, branchId } = await getMgr();
  if (!user) return { ok: false, error: "Not logged in.", sales: [] };
  if (!isManager(role)) return { ok: false, error: "Managers only.", sales: [] };
  const { data, error } = await supabase
    .from("daily_sales").select("id, sale_date, amount")
    .eq("branch_id", branchId).order("sale_date", { ascending: false }).limit(10);
  if (error) return { ok: false, error: error.message, sales: [] };
  return { ok: true, sales: data || [] };
}

export async function getStaffWages() {
  const { supabase, user, role, branchId } = await getMgr();
  if (!user) return { ok: false, error: "Not logged in.", staff: [] };
  if (!isManager(role)) return { ok: false, error: "Managers only.", staff: [] };
  const { data, error } = await readAll(supabase
    .from("users").select("id, full_name, team, contract_type").eq("branch_id", branchId).order("full_name").order("id"));
  if (error) return { ok: false, error: error.message, staff: [] };

  // Wages come from user_pay (item 18) and are stitched on here, so the shape
  // the page receives is unchanged.
  const wages = await wageMapForBranches(supabase, [branchId]);
  const { data: history, error: historyError } = await readAll(supabase.from("wage_history")
    .select("id,user_id,hourly_wage,effective_from,recorded_at").eq("branch_id", branchId)
    .order("effective_from", { ascending: false, nullsFirst: false }).order("id", { ascending: false }));
  if (historyError) return { ok: false, error: historyError.message, staff: [] };
  const staff = (data || []).map((s) => ({ ...s, hourly_wage: wages[s.id] ?? null,
    history: (history || []).filter(h => h.user_id === s.id) }));
  return { ok: true, staff };
}

export async function setStaffWage(userId: string, wage: number, effectiveFrom: string) {
  const { supabase, user, role, branchId } = await getMgr();
  if (!user) return { ok: false, error: "Not logged in." };
  if (!isManager(role)) return { ok: false, error: "Managers only." };
  if (!isCalendarDate(effectiveFrom) || effectiveFrom < "2000-01-01" || effectiveFrom > berlinToday() || !Number.isFinite(wage) || wage < 0) return { ok: false, error: "Enter a valid wage and its actual effective date." };
  if (userId === user.id) return { ok: false, error: "You can't set your own wage." };
  const { data: tgt } = await supabase.from("users").select("branch_id, role").eq("id", userId).single();
  if (!tgt || tgt.branch_id !== branchId) return { ok: false, error: "Not in your branch." };
  if (role !== "super_admin" && rankOf(tgt.role) >= rankOf(role)) return { ok: false, error: "You can only change people ranked below you." };

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { ok: false, error: "Wage history is not configured." };
  const admin = createAdminClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const res = await setWage(admin, userId, tgt.branch_id, wage, user.id, effectiveFrom);
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true };
}

// One wage for everyone in the branch who has none yet (e.g. a single house rate).
// Same rules as setStaffWage per person: never yourself, only people ranked below
// you, with the real effective date (never guessed). Existing wages are untouched.
export async function setWageForMissing(wage: number, effectiveFrom: string) {
  const { supabase, user, role, branchId } = await getMgr();
  if (!user) return { ok: false as const, error: "Not logged in." };
  if (!isManager(role)) return { ok: false as const, error: "Managers only." };
  if (!branchId) return { ok: false as const, error: "No branch." };
  if (!isCalendarDate(effectiveFrom) || effectiveFrom < "2000-01-01" || effectiveFrom > berlinToday() || !Number.isFinite(wage) || wage < 0 || wage >= 1000) return { ok: false as const, error: "Enter a valid wage and its actual effective date." };
  const [{ data: people, error }, wages] = await Promise.all([
    readAll(supabase.from("users").select("id, role").eq("branch_id", branchId).eq("status", "active").neq("role", "kiosk").order("id")),
    wageMapForBranches(supabase, [branchId]),
  ]);
  if (error) return { ok: false as const, error: error.message };
  const targets = (people || []).filter((p) => p.id !== user.id && wages[p.id] == null && (role === "super_admin" || rankOf(p.role) < rankOf(role)));
  if (!targets.length) return { ok: true as const, count: 0 };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { ok: false as const, error: "Wage history is not configured." };
  const admin = createAdminClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  let count = 0;
  for (const p of targets) { // ponytail: one RPC per person; fine for a branch, batch if hundreds
    const r = await setWage(admin, p.id, branchId, wage, user.id, effectiveFrom);
    if (!r.ok) return { ok: false as const, error: r.error, count };
    count++;
  }
  return { ok: true as const, count };
}

// Raise everyone paid below the legal minimum wage to exactly that minimum, effective from
// the day the rate came into force (a legal date, not a guess). Trainees/interns are skipped.
export async function raiseToMinimumWage() {
  const { supabase, user, role, branchId } = await getMgr();
  if (!user) return { ok: false as const, error: "Not logged in." };
  if (!isManager(role)) return { ok: false as const, error: "Managers only." };
  if (!branchId) return { ok: false as const, error: "No branch." };
  const today = berlinToday();
  const rate = [...MINIMUM_WAGE].reverse().find((m) => m.from <= today);
  if (!rate) return { ok: true as const, count: 0 };
  const [{ data: people, error }, wages] = await Promise.all([
    readAll(supabase.from("users").select("id, role, contract_type").eq("branch_id", branchId).eq("status", "active").neq("role", "kiosk").order("id")),
    wageMapForBranches(supabase, [branchId]),
  ]);
  if (error) return { ok: false as const, error: error.message };
  const targets = (people || []).filter((p) => p.id !== user.id && (role === "super_admin" || rankOf(p.role) < rankOf(role))
    && wageIssue(wages[p.id], p.contract_type, today)?.kind === "below_now");
  if (!targets.length) return { ok: true as const, count: 0 };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { ok: false as const, error: "Wage history is not configured." };
  const admin = createAdminClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  // The current wage is the one with the latest start date, so the raise must not start
  // before the person's current wage — otherwise it lands in history and changes nothing.
  const { data: pay } = await supabase.from("user_pay").select("user_id, effective_from").in("user_id", targets.map((p) => p.id));
  const since = new Map((pay || []).map((r) => [r.user_id as string, (r.effective_from as string | null) ?? ""]));
  let count = 0;
  for (const p of targets) {
    const from = (since.get(p.id) || "") > rate.from ? since.get(p.id)! : rate.from;
    const r = await setWage(admin, p.id, branchId, rate.eur, user.id, from);
    if (!r.ok) return { ok: false as const, error: r.error, count };
    count++;
  }
  return { ok: true as const, count };
}

// ── Monthly ops summary: one rollup of the month's key numbers + per-staff rows ──
export async function getMonthlySummary(month?: string) {
  const { supabase, user, role, branchId } = await getMgr();
  if (!user) return { ok: false, error: "Not logged in." };
  if (!isManager(role)) return { ok: false, error: "Managers only." };

  const { ym, from, to: monthEnd } = monthRange(month);
  // Actuals stop at Berlin today: future-dated records never count as current (review finding 9).
  const to = monthEnd < berlinToday() ? monthEnd : berlinToday();

  // All reads at once (they are independent): one round trip of latency instead of five.
  const [staffRes, monthWages, logsRes, salesRes, purchRes] = await Promise.all([
    readAll(supabase.from("users").select("id, full_name, team, contract_hours").eq("branch_id", branchId).order("id")),
    wageMapForBranches(supabase, [branchId]),
    readAll(supabase.from("attendance_logs")
      .select("user_id, work_date, duration_mins, breaks, clock_in, clock_out, late_mins, status")
      .eq("branch_id", branchId).gte("work_date", from).lte("work_date", to).eq("status", "complete").order("id")),
    readAll(supabase.from("daily_sales").select("amount, sale_date").eq("branch_id", branchId).gte("sale_date", from).lte("sale_date", to).order("id")),
    readAll(supabase.from("inventory_purchases").select("cost").eq("branch_id", branchId).gte("purchase_date", from).lte("purchase_date", to).order("id")),
  ]);
  const { data: staff, error: staffError } = staffRes;
  if (staffError) return { ok: false, error: staffError.message };
  const info: Record<string, any> = {};
  for (const s of staff || []) info[s.id] = { ...s, hourly_wage: monthWages[s.id] ?? null };

  const { data: logs, error: logsError } = logsRes;
  if (logsError) return { ok: false, error: logsError.message };

  const per: Record<string, { mins: number; shifts: number; late: number }> = {};
  let totalMins = 0, shifts = 0, lateShifts = 0;
  for (const l of logs || []) {
    const u = l.user_id;
    per[u] = per[u] || { mins: 0, shifts: 0, late: 0 };
    per[u].mins += shiftMinutes(l).paidMin;
    per[u].shifts += 1;
    if ((l.late_mins || 0) > 0) { per[u].late += 1; lateShifts++; }
    totalMins += shiftMinutes(l).paidMin;
    shifts += 1;
  }

  const { data: sales, error: salesError } = salesRes;
  if (salesError) return { ok: false, error: salesError.message };
  let monthSales = 0;
  for (const s of sales || []) monthSales += Number(s.amount) || 0;

  const { data: purch, error: purchErr } = purchRes;
  if (purchErr) return { ok: false, error: purchErr.message };
  const spend = spendFigure(purch || []); // deliveries without a cost are missing, not €0
  const foodSpend = spend.value;

  let laborCost = 0, overtimeHrs = 0, missingWage = 0;
  const rows = Object.keys(per).map((uid) => {
    const s = info[uid] || {};
    const hrs = Math.round((per[uid].mins / 60) * 10) / 10;
    const known = s.hourly_wage != null;
    const wage = s.hourly_wage || 0;
    if (!known && per[uid].mins > 0) missingWage++;
    laborCost += payForMinutes(per[uid].mins, wage);
    const contract = s.contract_hours || 0;
    const ot = contract > 0 ? Math.max(0, Math.round((hrs - contract) * 10) / 10) : 0;
    overtimeHrs += ot;
    return {
      name: s.full_name || "—", team: s.team || "—",
      hours: hrs, shifts: per[uid].shifts, late: per[uid].late,
      overtime: ot, laborCost: known ? payForMinutes(per[uid].mins, wage) : null,
    };
  }).sort((a, b) => b.hours - a.hours);

  const totalHours = Math.round((totalMins / 60) * 10) / 10;
  // Release D: ratios only on complete inputs (wages, delivery costs, sales on every open day).
  const worked = (logs || []).filter(l => shiftMinutes(l).paidMin > 0).map(l => ({ branch_id: branchId ?? "", work_date: l.work_date }));
  const coverage = {
    sales: figure(monthSales, { salesDays: missingSalesDays(worked, (sales || []).map(s => ({ branch_id: branchId ?? "", sale_date: s.sale_date })), berlinToday()) }),
    labor: figure(laborCost, { wages: missingWage }),
    spend,
  };
  const laborPct = worked.length ? pctOf(coverage.labor, coverage.sales) : null; // no hours recorded ≠ 0%
  const foodPct = (purch || []).length ? pctOf(coverage.spend, coverage.sales) : null; // no purchases recorded ≠ 0%
  const primePct = (laborPct != null && foodPct != null) ? Math.round((laborPct + foodPct) * 10) / 10 : null;
  const lateRate = shifts > 0 ? Math.round((lateShifts / shifts) * 1000) / 10 : null;

  return {
    ok: true, month: ym,
    sales: (sales || []).length ? Math.round(monthSales) : null, // nothing entered = unknown ("—"), not €0
    laborCost: Math.round(laborCost), laborPct,
    foodSpend: (purch || []).length ? Math.round(foodSpend) : null, foodPct, primePct, // no deliveries entered = unknown
    totalHours, shifts, lateShifts, lateRate,
    overtimeHrs: Math.round(overtimeHrs * 10) / 10,
    rows,
    hasSales: monthSales > 0, hasFood: spend.complete,
    coverage, complete: coverage.sales.complete && coverage.labor.complete && coverage.spend.complete,
  };
}

// ── Sales calendar (Reports): daily sales of the last 26 weeks for the heatmap (src/lib/sales/heatmap.ts) ──
export async function getSalesCalendar() {
  const { supabase, user, role, branchId } = await getMgr();
  if (!user) return { ok: false as const, error: "Not logged in." };
  if (!isManager(role)) return { ok: false as const, error: "Managers only." };
  const today = berlinToday(), from = mondayOfDate(today, -25);
  const { data, error } = await readAll(supabase.from("daily_sales").select("sale_date, amount").eq("branch_id", branchId).gte("sale_date", from).lte("sale_date", today).order("id"));
  if (error) return { ok: false as const, error: error.message };
  return { ok: true as const, today, rows: (data || []) as { sale_date: string; amount: number | null }[] };
}
