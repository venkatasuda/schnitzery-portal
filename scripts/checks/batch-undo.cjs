// Undo for batch use / waste (migration 20261211090000): own action only, within 2 minutes, latest action only,
// quantity and status restored, the waste entry removed, idempotent. Runs on the receiving-batches schema.
const assert = require('node:assert/strict'), fs = require('node:fs');
require('./receiving-batches.cjs')(async (db) => {
  const mig = fs.readFileSync('supabase/migrations/20261211090000_batch_action_undo.sql', 'utf8');
  await db.exec('reset role'); await db.exec(mig); await db.exec(mig);
  const one = async (sql, p) => (await db.query(sql, p)).rows[0];
  const a = (await one("select id from branches where name='A'")).id;
  const staff = (await one("select id from users where full_name='Staff'")).id, mgr = (await one("select id from users where full_name='Manager'")).id;
  await db.exec(`update users set status='active' where id='${mgr}'`);
  const batch = (await one(`insert into stock_batches(branch_id,product,category,qty,unit,expiry_date,logged_by) values('${a}','Cream','Dairy',4,'l','2030-01-01','${staff}') returning id`)).id;
  const login = (who) => db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${who}',false)`);
  const uid = (n) => `00000000-0000-0000-0000-${String(9000 + n).padStart(12, '0')}`;
  const consume = (n, action, qty, note) => db.query('select public.consume_stock_batch($1,$2,$3,$4,$5,$6)', [a, batch, uid(n), action, qty, note]);
  const undo = (n) => db.query('select public.undo_stock_batch_action($1,$2)', [a, uid(n)]);
  const state = async () => { await db.exec('reset role'); const r = await one('select remaining_qty::float q, status from stock_batches where id=$1', [batch]); return r; };

  await login(staff); await consume(1, 'discarded', 4, 'Dropped on floor');
  assert.deepEqual(await state(), { q: 0, status: 'discarded' });
  const wasteBefore = (await one("select count(*)::int n from waste_log where note like 'Batch %Dropped on floor'")).n;
  await login(mgr); await assert.rejects(undo(1), /Batch unavailable/, 'Only the person who recorded it');
  await login(staff); await undo(1); await undo(1);
  assert.deepEqual(await state(), { q: 4, status: 'active' }, 'Quantity back, batch reopened');
  assert.equal((await one("select count(*)::int n from waste_log where note like 'Batch %Dropped on floor'")).n, wasteBefore - 1, 'Waste entry removed');
  assert.ok((await one('select undone_at from stock_batch_actions where id=$1', [uid(1)])).undone_at, 'Action kept, marked undone');

  await login(staff); await consume(2, 'used', 1, 'Kitchen'); await consume(3, 'used', 1, 'Kitchen');
  await assert.rejects(undo(2), /no longer possible/, 'Only the latest action');
  await undo(3); assert.equal((await state()).q, 3);
  await db.exec(`reset role;update stock_batch_actions set recorded_at=now()-interval '3 minutes' where id='${uid(2)}'`);
  await login(staff); await assert.rejects(undo(2), /Undo time has passed/);
  await db.exec('reset role');
  console.log('Batch undo: own action, 2-minute window, latest only, quantity/status/waste restored, idempotent.');
}).catch((e) => { console.error(e); process.exitCode = 1; });
