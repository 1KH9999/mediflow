-- 아이솔 초기 스키마
-- 병원(clinic) 단위로 모든 데이터가 분리되며, RLS로 소속 병원 데이터만 접근 가능.

create extension if not exists pgcrypto;

-- ───────────────────────── 테이블 ─────────────────────────

create table public.clinics (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  business_no text,
  phone text,                       -- 원장/실장 알림 받을 번호
  expiry_alert_days int not null default 60,  -- 유효기간 임박 기준(일)
  created_at timestamptz not null default now()
);

create table public.clinic_members (
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'staff' check (role in ('owner', 'staff')),
  display_name text,
  created_at timestamptz not null default now(),
  primary key (clinic_id, user_id)
);
create index on public.clinic_members (user_id);

-- 거래처(영업사원)
create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  company text not null,
  rep_name text,
  phone text not null,
  memo text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index on public.suppliers (clinic_id);

-- 품목(의료기기)
create table public.items (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  name text not null,
  manufacturer text,
  spec text,                        -- 규격 (예: 1cc, 2ml)
  unit text not null default '개',  -- 단위 (시린지, 박스 ...)
  safety_stock int not null default 0 check (safety_stock >= 0),
  reorder_qty int not null default 1 check (reorder_qty > 0),
  supplier_id uuid references public.suppliers(id) on delete set null,
  memo text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index on public.items (clinic_id);
create unique index items_clinic_name_spec_uq on public.items (clinic_id, name, coalesce(spec, ''));

-- 재고 로트 (유효기간별 수량)
create table public.stock_lots (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  expiry_date date,
  lot_no text,
  quantity int not null check (quantity >= 0),
  updated_at timestamptz not null default now()
);
create index on public.stock_lots (clinic_id, item_id);
create index on public.stock_lots (clinic_id, expiry_date);

-- 실사 기록
create table public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  counted_by uuid references auth.users(id) on delete set null,
  counted_at timestamptz not null default now(),
  note text
);
create index on public.stock_counts (clinic_id, counted_at desc);

create table public.stock_count_lines (
  id uuid primary key default gen_random_uuid(),
  count_id uuid not null references public.stock_counts(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  expiry_date date,
  lot_no text,
  quantity_before int not null,
  quantity_after int not null
);
create index on public.stock_count_lines (count_id);

-- 발주
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  supplier_id uuid not null references public.suppliers(id) on delete restrict,
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'confirmed', 'received', 'cancelled')),
  note text,
  confirm_token uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now(),
  approved_by uuid references auth.users(id) on delete set null,
  sent_at timestamptz,
  confirmed_at timestamptz,
  received_at timestamptz,
  cancelled_at timestamptz
);
create index on public.orders (clinic_id, status);

create table public.order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete restrict,
  quantity int not null check (quantity > 0),
  received_quantity int,
  unique (order_id, item_id)
);
create index on public.order_lines (item_id);

-- 알림 발송 기록 (알림톡/문자 outbox)
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  kind text not null,               -- order_request | low_stock ...
  to_phone text not null,
  body text not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  error text,
  created_at timestamptz not null default now()
);
create index on public.notifications (clinic_id, created_at desc);

-- ───────────────────────── 권한 헬퍼 ─────────────────────────

create or replace function public.is_clinic_member(p_clinic uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.clinic_members
    where clinic_id = p_clinic and user_id = auth.uid()
  );
$$;

