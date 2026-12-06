-- Test only inside the disposable GitHub Actions Supabase database.
begin;

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-4000-8000-000000000088', 'zuno-admin-smoke@example.invalid', 'authenticated', 'authenticated', '{"provider":"email"}', '{"full_name":"Zuno Admin Smoke"}', now(), now());
insert into public.user_roles(user_id, role)
values ('00000000-0000-4000-8000-000000000088', 'admin')
on conflict do nothing;

set local role service_role;
do $test$
declare
  consent constant text := 'Autorizo a Zuno Propect a me chamar no WhatsApp para responder a este pedido. Posso pedir para parar a qualquer momento.';
begin
  if public.record_landing_whatsapp_contact('Visitante CI','zuno-smoke@example.invalid','+5527999001234','landing-whatsapp-contact-v1','') <> 'invalid' then
    raise exception 'Expected rejection without valid consent';
  end if;
  for attempt in 1..2 loop
    if public.record_landing_whatsapp_contact('Visitante CI','zuno-smoke@example.invalid','+5527999001234','landing-whatsapp-contact-v1',consent) <> 'accepted' then
      raise exception 'Expected valid synthetic request';
    end if;
  end loop;
  if (select count(*) from public.landing_whatsapp_contact_requests
      where email='zuno-smoke@example.invalid' and consent_text=consent and source='zuno_landing_whatsapp_popup') <> 1 then
    raise exception 'Expected one saved request with consent evidence';
  end if;
end;
$test$;

do $test$
begin
  if public.record_landing_contact_guarded('Teste desligado','zuno-off@example.invalid',
       '+5527999000040','landing-whatsapp-contact-v1',
       'Autorizo a Zuno Propect a me chamar no WhatsApp para responder a este pedido. Posso pedir para parar a qualquer momento.',repeat('a',64)) is distinct from 'disabled' then
    raise exception 'A fresh install must keep intake off';
  end if;
end;
$test$;
reset role;
update public.landing_contact_intake_switch set enabled=true where singleton;
set local role service_role;

do $test$
declare
  consent text := 'Autorizo a Zuno Propect a me chamar no WhatsApp para responder a este pedido. Posso pedir para parar a qualquer momento.';
  version text := 'landing-whatsapp-contact-v1';
  observed text;
begin
  for i in 1..7 loop
    observed := public.record_landing_contact_guarded(
      'Teste local de limite', 'zuno-rate-' || i || '@example.invalid',
      '+55279990000' || lpad(i::text,2,'0'), version, consent, repeat('a',64));
    if observed is distinct from (case when i <= 6 then 'accepted' else 'limit' end) then
      raise exception 'Unexpected result in rate guard: %', observed;
    end if;
  end loop;
  if public.record_landing_contact_guarded('Teste de duplicata','zuno-rate-1@example.invalid',
       '+5527999000008', version, consent, repeat('a',64)) is distinct from 'accepted' then
    raise exception 'Duplicate request should not be charged toward the cap';
  end if;
  if public.record_landing_contact_guarded('Teste de outra origem','zuno-rate-7@example.invalid',
       '+5527999000007', version, consent, repeat('b',64)) is distinct from 'accepted' then
    raise exception 'An independent source should be unaffected';
  end if;
  if public.record_landing_contact_guarded('Teste sem origem','zuno-rate-9@example.invalid',
       '+5527999000009', version, consent, 'missing') is distinct from 'invalid' then
    raise exception 'Missing network digest must fail closed';
  end if;
  if (select count(*) from public.landing_whatsapp_contact_requests where email like 'zuno-rate-%@example.invalid') <> 7 then
    raise exception 'Rate and dedupe guard recorded an unexpected number of rows';
  end if;
end;
$test$;

reset role;
set local role anon;
do $test$
begin
  if has_table_privilege('public.landing_whatsapp_contact_requests','select')
     or has_function_privilege('public.record_landing_whatsapp_contact(text,text,text,text,text)','execute')
     or has_function_privilege('public.record_landing_contact_guarded(text,text,text,text,text,text)','execute')
     or has_table_privilege('public.landing_contact_rate_guard','select') then
    raise exception 'Anonymous visitors must not have direct access';
  end if;
end;
$test$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000089',true);
do $test$
begin
  if exists(select 1 from public.landing_whatsapp_contact_requests where email='zuno-smoke@example.invalid') then
    raise exception 'Non-admin user saw a contact request';
  end if;
end;
$test$;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000088',true);
do $test$
declare affected integer;
begin
  if not exists(select 1 from public.landing_whatsapp_contact_requests
      where email='zuno-smoke@example.invalid' and contact_pending and withdrawn_at is null) then
    raise exception 'Admin could not see consented request';
  end if;
  update public.landing_whatsapp_contact_requests
    set withdrawn_at='2000-01-01 00:00Z', contact_pending=false
    where email='zuno-smoke@example.invalid';
  get diagnostics affected = row_count;
  if affected <> 1 or not exists(select 1 from public.landing_whatsapp_contact_requests
      where email='zuno-smoke@example.invalid' and not contact_pending and withdrawn_at > now() - interval '1 day') then
    raise exception 'Admin withdrawal was not saved and timestamped by the database';
  end if;
  update public.landing_whatsapp_contact_requests set withdrawn_at=null, contact_pending=true where email='zuno-smoke@example.invalid';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Old consent was reactivated'; end if;
end;
$test$;
reset role;

rollback;
