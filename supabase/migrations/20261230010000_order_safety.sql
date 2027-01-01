-- sent = approved; only notifications record submission to SOLAPI.
alter table public.order_lines
  add column received_expiry date,
  add column received_lot text;
alter table public.orders add column received_by uuid references auth.users(id) on delete set null;
create index notifications_by_order on public.notifications (order_id, created_at desc);

-- Keep RLS reads, but require transaction-scoped validation for mutations.
revoke insert, update, delete on public.orders, public.order_lines, public.notifications from public, anon, authenticated;

create function public.save_order_draft(p_order uuid, p_lines jsonb, p_note text, p_approve boolean)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_order public.orders;
  l jsonb;
  qty int;
begin
  select * into v_order from orders where id = p_order for update;
  perform assert_member(v_order.clinic_id);
  if v_order.status <> 'draft' then raise exception '이미 처리한 발주입니다.'; end if;
  if jsonb_array_length(p_lines) is distinct from (select count(*) from order_lines where order_id = p_order)
    or jsonb_array_length(p_lines) <> (select count(distinct (x->>'id')::uuid) from jsonb_array_elements(p_lines) x)
  then raise exception '발주 품목이 변경되었습니다. 새로고침해 주세요.'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    qty := (l->>'quantity')::int;
    if qty is null or qty < 0 then raise exception '발주 수량을 확인해 주세요.'; end if;
    if qty = 0 then
      delete from order_lines where order_id = p_order and id = (l->>'id')::uuid;
    else
      update order_lines set quantity = qty where order_id = p_order and id = (l->>'id')::uuid;
    end if;
    if not found then raise exception '발주 품목을 찾을 수 없습니다.'; end if;
  end loop;
  if not exists (select from order_lines where order_id = p_order) then
    raise exception '최소 한 품목을 남기거나 발주안을 취소하세요.';
  end if;
  if p_approve and (not exists (select from suppliers where id = v_order.supplier_id and clinic_id = v_order.clinic_id and active)
    or exists (select from order_lines l1 join items i on i.id = l1.item_id where l1.order_id = p_order
      and (i.clinic_id <> v_order.clinic_id or i.supplier_id is distinct from v_order.supplier_id or not i.active)))
  then raise exception '거래처 또는 품목 정보가 변경되었습니다. 취소 후 다시 생성하세요.'; end if;
  update orders set note = nullif(trim(p_note), ''),
    status = case when p_approve then 'sent' else 'draft' end,
    sent_at = case when p_approve then now() end,
    approved_by = case when p_approve then auth.uid() end
  where id = p_order;
end;
$$;

-- Compare the last attempt seen by the operator. A second click or stale page cannot send again.
create function public.claim_order_message(p_order uuid, p_previous uuid, p_phone text, p_body text)
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_order public.orders;
  previous public.notifications;
  attempt uuid;
begin
  select * into v_order from orders where id = p_order for update;
  perform assert_member(v_order.clinic_id);
  if v_order.status <> 'sent' or v_order.sent_at is null or v_order.sent_at <= now() - interval '168 hours'
    then raise exception '발주 확인 링크가 만료되었거나 처리된 발주입니다.'; end if;
  if not exists (select from suppliers where id = v_order.supplier_id and clinic_id = v_order.clinic_id and active and phone = p_phone)
    then raise exception '거래처 연락처를 다시 확인하세요.'; end if;
  select * into previous from notifications where order_id = p_order and kind = 'order_request'
    order by created_at desc limit 1;
  if previous.id is distinct from p_previous or previous.created_at > now() -
    (case when previous.status = 'pending' then interval '5 minutes' else interval '30 seconds' end)
    then raise exception '최근 발송 기록을 확인하고 잠시 후 다시 시도하세요.'; end if;
  insert into notifications (clinic_id, order_id, kind, to_phone, body, created_at)
    values (v_order.clinic_id, p_order, 'order_request', p_phone, p_body, clock_timestamp()) returning id into attempt;
  return attempt;
end;
$$;

create function public.finish_order_message(p_attempt uuid, p_status text, p_error text)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update notifications set status = p_status, error = left(p_error, 300)
    where id = p_attempt and kind = 'order_request' and status = 'pending' and is_clinic_member(clinic_id);
  if not found then raise exception '발송 기록을 저장하지 못했습니다.'; end if;
end;
$$;

