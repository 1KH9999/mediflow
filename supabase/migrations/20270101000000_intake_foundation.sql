-- 가입·이관·입고·발송 기능이 함께 쓰는 기반. 기존 행은 그대로 유효하다.

-- 이메일 전용 거래처 허용. 전화와 이메일 중 하나는 반드시 있어야 한다.
alter table public.suppliers
  add column email text,
  add column preferred_channel text not null default 'alimtalk'
    check (preferred_channel in ('alimtalk', 'email', 'both', 'manual'));
alter table public.suppliers alter column phone drop not null;
alter table public.suppliers
  add constraint suppliers_contact_required check (phone is not null or email is not null),
  add constraint suppliers_email_format check (email is null or email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$');

-- 병원 생성: 동시 제출은 사용자 단위로 줄 세우고, 이미 소속 병원이 있으면 그 병원을 돌려준다.
create or replace function public.create_clinic(
  p_name text, p_business_no text, p_phone text, p_display_name text
) returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_id uuid;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('create_clinic:' || auth.uid()::text, 0));
  select clinic_id into v_id from clinic_members where user_id = auth.uid() limit 1;
  if v_id is not null then
    return v_id;
  end if;
  if nullif(trim(p_name), '') is null then
    raise exception '병원명을 입력해 주세요';
  end if;
  insert into clinics (name, business_no, phone)
    values (trim(p_name), nullif(p_business_no, ''), nullif(p_phone, ''))
    returning id into v_id;
  insert into clinic_members (clinic_id, user_id, role, display_name)
    values (v_id, auth.uid(), 'owner', nullif(p_display_name, ''));
  return v_id;
end;
$$;
revoke all on function public.create_clinic(text, text, text, text) from public, anon;
grant execute on function public.create_clinic(text, text, text, text) to authenticated;
