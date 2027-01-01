-- 담당자가 고른 품목으로 발주안 만들기, 안전재고·발주수량·거래처 한꺼번에 채우기.
-- 함수 두 개만 추가한다. 기존 테이블·함수·데이터는 바꾸지 않는다.
-- 되돌리기: drop function public.create_order_drafts(uuid,jsonb), public.fill_item_standards(uuid,jsonb);

-- p_lines: [{ "item_id", "quantity" }]. 거래처별 승인 대기 발주안에 담고 발주안 번호 목록을 돌려준다.
-- 이미 담긴 품목은 더하지 않고 이번 수량으로 바꾼다. 같은 요청을 두 번 보내도 수량이 늘지 않는다.
create function public.create_order_drafts(p_clinic uuid, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  r record;
  v_order uuid;
  v_orders uuid[] := '{}';
  v_bad text;
begin
  perform assert_member(p_clinic);
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 1000 then
    raise exception '발주할 품목을 선택하세요.';
  end if;
  if exists (select from jsonb_array_elements(p_lines) x
    where coalesce((x->>'quantity')::int, 0) not between 1 and 1000000) then
    raise exception '발주 수량은 1 이상의 정수로 입력하세요.';
  end if;
  if jsonb_array_length(p_lines) <> (select count(distinct (x->>'item_id')::uuid) from jsonb_array_elements(p_lines) x) then
    raise exception '같은 품목이 두 번 들어 있습니다.';
  end if;
  -- 실사·입고·자동 발주안과 같은 순서(병원 → 발주)로 잠근다.
  perform 1 from clinics where id = p_clinic for update;
  if exists (select from jsonb_array_elements(p_lines) x
    where not exists (select from items i where i.id = (x->>'item_id')::uuid and i.clinic_id = p_clinic and i.active)) then
    raise exception '품목을 찾을 수 없습니다. 새로고침해 주세요.';
  end if;
  select i.name into v_bad from jsonb_array_elements(p_lines) x
    join items i on i.id = (x->>'item_id')::uuid
    where not exists (select from suppliers s where s.id = i.supplier_id and s.clinic_id = p_clinic and s.active)
    order by i.name limit 1;
  if found then raise exception '%의 거래처를 먼저 지정하세요.', v_bad; end if;

  for r in
    select i.supplier_id, i.id as item_id, (x->>'quantity')::int as quantity
    from jsonb_array_elements(p_lines) x join items i on i.id = (x->>'item_id')::uuid
    order by i.supplier_id, i.name
  loop
    select id into v_order from orders
      where clinic_id = p_clinic and supplier_id = r.supplier_id and status = 'draft'
      order by created_at limit 1 for update;
    if v_order is null then
      insert into orders (clinic_id, supplier_id) values (p_clinic, r.supplier_id) returning id into v_order;
    end if;
    insert into order_lines (order_id, item_id, quantity) values (v_order, r.item_id, r.quantity)
      on conflict (order_id, item_id) do update set quantity = excluded.quantity;
    if not v_order = any(v_orders) then v_orders := v_orders || v_order; end if;
  end loop;
  return to_jsonb(v_orders);
end;
$$;

-- p_lines: [{ "item_id", "safety_stock"?, "reorder_qty"?, "supplier_id"? }]. 빠진 값은 그대로 둔다.
-- 하나라도 잘못되면 전체를 저장하지 않는다. 발주안은 만들지 않는다.
create function public.fill_item_standards(p_clinic uuid, p_lines jsonb)
returns int language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_count int;
begin
  perform assert_member(p_clinic);
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 2000 then
    raise exception '저장할 내용이 없습니다.';
  end if;
  if exists (select from jsonb_array_elements(p_lines) x
    where (x->>'safety_stock')::int not between 0 and 1000000 or (x->>'reorder_qty')::int not between 1 and 1000000) then
    raise exception '안전재고는 0 이상, 발주수량은 1 이상의 정수로 입력하세요.';
  end if;
  if jsonb_array_length(p_lines) <> (select count(distinct (x->>'item_id')::uuid) from jsonb_array_elements(p_lines) x) then
    raise exception '같은 품목이 두 번 들어 있습니다.';
  end if;
  perform 1 from clinics where id = p_clinic for update;
  if exists (select from jsonb_array_elements(p_lines) x where x->>'supplier_id' is not null
    and not exists (select from suppliers s where s.id = (x->>'supplier_id')::uuid and s.clinic_id = p_clinic and s.active)) then
    raise exception '거래처를 찾을 수 없습니다. 새로고침해 주세요.';
  end if;
  update items i set
      safety_stock = coalesce((x->>'safety_stock')::int, i.safety_stock),
      reorder_qty = coalesce((x->>'reorder_qty')::int, i.reorder_qty),
      supplier_id = coalesce((x->>'supplier_id')::uuid, i.supplier_id)
    from jsonb_array_elements(p_lines) x
    where i.id = (x->>'item_id')::uuid and i.clinic_id = p_clinic and i.active;
  get diagnostics v_count = row_count;
  if v_count <> jsonb_array_length(p_lines) then raise exception '품목을 찾을 수 없습니다. 새로고침해 주세요.'; end if;
  return v_count;
end;
$$;

revoke all on function public.create_order_drafts(uuid,jsonb), public.fill_item_standards(uuid,jsonb) from public, anon;
grant execute on function public.create_order_drafts(uuid,jsonb), public.fill_item_standards(uuid,jsonb) to authenticated;