create function public.cancel_order(p_order uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform 1 from orders where id = p_order and is_clinic_member(clinic_id) for update;
  if not found then raise exception '발주를 찾을 수 없습니다.'; end if;
  if exists (select from notifications where order_id = p_order and status = 'pending' and created_at > now() - interval '30 seconds')
    then raise exception '발송 처리 중입니다. 30초 후 다시 확인하세요.'; end if;
  update orders set status = 'cancelled', cancelled_at = now(), confirm_token = gen_random_uuid()
    where id = p_order and status in ('draft', 'sent', 'confirmed');
  if not found then raise exception '이미 처리한 발주입니다.'; end if;
end;
$$;

revoke all on function public.save_order_draft(uuid,jsonb,text,boolean), public.claim_order_message(uuid,uuid,text,text),
  public.finish_order_message(uuid,text,text), public.cancel_order(uuid) from public, anon;
grant execute on function public.save_order_draft(uuid,jsonb,text,boolean), public.claim_order_message(uuid,uuid,text,text),
  public.finish_order_message(uuid,text,text), public.cancel_order(uuid) to authenticated;
create or replace function public.generate_order_drafts(p_clinic uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_order uuid;
  v_count int := 0;
begin
  perform assert_member(p_clinic);
  perform 1 from clinics where id = p_clinic for update;
  for r in
    select s.id as item_id, s.supplier_id, s.reorder_qty
    from item_stock s
    join suppliers sp on sp.id = s.supplier_id and sp.active and sp.clinic_id = p_clinic
    where s.clinic_id = p_clinic
      and s.active
      and s.usable < s.safety_stock
      and s.on_order = 0
  loop
    select id into v_order from orders
      where clinic_id = p_clinic and supplier_id = r.supplier_id and status = 'draft'
      order by created_at limit 1 for update;
    if v_order is null then
      insert into orders (clinic_id, supplier_id) values (p_clinic, r.supplier_id)
        returning id into v_order;
    end if;
    insert into order_lines (order_id, item_id, quantity)
      values (v_order, r.item_id, r.reorder_qty)
      on conflict (order_id, item_id) do nothing;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.receive_order(p_order uuid, p_lines jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_clinic uuid;
  v_status text;
  l jsonb;
  v_item uuid;
  v_qty int;
  v_exp date;
  v_lotno text;
begin
  select clinic_id, status into v_clinic, v_status from orders where id = p_order for update;
  if v_clinic is null then
    raise exception '발주를 찾을 수 없습니다';
  end if;
  perform assert_member(v_clinic);
  if v_status not in ('sent', 'confirmed') then
    raise exception '승인된 발주만 입고 처리할 수 있습니다';
  end if;

  if jsonb_array_length(p_lines) is distinct from (select count(*) from order_lines where order_id = p_order)
    or jsonb_array_length(p_lines) <> (select count(distinct (x->>'line_id')::uuid) from jsonb_array_elements(p_lines) x)
    or not exists (select from jsonb_array_elements(p_lines) x where (x->>'quantity')::int > 0)
  then raise exception '발주 품목마다 수량을 입력하고 최소 한 품목을 입고하세요.'; end if;
  perform 1 from clinics where id = v_clinic for update;
  for l in select * from jsonb_array_elements(p_lines) loop
    v_qty := coalesce((l->>'quantity')::int, -1);
    v_exp := nullif(l->>'expiry_date', '')::date;
    v_lotno := nullif(trim(coalesce(l->>'lot_no', '')), '');
    if v_qty < 0 then
      raise exception '수량이 올바르지 않습니다';
    end if;

    update order_lines set received_quantity = v_qty, received_expiry = v_exp, received_lot = v_lotno
      where id = (l->>'line_id')::uuid and order_id = p_order
      returning item_id into v_item;
    if v_item is null or not exists (select from items where id = v_item and clinic_id = v_clinic) then
      raise exception '발주 품목을 찾을 수 없습니다';
    end if;

    if v_qty > 0 then
      update stock_lots set quantity = quantity + v_qty, updated_at = now()
        where clinic_id = v_clinic and item_id = v_item
          and expiry_date is not distinct from v_exp
          and lot_no is not distinct from v_lotno;
      if not found then
        insert into stock_lots (clinic_id, item_id, expiry_date, lot_no, quantity)
          values (v_clinic, v_item, v_exp, v_lotno, v_qty);
      end if;
    end if;
  end loop;

  update orders set status = 'received', received_at = now(), received_by = auth.uid() where id = p_order;
end;
$$;

-- 거래처(영업사원)용: 토큰으로 발주 조회 (로그인 불필요)
create or replace function public.get_order_by_token(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'status', o.status,
    'clinic_name', c.name,
    'clinic_phone', c.phone,
    'supplier_company', s.company,
    'rep_name', s.rep_name,
    'sent_at', o.sent_at,
    'confirmed_at', o.confirmed_at,
    'note', o.note,
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', i.name, 'spec', i.spec, 'unit', i.unit, 'manufacturer', i.manufacturer,
        'quantity', ol.quantity) order by i.name)
      from order_lines ol join items i on i.id = ol.item_id
      where ol.order_id = o.id and i.clinic_id = o.clinic_id), '[]'::jsonb)
  )
  from orders o
  join clinics c on c.id = o.clinic_id
  join suppliers s on s.id = o.supplier_id and s.clinic_id = o.clinic_id
  where o.confirm_token = p_token and o.status in ('sent', 'confirmed') and o.sent_at > now() - interval '168 hours';
$$;

-- 거래처(영업사원)용: 주문 확인 처리
create or replace function public.confirm_order_by_token(p_token uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update orders set status = 'confirmed', confirmed_at = now()
    where confirm_token = p_token and status = 'sent' and sent_at > now() - interval '168 hours';
  return found;
end;
$$;
