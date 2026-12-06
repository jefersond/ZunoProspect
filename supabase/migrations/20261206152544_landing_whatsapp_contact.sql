-- Anonymous visitors reach only the bounded Edge endpoint, never these rows.
create table public.landing_whatsapp_contact_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 100),
  email text not null check (char_length(email) <= 254),
  whatsapp text not null check (whatsapp ~ '^\+55[1-9][0-9]9[0-9]{8}$'),
  consent_version text not null,
  consent_text text not null,
  source text not null default 'zuno_landing_whatsapp_popup',
  consented_at timestamptz not null default clock_timestamp(),
  contact_pending boolean not null default true,
  withdrawn_at timestamptz
);

alter table public.landing_whatsapp_contact_requests enable row level security;
revoke all on public.landing_whatsapp_contact_requests from public, anon, authenticated;
grant select, insert, update, delete on public.landing_whatsapp_contact_requests to service_role;
create index landing_whatsapp_contact_at_idx on public.landing_whatsapp_contact_requests(consented_at desc);
create index landing_whatsapp_contact_lookup_idx on public.landing_whatsapp_contact_requests(whatsapp, email);

create function public.record_landing_whatsapp_contact(
  p_name text, p_email text, p_whatsapp text, p_consent_version text, p_consent_text text
) returns text
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_consent_version is distinct from 'landing-whatsapp-contact-v1'
     or p_consent_text is distinct from 'Autorizo a Zuno Propect a me chamar no WhatsApp para responder a este pedido. Posso pedir para parar a qualquer momento.' then
    return 'invalid';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(90431620261206);
  if exists (select 1 from public.landing_whatsapp_contact_requests
    where whatsapp = p_whatsapp and email = p_email
      and consent_version = p_consent_version and withdrawn_at is null
      and contact_pending and consented_at > clock_timestamp() - interval '1 day') then
    return 'accepted';
  end if;
  if (select count(*) from public.landing_whatsapp_contact_requests
      where consented_at > clock_timestamp() - interval '1 day') >= 100 then
    return 'limit';
  end if;
  insert into public.landing_whatsapp_contact_requests(name, email, whatsapp, consent_version, consent_text)
  values (p_name, p_email, p_whatsapp, p_consent_version, p_consent_text);
  return 'accepted';
end;
$$;
revoke all on function public.record_landing_whatsapp_contact(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_landing_whatsapp_contact(text, text, text, text, text) to service_role;

-- The existing Zuno admin role can consult the queue and record withdrawal.
grant select on public.landing_whatsapp_contact_requests to authenticated;
create policy "Zuno admin can read landing WhatsApp requests"
  on public.landing_whatsapp_contact_requests for select to authenticated
  using ((select public.has_role((select auth.uid()), 'admin'::public.app_role)));

grant update(withdrawn_at, contact_pending) on public.landing_whatsapp_contact_requests to authenticated;
create policy "Zuno admin can withdraw a pending contact request"
  on public.landing_whatsapp_contact_requests for update to authenticated
  using (contact_pending and withdrawn_at is null
    and (select public.has_role((select auth.uid()), 'admin'::public.app_role)))
  with check (not contact_pending and withdrawn_at is not null
    and (select public.has_role((select auth.uid()), 'admin'::public.app_role)));

create function public.stamp_landing_contact_withdrawal() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.withdrawn_at is null and new.withdrawn_at is not null then
    new.withdrawn_at := pg_catalog.clock_timestamp();
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_landing_contact_withdrawal() from public, anon, authenticated;
create trigger stamp_landing_contact_withdrawal
before update of withdrawn_at on public.landing_whatsapp_contact_requests
for each row execute function public.stamp_landing_contact_withdrawal();
