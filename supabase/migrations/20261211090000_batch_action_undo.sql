-- Undo for "Record use" / "Record waste" on a stock batch (Venky, 11 Dec 2026, inspired by the Vessa undo bar).
-- Only the person who recorded it, only within 2 minutes, only the latest action on that batch, only actions made
-- through consume_stock_batch (production / POS consumption have their own reversal). The batch gets its quantity
-- back and reopens; the waste entry it created is removed (stock_events keeps the evidence of insert and delete).
-- The action row stays, marked undone. Additive; run once in production before merging; safe to run twice.
begin;

alter table public.stock_batch_actions add column if not exists undone_at timestamptz;
alter table public.stock_batch_actions add column if not exists undone_by uuid references public.users(id);

create or replace function private.undo_stock_batch_action(p_branch uuid, p_action uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.stock_batch_actions%rowtype; b public.stock_batches%rowtype; w uuid;
begin
  if not exists (select 1 from public.users where id = auth.uid() and status = 'active')
     or not exists (select 1 from public.accessible_branch_ids() x where x = p_branch) then
    raise exception 'Batch unavailable' using errcode = '42501'; end if;
  select * into a from public.stock_batch_actions where id = p_action and branch_id = p_branch for update;
  if not found or a.actor_id <> auth.uid() then raise exception 'Batch unavailable' using errcode = '42501'; end if;
  if a.action not in ('used', 'discarded') or not (a.request ?& array['branch', 'batch', 'action', 'qty', 'note']) then
    raise exception 'This action cannot be undone here' using errcode = '23505'; end if;
  if a.undone_at is not null then return; end if; -- idempotent: a second tap does nothing
  if a.recorded_at < now() - interval '2 minutes' then raise exception 'Undo time has passed' using errcode = '23505'; end if;
  select * into b from public.stock_batches where id = a.batch_id and branch_id = p_branch for update;
  if not found then raise exception 'Batch unavailable' using errcode = '42501'; end if;
  if exists (select 1 from public.stock_batch_actions x where x.batch_id = a.batch_id and x.id <> a.id and x.undone_at is null and x.recorded_at > a.recorded_at) then
    raise exception 'The batch changed since; undo is no longer possible' using errcode = '23505'; end if;
  update public.stock_batches set remaining_qty = b.remaining_qty + a.qty, status = 'active', closed_by = null, closed_at = null where id = b.id;
  if a.action = 'discarded' then
    select id into w from public.waste_log
      where branch_id = b.branch_id and logged_by = a.actor_id and qty = a.qty and note = concat('Batch ', b.id, ' · ', a.note)
      order by work_date desc limit 1; -- same note + qty + person: the entry this action created
    if w is not null then delete from public.waste_log where id = w; end if;
  end if;
  update public.stock_batch_actions set undone_at = now(), undone_by = auth.uid() where id = a.id;
end $$;
revoke all on function private.undo_stock_batch_action(uuid, uuid) from public, anon;
grant execute on function private.undo_stock_batch_action(uuid, uuid) to authenticated;
create or replace function public.undo_stock_batch_action(p_branch uuid, p_action uuid) returns void
language sql security invoker set search_path = '' as $$ select private.undo_stock_batch_action(p_branch, p_action) $$;
revoke all on function public.undo_stock_batch_action(uuid, uuid) from public, anon;
grant execute on function public.undo_stock_batch_action(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
