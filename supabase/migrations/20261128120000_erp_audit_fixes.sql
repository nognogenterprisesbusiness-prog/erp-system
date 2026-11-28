-- ERP audit fixes (2026-11-28):
-- 1. Include non-reversed asset operating expenses (fuel, oil, maintenance, repairs) in company dashboard total_expenses.
-- 2. Harden archive_asset to block archiving when approved/checked-out requests exist and remove stale driver_truck_assignments.
-- 3. Harden set_driver_truck to reject vehicles that are under_maintenance, out_of_service, or retired.
-- 4. Drop unused/orphaned vehicle_details columns (manufacture_year, current_mileage) while preserving all existing rows.

CREATE OR REPLACE FUNCTION public.get_dashboard_totals()
RETURNS TABLE(
  total_sales numeric,
  total_expenses numeric,
  total_material_value numeric,
  unvalued_stock bigint,
  unvalued_expenses bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
begin
  if (select auth.uid()) is null or not private.has_any_role(array['admin','finance']::public.app_role[]) then
    raise exception 'Not authorized to view financial totals' using errcode = '42501';
  end if;
  return query
  with costs as (
    select t.cost_total as amount from public.inventory_transactions t
    where t.transaction_type = 'MATERIAL_CONSUMPTION' and t.project_id is not null
      and not exists (select 1 from public.inventory_transactions r where r.reversal_of = t.id)
    union all
    select a.cost_total from public.project_attendance a
    where not exists (select 1 from public.project_attendance_reversals r where r.attendance_id = a.id)
    union all
    select u.cost_total from public.project_equipment_usage u
    where not exists (select 1 from public.project_equipment_usage_reversals r where r.usage_id = u.id)
    union all
    select e.amount from public.project_additional_expenses e
    where not exists (select 1 from public.project_expense_reversals r where r.expense_id = e.id)
    union all
    select ae.amount from public.asset_expenses ae
    where ae.reversed_at is null
    union all
    select t.cost_total from public.inventory_stock_counts c
    join public.inventory_locations l on l.id = c.inventory_location_id
    join public.project_sites s on s.id = l.project_site_id
    join public.inventory_transactions t on t.id = c.transaction_id
    where c.status = 'approved'
      and not exists (select 1 from public.inventory_transactions r where r.reversal_of = t.id)
    union all
    select v.cost_total from public.inventory_transfer_variances v
    join public.inventory_transfer_items i on i.id = v.transfer_item_id
    join public.inventory_transfers tr on tr.id = i.transfer_id
    join public.inventory_locations src on src.id = tr.source_location_id
    join public.inventory_locations dst on dst.id = tr.destination_location_id
    where src.project_site_id is not null or dst.project_site_id is not null
  ), expenses as (
    select sum(c.amount) as total, count(*) filter (where c.amount is null) as unknown from costs c
  ), stock as (
    select sum(v.total_value) as total,
      count(*) filter (where v.quantity_on_hand > 0 and v.total_value is null) as unknown
    from public.inventory_valuations v
  )
  select (select coalesce(sum(i.amount), 0) from public.client_invoices i where i.status = 'issued'),
    case when e.unknown > 0 then null::numeric else coalesce(e.total, 0) end,
    case when s.unknown > 0 then null::numeric else coalesce(s.total, 0) end,
    s.unknown, e.unknown
  from expenses e cross join stock s;
end;
$$;

CREATE OR REPLACE FUNCTION public.archive_asset(p_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
declare v_actor uuid := (select auth.uid()); v_old public.assets;
begin
  if v_actor is null or not private.can_manage_assets() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if char_length(trim(p_reason)) not between 3 and 500 then
    raise exception 'archive reason is required' using errcode = '22023';
  end if;
  select * into v_old from public.assets where id = p_id and archived_at is null for update;
  if v_old.id is null then
    raise exception 'asset not found or already archived' using errcode = 'P0002';
  end if;
  if v_old.status in ('assigned','in_use') then
    raise exception 'an assigned or in-use asset cannot be archived' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.equipment_requests
    where asset_id = p_id and status in ('approved', 'checked_out')
  ) then
    raise exception 'an asset with an approved or checked-out request cannot be archived' using errcode = '22023';
  end if;
  delete from public.driver_truck_assignments where asset_id = p_id;
  update public.assets
    set status = 'retired', archived_at = now(), archived_by = v_actor, updated_by = v_actor
    where id = p_id;
  perform private.record_asset_event(
    p_id, 'archived', v_old.status, 'retired',
    v_old.current_location_id, v_old.current_location_id,
    trim(p_reason), '{}'::jsonb, v_actor
  );
end;
$$;

CREATE OR REPLACE FUNCTION public.set_driver_truck(p_driver_id uuid, p_asset_id uuid DEFAULT NULL::uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
begin
  if not private.has_any_role(array['admin']::public.app_role[]) then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  perform 1 from public.profiles where id=p_driver_id for update;
  if not exists (select 1 from public.user_roles where user_id=p_driver_id and role='driver') then
    raise exception 'Choose a driver account' using errcode='22023';
  end if;
  if p_asset_id is null then
    delete from public.driver_truck_assignments where driver_id=p_driver_id;
    return;
  end if;
  perform 1 from public.assets where id=p_asset_id and asset_kind='vehicle'
    and archived_at is null and status in ('available', 'assigned', 'in_use') for share;
  if not found then raise exception 'Choose an active vehicle' using errcode='22023'; end if;
  insert into public.driver_truck_assignments(driver_id,asset_id,assigned_by)
  values(p_driver_id,p_asset_id,auth.uid())
  on conflict(driver_id) do update set asset_id=excluded.asset_id, assigned_by=excluded.assigned_by,
    id=gen_random_uuid(), assigned_at=now()
  where driver_truck_assignments.asset_id <> excluded.asset_id;
end;
$$;

ALTER TABLE public.vehicle_details
  DROP COLUMN IF EXISTS manufacture_year,
  DROP COLUMN IF EXISTS current_mileage;
