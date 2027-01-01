-- 입고 기록(회차·LOT 원장), 부분 입고, 바코드 연결.
-- 기존 발주·재고 행은 바꾸지 않는다. 이전에 입고 완료한 발주는 회차 기록 없이 그대로 유효하다.

-- ───────────────────────── 테이블 ─────────────────────────

-- 잔량을 포기하고 끝낸 발주를 구분한다. 전량 입고로 끝나면 null.
alter table public.orders
  add column remainder_closed_at timestamptz,
  add column remainder_closed_by uuid references auth.users(id) on delete set null;

create table public.receipts (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  order_id uuid references public.orders(id),
  supplier_id uuid references public.suppliers(id),
  source text not null check (source in ('manual', 'photo', 'barcode')),
  document_no text,
  document_date date,
  note text,
  request_id uuid not null,
  request_hash text not null,       -- 같은 요청 번호로 다른 내용이 오면 거절하기 위한 값
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (clinic_id, request_id)
);
create index on public.receipts (clinic_id, created_at desc);
create index on public.receipts (order_id);
create index on public.receipts (supplier_id);

create table public.receipt_lines (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.receipts(id) on delete cascade,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  line_no int not null,
  item_id uuid not null references public.items(id),
  order_line_id uuid references public.order_lines(id),
  quantity int not null check (quantity > 0),
  unit text not null,               -- 입고 당시 단위
  unit_price numeric(14, 2) check (unit_price >= 0),
  expiry_date date,
  lot_no text,
  unique (receipt_id, line_no)
);
create index on public.receipt_lines (clinic_id, item_id);
create index on public.receipt_lines (order_line_id);

create table public.item_barcodes (
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  code text not null check (length(code) between 1 and 200),
  item_id uuid not null references public.items(id) on delete cascade,
  linked_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (clinic_id, code)
);
create index on public.item_barcodes (item_id);

-- 조회만 허용하고 쓰기는 아래 함수로만 한다.
alter table public.receipts enable row level security;
alter table public.receipt_lines enable row level security;
alter table public.item_barcodes enable row level security;
revoke all on public.receipts, public.receipt_lines, public.item_barcodes from public, anon, authenticated;
grant select on public.receipts, public.receipt_lines, public.item_barcodes to authenticated;
create policy receipts_read on public.receipts for select using (public.is_clinic_member(clinic_id));
create policy receipt_lines_read on public.receipt_lines for select using (public.is_clinic_member(clinic_id));
create policy item_barcodes_read on public.item_barcodes for select using (public.is_clinic_member(clinic_id));

-- ───────────────────────── 뷰 ─────────────────────────

-- on_order는 아직 안 들어온 수량만 센다. 컬럼 순서는 기존과 같다.
create or replace view public.item_stock with (security_invoker = true) as
select
  i.id, i.clinic_id, i.name, i.manufacturer, i.spec, i.unit, i.safety_stock, i.reorder_qty,
  i.supplier_id, i.memo, i.active, i.created_at,
  coalesce((select sum(l.quantity) from public.stock_lots l where l.item_id = i.id), 0)::int as on_hand,
  coalesce((
    select sum(greatest(ol.quantity - coalesce(ol.received_quantity, 0), 0)) from public.order_lines ol
    join public.orders o on o.id = ol.order_id
    where ol.item_id = i.id and o.status in ('draft', 'sent', 'confirmed')
  ), 0)::int as on_order,
  (select min(l.expiry_date) from public.stock_lots l
    where l.item_id = i.id and l.quantity > 0) as nearest_expiry,
  coalesce((select sum(l.quantity) from public.stock_lots l
    where l.item_id = i.id and (l.expiry_date is null or l.expiry_date >= public.today_kst())), 0)::int as usable,
  coalesce((select sum(l.quantity) from public.stock_lots l
    where l.item_id = i.id and l.expiry_date < public.today_kst()), 0)::int as expired
from public.items i;

-- ───────────────────────── 함수 ─────────────────────────

