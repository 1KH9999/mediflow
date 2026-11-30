-- 유효기간이 지난 재고는 '사용 가능 재고'에서 제외하고, 발주 판단도 사용 가능 재고 기준으로 한다.
-- 유효기간 당일까지는 사용 가능으로 본다 (expiry_date < 오늘(한국시간) 이면 만료).

create or replace function public.today_kst()
returns date language sql stable as $$
  select (now() at time zone 'Asia/Seoul')::date;
$$;

-- 기존 컬럼 순서를 유지하고 끝에 usable / expired 컬럼을 추가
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
    where l.item_id = i.id and l.quantity > 0) as nearest_expiry,
  coalesce((select sum(l.quantity) from public.stock_lots l
    where l.item_id = i.id and (l.expiry_date is null or l.expiry_date >= public.today_kst())), 0)::int as usable,
  coalesce((select sum(l.quantity) from public.stock_lots l
    where l.item_id = i.id and l.expiry_date < public.today_kst()), 0)::int as expired
from public.items i;

-- 발주안 생성: 사용 가능 재고(만료분 제외)가 안전재고 미만인 품목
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
      and s.usable < s.safety_stock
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
