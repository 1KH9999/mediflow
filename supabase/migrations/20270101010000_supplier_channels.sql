-- 채널별(알림톡·이메일) 발송 기록.
-- 승인(orders.status = 'sent')과 발송은 별개이며, 발송 시도는 notifications 에 채널별로 한 줄씩 남는다.
-- 기존 행은 모두 알림톡이었으므로 channel 기본값으로 채워진다. 기존 데이터는 바꾸지 않는다.

alter table public.notifications
  add column channel text not null default 'alimtalk' check (channel in ('alimtalk', 'email')),
  add column to_email text,
  add column provider_ref text;   -- 발송사가 돌려준 접수 번호 (모의 발송은 'mock:' 으로 시작)
alter table public.notifications alter column to_phone drop not null;
alter table public.notifications add constraint notifications_recipient_matches_channel check (
  (channel = 'alimtalk' and to_phone is not null) or (channel = 'email' and to_email is not null)
);
create index notifications_by_order_channel on public.notifications (order_id, channel, created_at desc);

-- 채널 하나의 발송 시도를 선점한다. 담당자가 화면에서 본 그 채널의 마지막 시도(p_previous)와 비교하므로
-- 두 번 누르거나 오래된 화면에서는 다시 보낼 수 없다. 채널끼리는 서로 영향을 주지 않는다.
-- 이미 접수된 채널은 p_resend = true 로 명시해야만 다시 보낼 수 있다.
create function public.claim_order_delivery(
  p_order uuid, p_channel text, p_previous uuid, p_recipient text, p_body text, p_resend boolean default false
) returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_order public.orders;
  previous public.notifications;
  attempt uuid;
begin
  if p_channel is null or p_channel not in ('alimtalk', 'email') then
    raise exception '발송 방식을 확인해 주세요.';
  end if;
  select * into v_order from orders where id = p_order for update;
  perform assert_member(v_order.clinic_id);
  if v_order.status <> 'sent' or v_order.sent_at is null or v_order.sent_at <= now() - interval '168 hours'
    then raise exception '발주 확인 링크가 만료되었거나 처리된 발주입니다.'; end if;
  if not exists (
    select from suppliers where id = v_order.supplier_id and clinic_id = v_order.clinic_id and active
      and p_recipient = (case when p_channel = 'email' then email else phone end)
  ) then raise exception '거래처 연락처를 다시 확인하세요.'; end if;
  select * into previous from notifications
    where order_id = p_order and kind = 'order_request' and channel = p_channel
    order by created_at desc limit 1;
  if previous.id is distinct from p_previous or previous.created_at > now() -
    (case when previous.status = 'pending' then interval '5 minutes' else interval '30 seconds' end)
    then raise exception '최근 발송 기록을 확인하고 잠시 후 다시 시도하세요.'; end if;
  if previous.status = 'sent' and p_resend is not true
    then raise exception '이미 접수된 발송입니다. 다시 보내려면 재발송을 선택하세요.'; end if;
  insert into notifications (clinic_id, order_id, kind, channel, to_phone, to_email, body, created_at)
    values (v_order.clinic_id, p_order, 'order_request', p_channel,
      case when p_channel = 'alimtalk' then p_recipient end,
      case when p_channel = 'email' then p_recipient end,
      p_body, clock_timestamp())
    returning id into attempt;
  return attempt;
end;
$$;

-- 발송 시도의 결과 저장. 접수 여부를 모르면 'pending' 과 사유를 남긴다.
create function public.finish_order_delivery(p_attempt uuid, p_status text, p_error text, p_provider_ref text default null)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update notifications
    set status = p_status, error = left(p_error, 300), provider_ref = left(p_provider_ref, 200)
    where id = p_attempt and kind = 'order_request' and status = 'pending' and is_clinic_member(clinic_id);
  if not found then raise exception '발송 기록을 저장하지 못했습니다.'; end if;
end;
$$;

-- 재배포 전 앱이 쓰는 기존 함수. 서명과 동작은 그대로이고 알림톡 기록만 비교한다.
-- finish_order_message(uuid, text, text) 는 바꿀 필요가 없어 그대로 둔다.
create or replace function public.claim_order_message(p_order uuid, p_previous uuid, p_phone text, p_body text)
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  return claim_order_delivery(p_order, 'alimtalk', p_previous, p_phone, p_body, true);
end;
$$;

revoke all on function public.claim_order_delivery(uuid, text, uuid, text, text, boolean),
  public.finish_order_delivery(uuid, text, text, text),
  public.claim_order_message(uuid, uuid, text, text) from public, anon;
grant execute on function public.claim_order_delivery(uuid, text, uuid, text, text, boolean),
  public.finish_order_delivery(uuid, text, text, text),
  public.claim_order_message(uuid, uuid, text, text) to authenticated;