-- 입고 저장. 수동·사진·바코드, 발주 연결·직접 입고가 모두 이 함수를 쓴다.
-- p_lines: [{ "item_id", "quantity", "expiry_date"(nullable), "lot_no"(nullable), "unit_price"(nullable) }]
-- 발주 품목 연결은 품목으로 찾는다(한 발주에 같은 품목은 한 줄뿐이다).
-- 초과 입고·중복 문서는 hint = 'needs_confirmation', detail = {"over": [...], "duplicates": [...]} 오류로 알리고
-- 아무것도 저장하지 않는다. 담당자가 확인하면 p_allow_over / p_allow_duplicate로 다시 호출한다.
create function public.save_receipt(
  p_clinic uuid,
  p_request uuid,
  p_source text,
  p_order uuid,
  p_supplier uuid,
  p_document_no text,
  p_document_date date,
  p_note text,
  p_lines jsonb,
  p_close_remainder boolean default false,
  p_allow_over boolean default false,
  p_allow_duplicate boolean default false
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_order public.orders;
  v_supplier uuid := p_supplier;
  v_doc text := nullif(trim(p_document_no), '');
  v_hash text;
  v_existing public.receipts;
  v_receipt uuid;
  v_lines jsonb := '[]'::jsonb;
  v_no int := 0;
  v_over jsonb := '[]'::jsonb;
  v_dup jsonb := '[]'::jsonb;
  v_short boolean;
  v_status text;
  l jsonb;
  r record;
begin
  perform assert_member(p_clinic);
  if p_request is null then raise exception '입고 요청 번호가 없습니다.'; end if;

  -- 잠금 순서: 발주 → 병원
  if p_order is not null then
    select * into v_order from orders where id = p_order and clinic_id = p_clinic for update;
    if not found then raise exception '발주를 찾을 수 없습니다.'; end if;
  end if;
  perform 1 from clinics where id = p_clinic for update;

  -- 같은 요청이 다시 오면 처음 저장한 입고를 그대로 돌려준다.
  v_hash := md5(jsonb_build_array(p_order, p_supplier, v_doc, p_document_date, p_note, p_lines,
    coalesce(p_close_remainder, false))::text);
  select * into v_existing from receipts where clinic_id = p_clinic and request_id = p_request;
  if found then
    if v_existing.request_hash <> v_hash then
      raise exception '이미 저장된 입고입니다. 입고 기록을 확인한 뒤 새로 입력하세요.' using hint = 'already_saved';
    end if;
    return jsonb_build_object('receipt_id', v_existing.id, 'order_status', v_order.status, 'replayed', true);
  end if;

  if p_order is not null then
    if v_order.status not in ('sent', 'confirmed') then
      raise exception '승인되어 진행 중인 발주만 입고 처리할 수 있습니다.';
    end if;
    if p_supplier is not null and p_supplier <> v_order.supplier_id then
      raise exception '발주한 거래처와 입고 거래처가 다릅니다.';
    end if;
    v_supplier := v_order.supplier_id;
  elsif p_supplier is not null and not exists (select from suppliers where id = p_supplier and clinic_id = p_clinic) then
    raise exception '거래처를 찾을 수 없습니다.';
  end if;

  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 500 then
    raise exception '입고 품목을 한 줄 이상 입력하세요.';
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    v_no := v_no + 1;
    if coalesce(l->>'quantity', '') !~ '^[0-9]{1,9}$' or (l->>'quantity')::int = 0 then
      raise exception '%번째 줄의 입고 수량을 확인하세요.', v_no;
    end if;
    if coalesce(l->>'unit_price', '0') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' then
      raise exception '%번째 줄의 단가를 확인하세요.', v_no;
    end if;
    if length(l->>'lot_no') > 100 then
      raise exception '%번째 줄의 LOT 번호가 너무 깁니다.', v_no;
    end if;
    if not exists (
      select from items i where i.id = (l->>'item_id')::uuid and i.clinic_id = p_clinic
        and (i.active or exists (select from order_lines ol where ol.order_id = p_order and ol.item_id = i.id))
    ) then
      raise exception '%번째 줄의 품목을 찾을 수 없습니다.', v_no;
    end if;
    v_lines := v_lines || jsonb_build_object(
      'line_no', v_no, 'item_id', l->>'item_id', 'quantity', (l->>'quantity')::int,
      'expiry_date', nullif(l->>'expiry_date', '')::date,
      'lot_no', nullif(trim(l->>'lot_no'), ''), 'unit_price', l->>'unit_price');
  end loop;

  -- 확인이 필요한 사항은 한 번에 모아서 알린다.
  if p_order is not null and not coalesce(p_allow_over, false) then
    select coalesce(jsonb_agg(jsonb_build_object(
        'item_id', i.id, 'name', i.name, 'spec', i.spec, 'unit', i.unit,
        'ordered', coalesce(ol.quantity, 0), 'received', coalesce(ol.received_quantity, 0), 'incoming', x.qty)
        order by i.name), '[]'::jsonb) into v_over
      from (select item_id, sum(quantity) as qty
        from jsonb_to_recordset(v_lines) as t(item_id uuid, quantity int) group by item_id) x
      join items i on i.id = x.item_id
      left join order_lines ol on ol.order_id = p_order and ol.item_id = x.item_id
      where x.qty + coalesce(ol.received_quantity, 0) > coalesce(ol.quantity, 0);
  end if;
  if v_doc is not null and not coalesce(p_allow_duplicate, false) then
    -- 거래처를 모르는 기록도 중복 후보로 본다.
    select coalesce(jsonb_agg(jsonb_build_object(
        'receipt_id', d.id, 'order_id', d.order_id, 'document_no', d.document_no,
        'document_date', d.document_date, 'created_at', d.created_at)
        order by d.created_at desc), '[]'::jsonb) into v_dup
      from receipts d
      where d.clinic_id = p_clinic
        and lower(regexp_replace(d.document_no, '\s', '', 'g')) = lower(regexp_replace(v_doc, '\s', '', 'g'))
        and (d.supplier_id = v_supplier or d.supplier_id is null or v_supplier is null);
  end if;
  if v_over <> '[]'::jsonb or v_dup <> '[]'::jsonb then
    raise exception '초과 입고 또는 중복 문서 여부를 확인하세요.'
      using hint = 'needs_confirmation', detail = jsonb_build_object('over', v_over, 'duplicates', v_dup)::text;
  end if;

  insert into receipts (clinic_id, order_id, supplier_id, source, document_no, document_date, note,
      request_id, request_hash, created_by)
    values (p_clinic, p_order, v_supplier, p_source, v_doc, p_document_date, nullif(trim(p_note), ''),
      p_request, v_hash, auth.uid())
    returning id into v_receipt;
  insert into receipt_lines (receipt_id, clinic_id, line_no, item_id, order_line_id, quantity, unit, unit_price, expiry_date, lot_no)
    select v_receipt, p_clinic, t.line_no, t.item_id, ol.id, t.quantity, i.unit, t.unit_price, t.expiry_date, t.lot_no
    from jsonb_to_recordset(v_lines)
      as t(line_no int, item_id uuid, quantity int, unit_price numeric, expiry_date date, lot_no text)
    join items i on i.id = t.item_id
    left join order_lines ol on ol.order_id = p_order and ol.item_id = t.item_id;

  -- 같은 품목·유효기간·LOT만 합치고, 다르면 별도 재고로 둔다.
  for r in
    select item_id, expiry_date, lot_no, sum(quantity)::int as qty from receipt_lines
    where receipt_id = v_receipt group by item_id, expiry_date, lot_no
  loop
    update stock_lots set quantity = quantity + r.qty, updated_at = now()
      where id = (select s.id from stock_lots s
        where s.clinic_id = p_clinic and s.item_id = r.item_id
          and s.expiry_date is not distinct from r.expiry_date
          and s.lot_no is not distinct from r.lot_no
        order by s.updated_at, s.id limit 1);
    if not found then
      insert into stock_lots (clinic_id, item_id, expiry_date, lot_no, quantity)
        values (p_clinic, r.item_id, r.expiry_date, r.lot_no, r.qty);
    end if;
  end loop;

  if p_order is null then
    return jsonb_build_object('receipt_id', v_receipt, 'order_status', null, 'replayed', false);
  end if;

  -- 누적 입고 수량. 유효기간·LOT 칸은 지금까지 한 종류만 들어왔을 때만 채운다(상세는 receipt_lines).
  update order_lines ol set
      received_quantity = coalesce(ol.received_quantity, 0) + x.qty,
      received_expiry = h.expiry_date,
      received_lot = h.lot_no
    from (select order_line_id, sum(quantity)::int as qty from receipt_lines
        where receipt_id = v_receipt and order_line_id is not null group by order_line_id) x
    join lateral (select
        case when count(distinct (coalesce(a.expiry_date::text, ''), coalesce(a.lot_no, ''))) = 1 then min(a.expiry_date) end as expiry_date,
        case when count(distinct (coalesce(a.expiry_date::text, ''), coalesce(a.lot_no, ''))) = 1 then min(a.lot_no) end as lot_no
      from receipt_lines a where a.order_line_id = x.order_line_id) h on true
    where ol.id = x.order_line_id;

  v_short := exists (select from order_lines where order_id = p_order and coalesce(received_quantity, 0) < quantity);
  v_status := v_order.status;
  if coalesce(p_close_remainder, false) or not v_short then
    v_status := 'received';
    update order_lines set received_quantity = 0 where order_id = p_order and received_quantity is null;
    update orders set status = 'received', received_at = now(), received_by = auth.uid(),
        remainder_closed_at = case when v_short then now() end,
        remainder_closed_by = case when v_short then auth.uid() end
      where id = p_order;
  end if;
  return jsonb_build_object('receipt_id', v_receipt, 'order_status', v_status, 'replayed', false);
end;
$$;

-- 기존 입고 처리: 모든 발주 품목의 이번 수량을 받고 발주를 끝낸다. 입고 기록도 남긴다.
-- p_lines: [{ "line_id", "quantity", "expiry_date"(nullable), "lot_no"(nullable) }]
create or replace function public.receive_order(p_order uuid, p_lines jsonb)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_order public.orders;
  v_lines jsonb;
begin
  select * into v_order from orders where id = p_order for update;
  if not found then
    raise exception '발주를 찾을 수 없습니다';
  end if;
  perform assert_member(v_order.clinic_id);
  if v_order.status not in ('sent', 'confirmed') then
    raise exception '승인된 발주만 입고 처리할 수 있습니다';
  end if;
  if jsonb_array_length(p_lines) is distinct from (select count(*) from order_lines where order_id = p_order)
    or jsonb_array_length(p_lines) <> (select count(distinct (x->>'line_id')::uuid) from jsonb_array_elements(p_lines) x)
    or not exists (select from jsonb_array_elements(p_lines) x where (x->>'quantity')::int > 0)
  then raise exception '발주 품목마다 수량을 입력하고 최소 한 품목을 입고하세요.'; end if;
  if exists (select from jsonb_array_elements(p_lines) x where coalesce((x->>'quantity')::int, -1) < 0) then
    raise exception '수량이 올바르지 않습니다';
  end if;
  if exists (select from jsonb_array_elements(p_lines) x
    where not exists (select from order_lines ol where ol.id = (x->>'line_id')::uuid and ol.order_id = p_order)) then
    raise exception '발주 품목을 찾을 수 없습니다';
  end if;
  -- 부분 입고 전에 열어 둔 화면은 처음 발주 수량을 그대로 보낼 수 있다. 재고가 두 번 늘지 않게 막는다.
  if exists (select from jsonb_array_elements(p_lines) x
    join order_lines ol on ol.id = (x->>'line_id')::uuid and ol.order_id = p_order
    where (x->>'quantity')::int > 0 and ol.received_quantity > 0
      and ol.received_quantity::bigint + (x->>'quantity')::int > ol.quantity) then
    raise exception '이미 일부 입고된 발주입니다. 새로고침해서 남은 수량을 확인하세요.';
  end if;

  select jsonb_agg(jsonb_build_object('item_id', ol.item_id, 'quantity', (x->>'quantity')::int,
      'expiry_date', x->>'expiry_date', 'lot_no', x->>'lot_no')) into v_lines
    from jsonb_array_elements(p_lines) x
    join order_lines ol on ol.id = (x->>'line_id')::uuid and ol.order_id = p_order
    where (x->>'quantity')::int > 0;
  perform save_receipt(v_order.clinic_id, gen_random_uuid(), 'manual', p_order, null, null, null, null,
    v_lines, true, true, true);
end;
$$;

-- 더 들어올 물건이 없을 때 남은 수량을 끝낸다. 하나도 안 들어온 발주는 취소해야 한다.
create function public.close_order_remainder(p_order uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_order public.orders;
begin
  select * into v_order from orders where id = p_order for update;
  if not found then raise exception '발주를 찾을 수 없습니다.'; end if;
  perform assert_member(v_order.clinic_id);
  perform 1 from clinics where id = v_order.clinic_id for update;
  if v_order.status not in ('sent', 'confirmed') then raise exception '이미 처리한 발주입니다.'; end if;
  if not exists (select from order_lines where order_id = p_order and received_quantity > 0) then
    raise exception '입고된 품목이 없습니다. 발주 취소를 이용하세요.';
  end if;
  update order_lines set received_quantity = 0 where order_id = p_order and received_quantity is null;
  update orders set status = 'received', received_at = now(), received_by = auth.uid(),
      remainder_closed_at = now(), remainder_closed_by = auth.uid()
    where id = p_order;
end;
$$;

-- 발주 취소: 일부라도 입고했으면 취소할 수 없다.
create or replace function public.cancel_order(p_order uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform 1 from orders where id = p_order and is_clinic_member(clinic_id) for update;
  if not found then raise exception '발주를 찾을 수 없습니다.'; end if;
  if exists (select from notifications where order_id = p_order and status = 'pending' and created_at > now() - interval '30 seconds')
    then raise exception '발송 처리 중입니다. 30초 후 다시 확인하세요.'; end if;
  if exists (select from orders where id = p_order and status in ('sent', 'confirmed'))
    and (exists (select from receipts where order_id = p_order)
      or exists (select from order_lines where order_id = p_order and received_quantity > 0))
    then raise exception '이미 일부 입고되어 취소할 수 없습니다. 더 받을 물건이 없으면 남은 수량을 종료하세요.'; end if;
  update orders set status = 'cancelled', cancelled_at = now(), confirm_token = gen_random_uuid()
    where id = p_order and status in ('draft', 'sent', 'confirmed');
  if not found then raise exception '이미 처리한 발주입니다.'; end if;
end;
$$;

-- 바코드를 품목에 연결. 다른 품목에 이미 연결된 코드는 p_relink = true일 때만 바꾼다.
create function public.link_barcode(p_clinic uuid, p_code text, p_item uuid, p_relink boolean default false)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_code text := trim(p_code);
  v_current record;
begin
  perform assert_member(p_clinic);
  if coalesce(length(v_code), 0) not between 1 and 200 then raise exception '바코드를 확인하세요.'; end if;
  if not exists (select from items where id = p_item and clinic_id = p_clinic and active) then
    raise exception '품목을 찾을 수 없습니다.';
  end if;
  insert into item_barcodes (clinic_id, code, item_id, linked_by) values (p_clinic, v_code, p_item, auth.uid())
    on conflict (clinic_id, code) do nothing;
  if found then return; end if;
  select b.item_id, i.name into v_current from item_barcodes b join items i on i.id = b.item_id
    where b.clinic_id = p_clinic and b.code = v_code for update of b;
  if v_current.item_id = p_item then return; end if;
  if not coalesce(p_relink, false) then
    raise exception '이 바코드는 이미 %에 연결되어 있습니다.', v_current.name using hint = 'barcode_linked';
  end if;
  update item_barcodes set item_id = p_item, linked_by = auth.uid(), updated_at = now()
    where clinic_id = p_clinic and code = v_code;
end;
$$;

revoke all on function
  public.save_receipt(uuid,uuid,text,uuid,uuid,text,date,text,jsonb,boolean,boolean,boolean),
  public.receive_order(uuid,jsonb), public.close_order_remainder(uuid), public.cancel_order(uuid),
  public.link_barcode(uuid,text,uuid,boolean) from public, anon;
grant execute on function
  public.save_receipt(uuid,uuid,text,uuid,uuid,text,date,text,jsonb,boolean,boolean,boolean),
  public.receive_order(uuid,jsonb), public.close_order_remainder(uuid), public.cancel_order(uuid),
  public.link_barcode(uuid,text,uuid,boolean) to authenticated;
