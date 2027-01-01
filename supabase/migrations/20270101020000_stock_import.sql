-- 엑셀 초기 재고 가져오기.
-- preview_stock_import: 읽기 전용(stable)으로 등록 계획을 만든다. 아무것도 저장하지 않는다.
-- confirm_stock_import: 같은 계획을 잠금 안에서 다시 계산해 미리보기와 같을 때만 한 트랜잭션으로 반영한다.
-- 되돌리기: 두 함수와 stock_imports 테이블을 drop 하면 된다. 기존 테이블 구조는 바꾸지 않는다.

-- 확정 기록. 같은 요청 번호가 다시 오면 저장된 결과를 돌려준다.
create table public.stock_imports (
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  request_id uuid not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  file_name text,
  payload_hash text not null,
  count_id uuid references public.stock_counts(id) on delete set null,
  result jsonb not null,
  primary key (clinic_id, request_id)
);
alter table public.stock_imports enable row level security;
create policy stock_imports_read on public.stock_imports
  for select using (public.is_clinic_member(clinic_id));
revoke all on public.stock_imports from public, anon, authenticated;
grant select on public.stock_imports to authenticated;

-- p_rows: [{ row, name, spec, unit, quantity, expiry_date, lot_no, manufacturer, safety_stock, reorder_qty,
--            supplier_company, supplier_rep, supplier_phone, supplier_email, memo, issues: [{level, message}] }]
--   빈 칸은 null. issues 의 level 은 error | warn | skip.
-- p_options: { overwrite_stock, skip_unknown_supplier }
create function public.preview_stock_import(p_clinic uuid, p_rows jsonb, p_options jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  c_labels constant jsonb := '{"unit":"단위","manufacturer":"제조사","safety_stock":"안전재고","reorder_qty":"발주수량","supplier_company":"거래처명","supplier_rep":"영업사원","supplier_phone":"거래처 연락처","supplier_email":"거래처 이메일","memo":"메모"}';
  v_overwrite boolean := coalesce((p_options->>'overwrite_stock')::boolean, false);
  v_skip_supplier boolean := coalesce((p_options->>'skip_unknown_supplier')::boolean, false);
  v_by_phone jsonb;   -- 파일 안의 전화번호별 거래처 정보
  v_by_email jsonb;
  v_by_company jsonb;
  v_items jsonb[] := '{}';
  v_issues jsonb[] := '{}';
  v_new jsonb := '{}';
  v_plan jsonb;
  g record;
  d jsonb;
  k text;
  v jsonb;            -- 품목 단위로 합친 값
  f jsonb;
  r record;
  v_row int;
  v_error boolean;
  v_err text[];
  v_warn text[];
  v_item public.items;
  v_exists boolean;
  v_phone text;
  v_email text;
  v_company text;
  v_rep text;
  v_ids uuid[];
  v_narrow uuid[];
  v_inactive int;
  v_supplier uuid;
  v_supplier_key text;
  v_supplier_name text;
  v_old_name text;
  v_changes jsonb;
  v_values jsonb;
  v_lots jsonb;
  v_current jsonb;
  v_current_total int;
  v_file_total bigint;
  v_targets jsonb[];
  v_claimed int[];
  v_match int[];
  v_sum bigint;
  v_stock text;
  v_changed int;
  v_status text;
  v_similar text;
  n_lots int := 0;
  n_blank int := 0;
begin
  perform assert_member(p_clinic);
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception '등록할 품목이 없습니다';
  end if;
  if jsonb_array_length(p_rows) > 2000 then
    raise exception '한 번에 2,000행까지 등록할 수 있습니다';
  end if;
  -- 화면을 거치지 않은 호출도 같은 범위로 제한한다.
  if exists (
    select from jsonb_to_recordset(p_rows) x("row" int, name text, spec text, unit text, quantity int, expiry_date date, lot_no text,
      manufacturer text, safety_stock int, reorder_qty int, supplier_company text, supplier_rep text, supplier_phone text, supplier_email text, memo text, issues jsonb)
    where x."row" is null or x."row" < 1
      or x.quantity not between 0 and 1000000 or x.safety_stock not between 0 and 1000000 or x.reorder_qty not between 1 and 1000000
      or x.expiry_date not between date '2000-01-01' and date '2099-12-31'
      or length(x.name) > 200 or length(x.spec) > 100 or length(x.unit) > 20 or length(x.lot_no) > 100 or length(x.manufacturer) > 100
      or length(x.supplier_company) > 100 or length(x.supplier_rep) > 100 or length(x.supplier_email) > 200 or length(x.memo) > 1000
      or x.supplier_phone !~ '^0[0-9]{8,10}$' or x.supplier_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or x.supplier_email <> lower(x.supplier_email)
      or '' in (trim(x.name), trim(x.spec), trim(x.unit), trim(x.lot_no), trim(x.manufacturer), trim(x.supplier_company), trim(x.supplier_rep), trim(x.memo))
      or trim(x.name) <> x.name or trim(x.spec) <> x.spec or trim(x.lot_no) <> x.lot_no
      or coalesce(jsonb_typeof(x.issues), 'null') not in ('array', 'null')
  ) or exists (select from jsonb_array_elements(p_rows) x where x->>'expiry_date' !~ '^\d{4}-\d{2}-\d{2}$')
    or (select count(*) <> count(distinct x->>'row') from jsonb_array_elements(p_rows) x) then
    raise exception '가져오기 자료의 형식이 올바르지 않습니다';
  end if;

  select coalesce(jsonb_object_agg(phone, info), '{}') into v_by_phone from (
    select x->>'supplier_phone' as phone, jsonb_build_object(
      'companies', coalesce(jsonb_agg(distinct x->>'supplier_company') filter (where x->>'supplier_company' is not null), '[]'),
      'rep', (array_agg(x->>'supplier_rep' order by (x->>'row')::int) filter (where x->>'supplier_rep' is not null))[1],
      'email', (array_agg(x->>'supplier_email' order by (x->>'row')::int) filter (where x->>'supplier_email' is not null))[1]) as info
    from jsonb_array_elements(p_rows) x where x->>'supplier_phone' is not null group by 1) s;
  select coalesce(jsonb_object_agg(email, info), '{}') into v_by_email from (
    select x->>'supplier_email' as email, jsonb_build_object(
      'companies', coalesce(jsonb_agg(distinct x->>'supplier_company') filter (where x->>'supplier_company' is not null), '[]'),
      'rep', (array_agg(x->>'supplier_rep' order by (x->>'row')::int) filter (where x->>'supplier_rep' is not null))[1],
      'phones', coalesce(jsonb_agg(distinct x->>'supplier_phone') filter (where x->>'supplier_phone' is not null), '[]')) as info
    from jsonb_array_elements(p_rows) x where x->>'supplier_email' is not null group by 1) s;
  select coalesce(jsonb_object_agg(company, contacts), '{}') into v_by_company from (
    select x->>'supplier_company' as company, jsonb_agg(distinct jsonb_build_object(
      'phone', x->>'supplier_phone',
      'email', case when x->>'supplier_phone' is null then x->>'supplier_email' end)) as contacts
    from jsonb_array_elements(p_rows) x
    where x->>'supplier_company' is not null and coalesce(x->>'supplier_phone', x->>'supplier_email') is not null group by 1) s;

  -- 품목명이 없는 행(오류 또는 합계 행)
  for d in select x from jsonb_array_elements(p_rows) x where x->>'name' is null order by (x->>'row')::int loop
    for f in select e from jsonb_array_elements(coalesce(nullif(d->'issues', 'null'), '[]')) with ordinality t(e, o) order by o loop
      v_issues := v_issues || jsonb_build_object('row', (d->>'row')::int, 'level', f->>'level', 'message', f->>'message');
    end loop;
    if not exists (select from jsonb_array_elements(coalesce(nullif(d->'issues', 'null'), '[]')) e where e->>'level' in ('error', 'skip')) then
      v_issues := v_issues || jsonb_build_object('row', (d->>'row')::int, 'level', 'error', 'message', '품목명이 비어 있습니다');
    end if;
  end loop;

  for g in
    select x->>'name' as name, coalesce(x->>'spec', '') as spec, min((x->>'row')::int) as first_row,
      jsonb_agg((x->>'row')::int order by (x->>'row')::int) as row_list, jsonb_agg(x order by (x->>'row')::int) as data,
      count(*)::int as n, sum((x->>'quantity')::bigint) as file_total
    from jsonb_array_elements(p_rows) x where x->>'name' is not null
    group by 1, 2 order by 3
  loop
    v_error := false;
    v_err := '{}';
    v_warn := '{}';
    v_row := g.first_row;
    v_file_total := g.file_total;

    -- 같은 품목의 여러 행을 합치며 서로 다른 값을 찾는다.
    v := null;
    for d in select x from jsonb_array_elements(g.data) x loop
      for f in select e from jsonb_array_elements(coalesce(nullif(d->'issues', 'null'), '[]')) with ordinality t(e, o) order by o loop
        v_issues := v_issues || jsonb_build_object('row', (d->>'row')::int, 'level', f->>'level', 'message', f->>'message');
        if f->>'level' <> 'warn' then v_error := true; end if;
      end loop;
      if v is null then
        v := d;
      else
        for k in select jsonb_object_keys(c_labels) loop
          if v->>k is null then
            v := jsonb_set(v, array[k], coalesce(d->k, 'null'));
          elsif d->>k is not null and lower(d->>k) <> lower(v->>k) then
            if k = 'memo' then
              v_issues := v_issues || jsonb_build_object('row', (d->>'row')::int, 'level', 'warn', 'message', format('%s행과 메모가 달라 앞의 메모만 사용합니다', v_row));
            else
              v_error := true;
              v_issues := v_issues || jsonb_build_object('row', (d->>'row')::int, 'level', 'error', 'message',
                case when k = 'unit' then format('단위가 충돌합니다. 같은 품목이 %s행은 ''%s'', 이 행은 ''%s''입니다', v_row, v->>k, d->>k)
                else format('같은 품목인 %s행과 %s 값이 다릅니다 (''%s'' / ''%s'')', v_row, c_labels->>k, v->>k, d->>k) end);
            end if;
          end if;
        end loop;
      end if;
    end loop;

    for r in
      select (x->>'row')::int as rn, first_value((x->>'row')::int) over w as first_rn, row_number() over w as seq
      from jsonb_array_elements(g.data) x
      window w as (partition by x->>'expiry_date', x->>'lot_no' order by (x->>'row')::int)
    loop
      if r.seq > 1 then
        v_error := true;
        v_issues := v_issues || jsonb_build_object('row', r.rn, 'level', 'error', 'message',
          format('%s행과 품목·규격·유효기간·LOT이 같습니다. 수량을 합쳐 한 행으로 적어 주세요', r.first_rn));
      end if;
    end loop;

    select * into v_item from items where clinic_id = p_clinic and name = g.name and coalesce(spec, '') = g.spec;
    v_exists := found;

    for d in select x from jsonb_array_elements(g.data) x
      where x->>'quantity' is null and coalesce(x->>'expiry_date', x->>'lot_no') is not null
        and not exists (select from jsonb_array_elements(coalesce(nullif(x->'issues', 'null'), '[]')) e where e->>'level' = 'error')
    loop
      if v_exists and not v_overwrite then
        v_issues := v_issues || jsonb_build_object('row', (d->>'row')::int, 'level', 'warn', 'message', '유효기간·LOT은 있지만 현재수량이 비어 있습니다');
      else
        v_error := true;
        v_issues := v_issues || jsonb_build_object('row', (d->>'row')::int, 'level', 'error', 'message', '유효기간·LOT에 해당하는 현재수량이 비어 있습니다. 없으면 0을 적어 주세요');
      end if;
    end loop;

    if v_exists then
      if v->>'unit' is not null and lower(v->>'unit') <> lower(v_item.unit) then
        v_err := v_err || format('단위가 충돌합니다. 등록된 단위는 ''%s'', 파일은 ''%s''입니다. 수량 기준을 확인한 뒤 한쪽을 고쳐 주세요', v_item.unit, v->>'unit');
      end if;
    else
      select name || coalesce(' ' || spec, '') into v_similar from items
        where clinic_id = p_clinic
          and lower(regexp_replace(name || coalesce(spec, ''), '\s', '', 'g')) = lower(regexp_replace(g.name || g.spec, '\s', '', 'g'))
        order by name, spec limit 1;
      if found then
        v_warn := v_warn || format('이미 등록된 ''%s''과(와) 띄어쓰기나 대소문자만 다릅니다. 새 품목으로 등록됩니다', v_similar);
      end if;
    end if;

    -- ── 거래처 연결: 전화번호 → (없으면) 이메일 → (없으면) 회사명 ──
    v_phone := v->>'supplier_phone';
    v_email := v->>'supplier_email';
    v_company := v->>'supplier_company';
    v_rep := v->>'supplier_rep';
    v_supplier := null;
    v_supplier_key := null;
    v_supplier_name := null;
    -- 회사명만 있고 등록된 곳이 없으면, 파일의 다른 행에 적힌 같은 회사의 연락처를 쓴다.
    if v_phone is null and v_email is null and v_company is not null
      and not exists (select from suppliers where clinic_id = p_clinic and active and company = v_company)
      and jsonb_array_length(coalesce(v_by_company->v_company, '[]')) = 1
    then
      v_phone := v_by_company->v_company->0->>'phone';
      v_email := v_by_company->v_company->0->>'email';
    end if;
    if v_phone is null and v_email is not null
      and not exists (select from suppliers where clinic_id = p_clinic and lower(email) = v_email)
      and jsonb_array_length(v_by_email->v_email->'phones') = 1
    then
      v_phone := v_by_email->v_email->'phones'->>0;
    end if;

    if coalesce(v_phone, v_email, v_company) is not null then
      select coalesce(array_agg(id order by id) filter (where active), '{}'), count(*) filter (where not active)
        into v_ids, v_inactive
        from suppliers where clinic_id = p_clinic and (case
          when v_phone is not null then regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_phone
          when v_email is not null then lower(email) = v_email
          else company = v_company end);
      if cardinality(v_ids) > 1 then
        select coalesce(array_agg(id order by id), '{}') into v_narrow from suppliers
          where id = any(v_ids) and (v_company is null or company = v_company) and (v_rep is null or rep_name = v_rep);
        if cardinality(v_narrow) = 1 then v_ids := v_narrow; end if;
      end if;
      if cardinality(v_ids) = 1 then
        v_supplier := v_ids[1];
        select company into v_supplier_name from suppliers where id = v_supplier;
        if v->>'supplier_company' is not null and v_company <> v_supplier_name then
          v_warn := v_warn || format('연락처가 같은 기존 거래처 ''%s''에 연결합니다 (파일의 거래처명: ''%s'')', v_supplier_name, v_company);
        end if;
      elsif cardinality(v_ids) > 1 and coalesce(v_phone, v_email) is not null then
        v_err := v_err || '같은 연락처의 거래처가 여러 곳입니다. 거래처 화면에서 정리하거나 거래처명을 정확히 적어 주세요'::text;
      elsif coalesce(v_phone, v_email) is null then
        k := case when cardinality(v_ids) > 1 then format('이름이 ''%s''인 거래처가 여러 곳입니다. 연락처를 적어 주세요', v_company)
          when v_inactive > 0 then format('거래처 ''%s''은(는) 사용 중지 상태입니다', v_company)
          else format('거래처 ''%s''이(가) 등록되어 있지 않습니다. 새로 등록하려면 연락처나 이메일이 필요합니다', v_company) end;
        if v_skip_supplier then
          v_warn := v_warn || (k || '. 거래처는 연결하지 않습니다');
        else
          v_err := v_err || k;
        end if;
      elsif v_inactive > 0 then
        v_err := v_err || '사용 중지된 거래처의 연락처입니다. 거래처 화면에서 다시 사용으로 바꿔 주세요'::text;
      else
        f := case when v_phone is not null then v_by_phone->v_phone else v_by_email->v_email end;
        if jsonb_array_length(f->'companies') = 0 then
          v_err := v_err || '새 거래처는 거래처명이 필요합니다'::text;
        elsif jsonb_array_length(f->'companies') > 1 then
          v_err := v_err || format('같은 연락처에 서로 다른 거래처명이 적혀 있습니다 (%s)', (select string_agg(x, ', ') from jsonb_array_elements_text(f->'companies') x));
        else
          v_supplier_key := case when v_phone is not null then 'p:' || v_phone else 'e:' || v_email end;
          v_supplier_name := f->'companies'->>0;
          v_email := case when v_phone is not null then f->>'email' else v_email end;
          if v_phone is not null and v_email is not null and not v_new ? v_supplier_key
            and exists (select from suppliers where clinic_id = p_clinic and lower(email) = v_email)
          then
            v_warn := v_warn || '이메일이 같은 기존 거래처가 있지만 전화번호가 달라 새 거래처로 등록합니다'::text;
          end if;
          v_rep := f->>'rep';
        end if;
      end if;
    elsif v_rep is not null then
      v_warn := v_warn || '영업사원 이름만 있어 거래처를 연결하지 않습니다'::text;
    end if;

    -- ── 바뀌는 정보 (빈 칸은 기존 값을 유지) ──
    v_changes := '[]';
    if v_exists then
      select company into v_old_name from suppliers where id = v_item.supplier_id;
      select coalesce(jsonb_agg(jsonb_build_object('field', label, 'before', b, 'after', a) order by o), '[]') into v_changes
      from (values
        (1, '제조사', v_item.manufacturer, v->>'manufacturer'),
        (2, '안전재고', v_item.safety_stock::text, v->>'safety_stock'),
        (3, '발주수량', v_item.reorder_qty::text, v->>'reorder_qty'),
        (4, '메모', v_item.memo, v->>'memo'),
        (5, '거래처', case when v_item.supplier_id is distinct from v_supplier then coalesce(v_old_name, '') else v_supplier_name end, v_supplier_name),
        (6, '상태', case when v_item.active then '사용 중' else '사용 중지' end, '사용 중')
      ) t(o, label, b, a)
      where a is not null and (b is distinct from a
        or (o = 5 and (v_supplier_key is not null or v_item.supplier_id is distinct from v_supplier)));
    end if;
    v_values := jsonb_build_object(
      'manufacturer', v->>'manufacturer', 'unit', v->>'unit', 'memo', v->>'memo',
      'safety_stock', (v->>'safety_stock')::int, 'reorder_qty', (v->>'reorder_qty')::int,
      'supplier_id', v_supplier, 'supplier_key', v_supplier_key);

    -- ── 재고 ──
    v_lots := '[]';
    v_current := '[]';
    v_current_total := 0;
    if v_exists then
      select coalesce(jsonb_agg(jsonb_build_object('expiry_date', expiry_date, 'lot_no', lot_no, 'before', q) order by expiry_date, lot_no), '[]'), coalesce(sum(q), 0)
        into v_current, v_current_total
        from (select expiry_date, lot_no, sum(quantity)::int as q from stock_lots
          where clinic_id = p_clinic and item_id = v_item.id group by 1, 2) s;
    end if;

    if not v_exists then
      v_stock := 'initial';
      select coalesce(jsonb_agg(jsonb_build_object('expiry_date', x->>'expiry_date', 'lot_no', x->>'lot_no', 'before', 0, 'after', (x->>'quantity')::int)
          order by x->>'expiry_date', x->>'lot_no'), '[]')
        into v_lots from jsonb_array_elements(g.data) x where (x->>'quantity')::int > 0;
    elsif v_overwrite and v_file_total is not null then
      v_stock := 'set';
      v_targets := '{}';
      v_claimed := '{}';
      -- 정확히 같은 로트를 먼저 맞추고, 파일에 LOT·유효기간이 비어 있으면 하나뿐인 기존 로트에 맞춘다.
      for r in
        select * from (
          select x->>'expiry_date' as ex, x->>'lot_no' as lot, (x->>'quantity')::int as q, (x->>'row')::int as rn,
            (select c.o::int from jsonb_array_elements(v_current) with ordinality c(l, o)
              where c.l->>'expiry_date' is not distinct from x->>'expiry_date' and c.l->>'lot_no' is not distinct from x->>'lot_no') as exact
          from jsonb_array_elements(g.data) x where x->>'quantity' is not null) s
        order by exact is null, rn
      loop
        if r.exact is not null then
          v_claimed := v_claimed || r.exact;
          v_targets := v_targets || jsonb_build_object('expiry_date', r.ex, 'lot_no', r.lot, 'after', r.q);
          continue;
        end if;
        select coalesce(array_agg(c.o::int order by c.o), '{}'), coalesce(sum((c.l->>'before')::int), 0) into v_match, v_sum
          from jsonb_array_elements(v_current) with ordinality c(l, o)
          where c.o <> all(v_claimed) and (r.ex is null or c.l->>'expiry_date' = r.ex) and (r.lot is null or c.l->>'lot_no' = r.lot)
            and (r.ex is null or r.lot is null);
        if cardinality(v_match) = 1 then
          v_claimed := v_claimed || v_match;
          v_targets := v_targets || (v_current->(v_match[1] - 1) || jsonb_build_object('after', r.q));
        elsif cardinality(v_match) > 1 and r.q > 0 then
          if v_sum = r.q then
            v_claimed := v_claimed || v_match;
            v_targets := v_targets || array(select c.l || jsonb_build_object('after', (c.l->>'before')::int)
              from jsonb_array_elements(v_current) with ordinality c(l, o) where c.o = any(v_match) order by c.o);
          else
            v_stock := 'keep';
          end if;
        elsif r.q > 0 then
          v_targets := v_targets || jsonb_build_object('expiry_date', r.ex, 'lot_no', r.lot, 'after', r.q);
        end if;
      end loop;
      if v_stock = 'keep' then
        v_warn := v_warn || '기존 재고가 여러 로트인데 파일에 유효기간·LOT 구분이 없어 기존 재고를 그대로 둡니다. 재고 실사에서 맞춰 주세요'::text;
      end if;
    else
      v_stock := 'keep';
    end if;

    if v_stock = 'set' then
      select coalesce(jsonb_agg(jsonb_build_object('expiry_date', coalesce(c->>'expiry_date', t->>'expiry_date'), 'lot_no', coalesce(c->>'lot_no', t->>'lot_no'),
          'before', coalesce((c->>'before')::int, 0), 'after', coalesce((t->>'after')::int, 0))
          order by coalesce(c->>'expiry_date', t->>'expiry_date'), coalesce(c->>'lot_no', t->>'lot_no')), '[]')
        into v_lots
        from jsonb_array_elements(v_current) c
        full join unnest(v_targets) t on coalesce(c->>'expiry_date', '') = coalesce(t->>'expiry_date', '') and coalesce(c->>'lot_no', '') = coalesce(t->>'lot_no', '');
    elsif v_stock = 'keep' then
      select coalesce(jsonb_agg(c || jsonb_build_object('after', (c->>'before')::int) order by o), '[]') into v_lots
        from jsonb_array_elements(v_current) with ordinality t(c, o);
    end if;
    select count(*)::int into v_changed from jsonb_array_elements(v_lots) l where l->'before' <> l->'after';

    foreach k in array v_err loop
      v_error := true;
      v_issues := v_issues || jsonb_build_object('row', v_row, 'level', 'error', 'message', k);
    end loop;
    foreach k in array v_warn loop
      v_issues := v_issues || jsonb_build_object('row', v_row, 'level', 'warn', 'message', k);
    end loop;

    v_status := case when v_error then 'error' when not v_exists then 'create'
      when v_changes <> '[]' or v_changed > 0 then 'update' else 'same' end;
    if v_status <> 'error' then
      n_lots := n_lots + v_changed;
      if v_file_total is null then n_blank := n_blank + 1; end if;
      if v_supplier_key is not null and not v_new ? v_supplier_key then
        v_new := v_new || jsonb_build_object(v_supplier_key, jsonb_build_object('company', v_supplier_name, 'rep_name', v_rep, 'phone', v_phone, 'email', v_email));
      end if;
    end if;
    v_items := v_items || jsonb_build_object(
      'rows', g.row_list, 'item_id', case when v_exists then v_item.id end, 'name', g.name, 'spec', nullif(g.spec, ''),
      'unit', case when v_exists then v_item.unit else coalesce(v->>'unit', '개') end,
      'status', v_status, 'changes', v_changes, 'values', v_values,
      'supplier', case when v_supplier_name is not null then jsonb_build_object('company', v_supplier_name, 'is_new', v_supplier_key is not null) end,
      'file_quantity', v_file_total, 'current_quantity', v_current_total, 'stock', v_stock, 'lots', v_lots);
  end loop;

  v_plan := jsonb_build_object(
    'items', to_jsonb(v_items),
    'issues', (select coalesce(jsonb_agg(x order by (x->>'row')::int, x->>'level', o), '[]') from unnest(v_issues) with ordinality t(x, o)),
    'new_suppliers', (select coalesce(jsonb_agg(value || jsonb_build_object('key', key) order by key), '[]') from jsonb_each(v_new)),
    'counts', jsonb_build_object(
      'rows', jsonb_array_length(p_rows),
      'create', (select count(*) from unnest(v_items) x where x->>'status' = 'create'),
      'update', (select count(*) from unnest(v_items) x where x->>'status' = 'update'),
      'same', (select count(*) from unnest(v_items) x where x->>'status' = 'same'),
      'error_items', (select count(*) from unnest(v_items) x where x->>'status' = 'error'),
      'error_rows', (select count(distinct x->>'row') from unnest(v_issues) x where x->>'level' = 'error'),
      'excluded_rows', (select count(*) from jsonb_array_elements(p_rows) x where x->>'name' is null)
        + (select coalesce(sum(jsonb_array_length(x->'rows')), 0) from unnest(v_items) x where x->>'status' = 'error'),
      'lots_changed', n_lots,
      'blank_quantity', n_blank));
  return v_plan || jsonb_build_object('hash', md5(v_plan::text));
end;
$$;

-- p_request: 미리보기마다 화면에서 만든 요청 번호. 같은 번호로 다시 호출하면 저장된 결과를 돌려준다.
-- p_expected: 미리보기의 hash. 그 사이 재고·품목·거래처가 바뀌어 계획이 달라졌으면 거절한다(PT409).
-- p_options: preview 옵션 + { exclude_errors, create_drafts }
create function public.confirm_stock_import(
  p_clinic uuid, p_request uuid, p_rows jsonb, p_options jsonb, p_expected text,
  p_confirm_overwrite boolean default false, p_file_name text default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_hash text := md5(concat_ws('|', p_rows::text, p_options::text, p_expected));
  v_saved public.stock_imports;
  v_plan jsonb;
  v_result jsonb;
  v_suppliers jsonb := '{}';
  v_count uuid;
  v_item uuid;
  v_id uuid;
  v_lot uuid;
  v_drafted int := 0;
  s jsonb;
  i jsonb;
  l jsonb;
  v jsonb;
begin
  perform assert_member(p_clinic);
  if p_request is null or p_expected is null then
    raise exception '요청 정보가 올바르지 않습니다';
  end if;
  -- 입고·발주안 생성과 같은 순서로 병원 단위 잠금을 잡는다.
  perform 1 from clinics where id = p_clinic for update;

  select * into v_saved from stock_imports where clinic_id = p_clinic and request_id = p_request;
  if found then
    if v_saved.payload_hash <> v_hash then
      raise exception '이미 처리한 요청입니다. 미리보기를 다시 해 주세요' using errcode = 'PT409';
    end if;
    return v_saved.result || jsonb_build_object('repeated', true);
  end if;

  -- 화면에서 직접 고치는 경로도 막고 최신 상태로 계획을 다시 만든다.
  perform 1 from suppliers where clinic_id = p_clinic order by id for update;
  perform 1 from items where clinic_id = p_clinic order by id for update;
  perform 1 from stock_lots where clinic_id = p_clinic order by id for update;
  v_plan := preview_stock_import(p_clinic, p_rows, p_options);
  if v_plan->>'hash' <> p_expected then
    raise exception '미리보기 이후 재고나 품목·거래처 정보가 바뀌었습니다. 다시 미리보기 해 주세요' using errcode = 'PT409';
  end if;
  if (v_plan->'counts'->>'error_rows')::int > 0 and not coalesce((p_options->>'exclude_errors')::boolean, false) then
    raise exception '오류가 있는 행이 있어 등록하지 않았습니다';
  end if;
  if (v_plan->'counts'->>'create')::int + (v_plan->'counts'->>'update')::int = 0 then
    raise exception '새로 등록하거나 바꿀 내용이 없습니다';
  end if;
  if not coalesce(p_confirm_overwrite, false) and exists (
    select from jsonb_array_elements(v_plan->'items') x, jsonb_array_elements(x->'lots') y
    where x->>'status' = 'update' and y->'before' <> y->'after')
  then
    raise exception '기존 재고 변경을 확인해 주세요';
  end if;

  for s in select * from jsonb_array_elements(v_plan->'new_suppliers') loop
    insert into suppliers (clinic_id, company, rep_name, phone, email, preferred_channel)
      values (p_clinic, s->>'company', s->>'rep_name', s->>'phone', s->>'email',
        case when s->>'phone' is null then 'email' else 'alimtalk' end)
      returning id into v_id;
    v_suppliers := v_suppliers || jsonb_build_object(s->>'key', v_id);
  end loop;

  for i in select * from jsonb_array_elements(v_plan->'items') x where x->>'status' in ('create', 'update') loop
    v := i->'values';
    v_id := coalesce(v->>'supplier_id', v_suppliers->>(v->>'supplier_key'))::uuid;
    if i->>'status' = 'create' then
      insert into items (clinic_id, name, spec, manufacturer, unit, safety_stock, reorder_qty, supplier_id, memo)
        values (p_clinic, i->>'name', i->>'spec', v->>'manufacturer', i->>'unit',
          coalesce((v->>'safety_stock')::int, 0), coalesce((v->>'reorder_qty')::int, 1), v_id, v->>'memo')
        returning id into v_item;
    else
      v_item := (i->>'item_id')::uuid;
      update items set
        manufacturer = coalesce(v->>'manufacturer', manufacturer),
        safety_stock = coalesce((v->>'safety_stock')::int, safety_stock),
        reorder_qty = coalesce((v->>'reorder_qty')::int, reorder_qty),
        supplier_id = coalesce(v_id, supplier_id),
        memo = coalesce(v->>'memo', memo),
        active = true
      where id = v_item and clinic_id = p_clinic;
    end if;

    for l in select * from jsonb_array_elements(i->'lots') x where x->'before' <> x->'after' loop
      if v_count is null then
        insert into stock_counts (clinic_id, counted_by, note)
          values (p_clinic, auth.uid(), case when coalesce(p_confirm_overwrite, false) then '엑셀 재고 맞춤' else '엑셀 초기 재고' end)
          returning id into v_count;
      end if;
      -- 같은 유효기간·LOT이 여러 줄이면 한 줄로 모은다.
      v_lot := null;
      if (l->>'after')::int > 0 then
        select id into v_lot from stock_lots where clinic_id = p_clinic and item_id = v_item
          and expiry_date is not distinct from (l->>'expiry_date')::date and lot_no is not distinct from l->>'lot_no'
          order by id limit 1;
      end if;
      delete from stock_lots where clinic_id = p_clinic and item_id = v_item and id is distinct from v_lot
        and expiry_date is not distinct from (l->>'expiry_date')::date and lot_no is not distinct from l->>'lot_no';
      if v_lot is not null then
        update stock_lots set quantity = (l->>'after')::int, updated_at = now() where id = v_lot;
      elsif (l->>'after')::int > 0 then
        insert into stock_lots (clinic_id, item_id, expiry_date, lot_no, quantity)
          values (p_clinic, v_item, (l->>'expiry_date')::date, l->>'lot_no', (l->>'after')::int);
      end if;
      insert into stock_count_lines (count_id, item_id, expiry_date, lot_no, quantity_before, quantity_after)
        values (v_count, v_item, (l->>'expiry_date')::date, l->>'lot_no', (l->>'before')::int, (l->>'after')::int);
    end loop;
  end loop;

  -- 발주안(draft)까지만 만든다. 승인과 발송은 하지 않는다.
  if coalesce((p_options->>'create_drafts')::boolean, false) then
    v_drafted := generate_order_drafts(p_clinic);
  end if;

  v_result := jsonb_build_object(
    'repeated', false,
    'created', v_plan->'counts'->'create', 'updated', v_plan->'counts'->'update', 'unchanged', v_plan->'counts'->'same',
    'excluded_items', v_plan->'counts'->'error_items', 'excluded_rows', v_plan->'counts'->'excluded_rows',
    'new_suppliers', jsonb_array_length(v_plan->'new_suppliers'),
    'lots_changed', v_plan->'counts'->'lots_changed', 'drafted', v_drafted);
  insert into stock_imports (clinic_id, request_id, created_by, file_name, payload_hash, count_id, result)
    values (p_clinic, p_request, auth.uid(), left(p_file_name, 200), v_hash, v_count, v_result);
  return v_result;
end;
$$;

revoke all on function public.preview_stock_import(uuid, jsonb, jsonb),
  public.confirm_stock_import(uuid, uuid, jsonb, jsonb, text, boolean, text) from public, anon;
grant execute on function public.preview_stock_import(uuid, jsonb, jsonb),
  public.confirm_stock_import(uuid, uuid, jsonb, jsonb, text, boolean, text) to authenticated;
