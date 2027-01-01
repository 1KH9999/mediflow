-- 재고 실사도 입고·엑셀 등록과 같은 순서(병원 → 재고)로 잠근다.
-- 순서가 다르면 동시에 저장할 때 교착 상태가 되거나 같은 LOT 재고가 두 줄로 생길 수 있다.
-- 잠금 한 줄과 search_path 외에는 기존 함수와 같다.
CREATE OR REPLACE FUNCTION public.save_stock_count(p_clinic uuid, p_lines jsonb, p_note text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
  perform 1 from clinics where id = p_clinic for update;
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
$function$

;