create or replace function public.assert_member(p_clinic uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_clinic_member(p_clinic) then
    raise exception '권한이 없습니다' using errcode = '42501';
  end if;
end;
$$;

-- ───────────────────────── RLS ─────────────────────────

alter table public.clinics enable row level security;
alter table public.clinic_members enable row level security;
alter table public.suppliers enable row level security;
alter table public.items enable row level security;
alter table public.stock_lots enable row level security;
alter table public.stock_counts enable row level security;
alter table public.stock_count_lines enable row level security;
alter table public.orders enable row level security;
alter table public.order_lines enable row level security;
alter table public.notifications enable row level security;

create policy clinics_rw on public.clinics
  for all using (public.is_clinic_member(id)) with check (public.is_clinic_member(id));

create policy members_read on public.clinic_members
  for select using (public.is_clinic_member(clinic_id));

create policy suppliers_rw on public.suppliers
  for all using (public.is_clinic_member(clinic_id)) with check (public.is_clinic_member(clinic_id));
create policy items_rw on public.items
  for all using (public.is_clinic_member(clinic_id)) with check (public.is_clinic_member(clinic_id));
create policy lots_rw on public.stock_lots
  for all using (public.is_clinic_member(clinic_id)) with check (public.is_clinic_member(clinic_id));
create policy counts_read on public.stock_counts
  for select using (public.is_clinic_member(clinic_id));
create policy count_lines_read on public.stock_count_lines
  for select using (exists (
    select 1 from public.stock_counts c where c.id = count_id and public.is_clinic_member(c.clinic_id)));
create policy orders_rw on public.orders
  for all using (public.is_clinic_member(clinic_id)) with check (public.is_clinic_member(clinic_id));
create policy order_lines_rw on public.order_lines
  for all using (exists (
    select 1 from public.orders o where o.id = order_id and public.is_clinic_member(o.clinic_id)))
  with check (exists (
    select 1 from public.orders o where o.id = order_id and public.is_clinic_member(o.clinic_id)));
create policy notifications_rw on public.notifications
  for all using (public.is_clinic_member(clinic_id)) with check (public.is_clinic_member(clinic_id));

-- ───────────────────────── 뷰 ─────────────────────────

-- 품목별 현재 재고 합계 + 진행 중 발주 수량
create or replace view public.item_stock with (security_invoker = true) as
select
  i.*,
  coalesce((select sum(l.quantity) from public.stock_lots l where l.item_id = i.id), 0)::int as on_hand,
  coalesce((
    select sum(ol.quantity) from public.order_lines ol
    join public.orders o on o.id = ol.order_id
    where ol.item_id = i.id and o.status in ('draft', 'sent', 'confirmed')
  ), 0)::int as on_order,
  (select min(l.expiry_date) from public.stock_lots l
    where l.item_id = i.id and l.quantity > 0) as nearest_expiry
from public.items i;

-- ───────────────────────── 함수 ─────────────────────────

-- 병원 생성 (가입 직후 1회)
create or replace function public.create_clinic(
  p_name text, p_business_no text, p_phone text, p_display_name text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다';
  end if;
  if exists (select 1 from clinic_members where user_id = auth.uid()) then
    raise exception '이미 병원에 소속되어 있습니다';
  end if;
  insert into clinics (name, business_no, phone)
    values (p_name, nullif(p_business_no, ''), nullif(p_phone, ''))
    returning id into v_id;
  insert into clinic_members (clinic_id, user_id, role, display_name)
    values (v_id, auth.uid(), 'owner', p_display_name);
  return v_id;
end;
$$;

-- 안전재고 미만 품목을 거래처별 발주안(draft)으로 생성.
-- 이미 진행 중(draft/sent/confirmed) 발주에 포함된 품목은 제외. 생성/추가된 품목 수 반환.
create or replace function public.generate_order_drafts(p_clinic uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_order uuid;
  v_count int := 0;
begin
  perform assert_member(p_clinic);
  for r in
    select s.id as item_id, s.supplier_id, s.reorder_qty
    from item_stock s
    join suppliers sp on sp.id = s.supplier_id and sp.active
    where s.clinic_id = p_clinic
      and s.active
      and s.on_hand < s.safety_stock
      and s.on_order = 0
  loop
    select id into v_order from orders
      where clinic_id = p_clinic and supplier_id = r.supplier_id and status = 'draft'
      order by created_at limit 1;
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

-- 실사 저장.
-- p_lines: [{ "item_id", "lot_id"(nullable), "expiry_date"(nullable), "lot_no"(nullable), "quantity" }]
-- lot_id가 있으면 해당 로트 수량을 갱신(0이면 삭제), 없으면 새 로트를 추가(같은 유효기간/로트번호면 합침).
-- 저장 후 발주안 생성까지 수행하고, 새로 발주안에 올라간 품목 수를 반환.
create or replace function public.save_stock_count(p_clinic uuid, p_lines jsonb, p_note text default null)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_count uuid;
  l jsonb;
  v_item uuid;
  v_lot uuid;
  v_qty int;
  v_exp date;
  v_lotno text;
  v_before int;
begin
  perform assert_member(p_clinic);
  insert into stock_counts (clinic_id, counted_by, note)
    values (p_clinic, auth.uid(), p_note) returning id into v_count;

  for l in select * from jsonb_array_elements(p_lines) loop
    v_item := (l->>'item_id')::uuid;
    v_lot := nullif(l->>'lot_id', '')::uuid;
    v_qty := (l->>'quantity')::int;
    v_exp := nullif(l->>'expiry_date', '')::date;
    v_lotno := nullif(trim(coalesce(l->>'lot_no', '')), '');

    if v_qty is null or v_qty < 0 then
      raise exception '수량이 올바르지 않습니다';
    end if;
    if not exists (select 1 from items where id = v_item and clinic_id = p_clinic) then
      raise exception '품목을 찾을 수 없습니다';
    end if;

    if v_lot is not null then
      select quantity, expiry_date, lot_no into v_before, v_exp, v_lotno
        from stock_lots where id = v_lot and item_id = v_item and clinic_id = p_clinic
        for update;
      if not found then
        raise exception '재고 로트를 찾을 수 없습니다';
      end if;
      if v_qty = 0 then
        delete from stock_lots where id = v_lot;
      else
        update stock_lots set quantity = v_qty, updated_at = now() where id = v_lot;
      end if;
    else
      if v_qty = 0 then
        continue;
      end if;
      v_before := 0;
      update stock_lots set quantity = quantity + v_qty, updated_at = now()
        where clinic_id = p_clinic and item_id = v_item
          and expiry_date is not distinct from v_exp
          and lot_no is not distinct from v_lotno;
      if not found then
        insert into stock_lots (clinic_id, item_id, expiry_date, lot_no, quantity)
          values (p_clinic, v_item, v_exp, v_lotno, v_qty);
      end if;
    end if;

    if v_before <> v_qty or v_lot is null then
      insert into stock_count_lines (count_id, item_id, expiry_date, lot_no, quantity_before, quantity_after)
        values (v_count, v_item, v_exp, v_lotno, v_before, v_qty);
    end if;
  end loop;

  return generate_order_drafts(p_clinic);
end;
$$;

-- 입고 처리.
-- p_lines: [{ "line_id", "quantity", "expiry_date"(nullable), "lot_no"(nullable) }]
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
    raise exception '발송된 발주만 입고 처리할 수 있습니다';
  end if;

  for l in select * from jsonb_array_elements(p_lines) loop
    v_qty := coalesce((l->>'quantity')::int, 0);
    v_exp := nullif(l->>'expiry_date', '')::date;
    v_lotno := nullif(trim(coalesce(l->>'lot_no', '')), '');
    if v_qty < 0 then
      raise exception '수량이 올바르지 않습니다';
    end if;

    update order_lines set received_quantity = coalesce(received_quantity, 0) + v_qty
      where id = (l->>'line_id')::uuid and order_id = p_order
      returning item_id into v_item;
    if v_item is null then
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

  update orders set status = 'received', received_at = now() where id = p_order;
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
      where ol.order_id = o.id), '[]'::jsonb)
  )
  from orders o
  join clinics c on c.id = o.clinic_id
  join suppliers s on s.id = o.supplier_id
  where o.confirm_token = p_token and o.status <> 'draft';
$$;

-- 거래처(영업사원)용: 주문 확인 처리
create or replace function public.confirm_order_by_token(p_token uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update orders set status = 'confirmed', confirmed_at = now()
    where confirm_token = p_token and status = 'sent';
  return found;
end;
$$;

-- 함수 실행 권한
revoke all on function public.create_clinic(text, text, text, text) from public, anon;
revoke all on function public.generate_order_drafts(uuid) from public, anon;
revoke all on function public.save_stock_count(uuid, jsonb, text) from public, anon;
revoke all on function public.receive_order(uuid, jsonb) from public, anon;
revoke all on function public.assert_member(uuid) from public, anon;
grant execute on function public.create_clinic(text, text, text, text) to authenticated;
grant execute on function public.generate_order_drafts(uuid) to authenticated;
grant execute on function public.save_stock_count(uuid, jsonb, text) to authenticated;
grant execute on function public.receive_order(uuid, jsonb) to authenticated;
grant execute on function public.get_order_by_token(uuid) to anon, authenticated;
grant execute on function public.confirm_order_by_token(uuid) to anon, authenticated;
