-- Private, bounded hourly intake counters. No raw network address is stored.
create table public.landing_contact_rate_guard (
  hour_start timestamptz not null,
  source_digest text not null check (source_digest ~ '^[0-9a-f]{64}$'),
  accepted integer not null check (accepted between 1 and 6),
  primary key (hour_start, source_digest)
);
alter table public.landing_contact_rate_guard enable row level security;
revoke all on public.landing_contact_rate_guard from public, anon, authenticated;
grant select, insert, update, delete on public.landing_contact_rate_guard to service_role;

-- Both UI and database must explicitly opt in. A fresh deployment is closed.
create table public.landing_contact_intake_switch (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false
);
alter table public.landing_contact_intake_switch enable row level security;
revoke all on public.landing_contact_intake_switch from public, anon, authenticated;
grant select on public.landing_contact_intake_switch to service_role;
insert into public.landing_contact_intake_switch(enabled) values (false);

create function public.record_landing_contact_guarded(
  p_name text, p_email text, p_whatsapp text, p_consent_version text,
  p_consent_text text, p_source_digest text
) returns text
language plpgsql security invoker set search_path = ''
as $$
declare
  v_hour timestamptz;
  v_result text;
begin
  if p_source_digest is null or p_source_digest !~ '^[0-9a-f]{64}$'
     or p_consent_version is distinct from 'landing-whatsapp-contact-v1'
     or p_consent_text is distinct from 'Autorizo a Zuno Propect a me chamar no WhatsApp para responder a este pedido. Posso pedir para parar a qualquer momento.' then
    return 'invalid';
  end if;
  -- Same lock as the underlying intake RPC: dedupe and both caps are atomic.
  perform pg_catalog.pg_advisory_xact_lock(90431620261206);
  if not exists (select 1 from public.landing_contact_intake_switch where singleton and enabled) then
    return 'disabled';
  end if;
  v_hour := pg_catalog.date_trunc('hour', pg_catalog.clock_timestamp(), 'UTC');
  if exists (
    select 1 from public.landing_whatsapp_contact_requests
    where (whatsapp=p_whatsapp or email=p_email)
      and consent_version=p_consent_version and withdrawn_at is null
      and contact_pending and consented_at > pg_catalog.clock_timestamp() - interval '1 day'
  ) then
    return 'accepted';
  end if;
  if exists (select 1 from public.landing_contact_rate_guard
    where hour_start=v_hour and source_digest=p_source_digest and accepted>=6) then
    return 'limit';
  end if;
  v_result := public.record_landing_whatsapp_contact(
    p_name, p_email, p_whatsapp, p_consent_version, p_consent_text
  );
  if v_result = 'accepted' then
    delete from public.landing_contact_rate_guard where hour_start < v_hour - interval '1 hour';
    insert into public.landing_contact_rate_guard as counters(hour_start,source_digest,accepted)
    values (v_hour,p_source_digest,1)
    on conflict (hour_start,source_digest) do update
    set accepted=counters.accepted+1;
  end if;
  return v_result;
end;
$$;
revoke all on function public.record_landing_contact_guarded(text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.record_landing_contact_guarded(text,text,text,text,text,text) to service_role;
