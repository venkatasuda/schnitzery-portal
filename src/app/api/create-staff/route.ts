import { createClient } from "@/lib/supabase/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { canCreateRole } from "@/lib/auth/rank";
import { activeBranchFor } from "@/lib/activeBranch";

// ============================================================
// SECURE SERVER ROUTE — creates a staff login + users row.
// Uses the SERVICE-ROLE key, which has admin powers and MUST
// only ever run on the server (here). Never expose it client-side.
// Flow: verify caller is a manager → create auth user → create
// users row → return result.
// ============================================================

// Every role the system understands. An unrecognised string written into
// users.role produces an account that fails every isManager() check and shows
// no role label — broken in a way that is hard to spot. Keep in sync with the
// CHECK constraint on users.role.
const VALID_ROLES = ["staff", "manager", "branch_owner", "brand_owner", "super_admin", "kiosk"];
const MIN_PASSWORD = 10;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Rejects the handful of passwords people actually pick when told "10 characters".
const WEAK_PASSWORDS = [
  "password12", "1234567890", "qwertyuiop", "schnitzery", "schnitzery1",
  "welcome123", "letmein123", "changeme12",
];

export async function POST(request: Request) {
  // 1. Verify the CALLER is logged in and is a manager (uses the
  //    normal RLS client + their session cookie — NOT the admin key).
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Not logged in." }, { status: 401 });
  }
  const { data: me } = await supabase
    .from("users").select("role, branch_id").eq("id", user.id).single();
  // Active branch from the header picker, validated against the caller's access.
  const meBranch = me ? await activeBranchFor(supabase, me) : null;

  if (!me || !["manager", "branch_owner", "brand_owner", "super_admin"].includes(me.role)) {
    return NextResponse.json({ ok: false, error: "Managers only." }, { status: 403 });
  }

  // Every staff account needs a branch (no orphan accounts that can log in but see nothing).
  if (!meBranch) return NextResponse.json({ ok: false, error: "Choose a branch at the top first." }, { status: 400 });

  // 2. Parse and validate the form data
  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 });
  const { password, full_name, team, role, employee_code, contract_type, contract_hours, phone } = body;

  for (const key of ["full_name", "team", "employee_code", "contract_type", "phone"]) {
    if (body[key] != null && (typeof body[key] !== "string" || body[key].length > 256)) return NextResponse.json({ ok: false, error: "Invalid staff details." }, { status: 400 });
  }
  if (contract_hours != null && contract_hours !== "" && (!Number.isFinite(Number(contract_hours)) || Number(contract_hours) < 0 || Number(contract_hours) > 744)) return NextResponse.json({ ok: false, error: "Invalid contract hours." }, { status: 400 });

  // Normalise the address the same way loginThrottle does, so the throttle
  // records actually match the account they are meant to protect.
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

  if (!email || !password) return NextResponse.json({ ok: false, error: "Email and password are required." }, { status: 400 });
  if (!EMAIL_RE.test(email)) return NextResponse.json({ ok: false, error: "That doesn't look like a valid email address." }, { status: 400 });
  if (typeof password !== "string" || password.length < MIN_PASSWORD) {
    return NextResponse.json({ ok: false, error: `Password must be at least ${MIN_PASSWORD} characters.` }, { status: 400 });
  }
  if (WEAK_PASSWORDS.includes(password.toLowerCase())) {
    return NextResponse.json({ ok: false, error: "That password is too easy to guess — pick another." }, { status: 400 });
  }

  const newRole = role || "staff";
  if (!VALID_ROLES.includes(newRole)) {
    return NextResponse.json({ ok: false, error: "Unknown role." }, { status: 400 });
  }
  // Only owners may create other managers/owners
  if (!canCreateRole(me.role, newRole)) {
    return NextResponse.json({ ok: false, error: "You're not allowed to create that role." }, { status: 403 });
  }
  if (!meBranch) return NextResponse.json({ ok: false, error: "A branch must be assigned before creating staff." }, { status: 400 });

  // 3. Admin client (service-role key — server only)
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!serviceKey || !url) {
    return NextResponse.json({ ok: false, error: "Server not configured (missing service key)." }, { status: 500 });
  }
  const admin = createAdminClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  // 3b. Auto-generate an employee code when the manager left it blank.
  // Format: <BRANCH CODE>-<next number in that branch>, e.g. STG-001. This is a
  // DEFAULT only — a manager can type their own code, and edit it later. The
  // prefix comes from branches.code (editable), so the scheme stays flexible.
  // ponytail: next-number is max+1; a rare double-add could collide — fine for a
  // single branch, add a unique index + retry if it ever bites.
  let code = typeof employee_code === "string" ? employee_code.trim() : "";
  if (!code) {
    const { data: br } = await admin.from("branches").select("code, name").eq("id", meBranch).single();
    const prefix = ((br?.code || (br?.name || "EMP").replace(/[^A-Za-z]/g, "").slice(0, 3)) || "EMP").toUpperCase();
    const { data: existing } = await admin
      .from("users").select("employee_code").eq("branch_id", meBranch).ilike("employee_code", `${prefix}-%`);
    let max = 0;
    for (const r of existing || []) {
      const m = /-(\d+)\s*$/.exec(r.employee_code || "");
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    code = `${prefix}-${String(max + 1).padStart(3, "0")}`;
  }

  // 4. Create the auth user (email confirmed so they can log in immediately)
  const { data: created, error: authErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name },
  });
  if (authErr) {
    return NextResponse.json({ ok: false, error: authErr.message }, { status: 400 });
  }
  const newId = created.user?.id;
  if (!newId) return NextResponse.json({ ok: false, error: "Could not create user." }, { status: 500 });

  // 5. Create / update their users row (a DB trigger may already insert a base
  //    row on signup, so upsert to be safe). Assign to the manager's branch.
  const { error: rowErr } = await admin.from("users").upsert({
    id: newId,
    email,
    full_name: full_name || null,
    team: team || null,
    role: newRole,
    employee_code: code || null,
    contract_type: contract_type || null,
    contract_hours: contract_hours == null || contract_hours === "" || Number.isNaN(Number(contract_hours)) ? null : Number(contract_hours),
    phone: phone || null,
    branch_id: meBranch,
    status: "active",
  });
  if (rowErr) {
    // best-effort cleanup so we don't leave an orphan auth user
    const cleanup = await admin.auth.admin.deleteUser(newId).catch(() => ({ error: { message: "Cleanup request failed" } }));
    if (cleanup.error) console.error("create-staff: orphan auth-user cleanup failed for", newId);
    return NextResponse.json({ ok: false, error: rowErr.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true, id: newId });
}
