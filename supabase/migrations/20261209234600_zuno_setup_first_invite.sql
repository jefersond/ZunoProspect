-- Attempt-once first-access invitation. Only this project's trusted worker can claim it.
alter table public.zuno_setup_orders
  add column setup_invite_attempted_at timestamptz,
  add column setup_invite_sent_at timestamptz;

create unique index zuno_setup_once_invite_per_email
  on public.zuno_setup_orders(buyer_email) where setup_invite_attempted_at is not null;

create function public.claim_setup_first_invite(p_order_id text)
returns text
language sql security definer set search_path = ''
as $$
  update public.zuno_setup_orders o set setup_invite_attempted_at = statement_timestamp()
  where o.order_id = p_order_id and o.approved_at is not null and o.revoked_at is null
    and o.customer_id is null and o.setup_invite_attempted_at is null
    and not exists (select 1 from public.zuno_setup_orders prior
      where prior.buyer_email = o.buyer_email and prior.setup_invite_attempted_at is not null)
    and not exists (select 1 from auth.users u where lower(btrim(u.email)) = o.buyer_email)
  returning o.buyer_email;
$$;
revoke all on function public.claim_setup_first_invite(text) from public, anon, authenticated;
grant execute on function public.claim_setup_first_invite(text) to service_role;

create function public.mark_setup_invite_sent(p_order_id text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update public.zuno_setup_orders set setup_invite_sent_at = coalesce(setup_invite_sent_at,statement_timestamp())
  where order_id = p_order_id and setup_invite_attempted_at is not null;
  return found;
end $$;
revoke all on function public.mark_setup_invite_sent(text) from public, anon, authenticated;
grant execute on function public.mark_setup_invite_sent(text) to service_role;
