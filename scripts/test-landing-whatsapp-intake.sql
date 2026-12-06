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

reset role;
set local role anon;
do $test$
begin
  if has_table_privilege('public.landing_whatsapp_contact_requests','select')
     or has_function_privilege('public.record_landing_whatsapp_contact(text,text,text,text,text)','execute') then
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
