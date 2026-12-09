-- Paid, one-off Setup. No subscription entitlement or public order access.
create table public.zuno_setup_orders (
  order_id text primary key check (char_length(order_id) between 1 and 128),
  buyer_email text,
  approved_at timestamptz,
  revoked_at timestamptz,
  customer_id uuid, -- Immutable once claimed; deleting an Auth user must not rebind an old delivery.
  briefing jsonb,
  configuration jsonb,
  check (revoked_at is not null or (buyer_email is not null and approved_at is not null))
);
alter table public.zuno_setup_orders enable row level security;
revoke all on public.zuno_setup_orders from public, anon, authenticated;
create policy setup_owner_read on public.zuno_setup_orders for select to authenticated
  using ((select auth.uid()) = customer_id and approved_at is not null and revoked_at is null);

create function public.record_setup_payment(p_order_id text, p_buyer_email text, p_approved_at timestamptz, p_payment_state text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare normalized_email text := lower(btrim(p_buyer_email)); existing public.zuno_setup_orders%rowtype;
begin
  if p_order_id is null or p_order_id <> btrim(p_order_id) or char_length(p_order_id) not between 1 and 128
     or p_payment_state is null or p_payment_state not in ('approved','revoked') then
    raise exception 'Invalid Setup payment';
  end if;
  if p_payment_state = 'revoked' then
    insert into public.zuno_setup_orders(order_id,revoked_at)
      values (p_order_id,statement_timestamp())
      on conflict (order_id) do update set revoked_at = coalesce(public.zuno_setup_orders.revoked_at,excluded.revoked_at);
    return 'revoked';
  end if;
  if normalized_email is null or char_length(normalized_email) > 254 or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
      or p_approved_at is null or not isfinite(p_approved_at) or p_approved_at > statement_timestamp() + interval '5 minutes' then
    raise exception 'Invalid Setup approval';
  end if;
  insert into public.zuno_setup_orders(order_id,buyer_email,approved_at)
    values (p_order_id,normalized_email,p_approved_at) on conflict (order_id) do nothing;
  select * into strict existing from public.zuno_setup_orders where order_id = p_order_id for update;
  if existing.revoked_at is not null then return 'revoked'; end if;
  if existing.buyer_email <> normalized_email then raise exception 'Setup order identity mismatch'; end if;
  return 'approved';
end $$;
revoke all on function public.record_setup_payment(text,text,timestamptz,text) from public, anon, authenticated;
grant execute on function public.record_setup_payment(text,text,timestamptz,text) to service_role;

create function public.my_setup_workspace()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare uid uuid := auth.uid(); buyer text; has_password boolean; workspaces jsonb;
begin
  select lower(btrim(email)), coalesce(length(encrypted_password),0) > 0 into buyer, has_password
    from auth.users where id = uid and email_confirmed_at is not null;
  if buyer is null then return jsonb_build_object('state','unavailable','orders','[]'::jsonb); end if;
  if not exists(select 1 from public.zuno_setup_orders where (customer_id = uid or (customer_id is null and buyer_email = buyer))
      and approved_at is not null and revoked_at is null) then
    return jsonb_build_object('state','unavailable','orders','[]'::jsonb);
  end if;
  if not has_password then return jsonb_build_object('state','define_password','orders','[]'::jsonb); end if;
  update public.zuno_setup_orders set customer_id = uid
    where customer_id is null and buyer_email = buyer and approved_at is not null and revoked_at is null;
  select coalesce(jsonb_agg(jsonb_build_object('id',order_id,'approved_at',approved_at,'briefing',briefing,'configuration',configuration)
      order by approved_at desc,order_id),'[]'::jsonb) into workspaces from public.zuno_setup_orders
    where customer_id = uid and approved_at is not null and revoked_at is null;
  return jsonb_build_object('state',case when jsonb_array_length(workspaces)>0 then 'active' else 'unavailable' end,'orders',workspaces);
end $$;
revoke all on function public.my_setup_workspace() from public, anon, service_role;
grant execute on function public.my_setup_workspace() to authenticated;

create function public.save_setup_briefing(p_order_id text,p_offer text,p_audience text,p_region text,p_goal text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from unnest(array[p_offer,p_audience,p_region,p_goal]) s(v)
      where v is null or char_length(btrim(v)) not between 1 and 1000) then
    raise exception 'Invalid Setup briefing';
  end if;
  update public.zuno_setup_orders set briefing = jsonb_build_object(
    'offer',btrim(p_offer),'audience',btrim(p_audience),'region',btrim(p_region),'goal',btrim(p_goal))
    where order_id = p_order_id and customer_id = auth.uid() and approved_at is not null and revoked_at is null
      and configuration is null and briefing is null;
  return found;
end $$;
revoke all on function public.save_setup_briefing(text,text,text,text,text) from public, anon, service_role;
grant execute on function public.save_setup_briefing(text,text,text,text,text) to authenticated;

create function public.publish_setup_configuration(p_order_id text,p_niche text,p_region text,p_customer_profile text,p_prospecting_routine text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce((select auth.role()),'') <> 'service_role'
     and not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then
    raise insufficient_privilege using message = 'Setup admin required';
  end if;
  if exists (select 1 from unnest(array[p_niche,p_region,p_customer_profile,p_prospecting_routine]) s(v)
      where v is null or char_length(btrim(v)) not between 1 and 5000) then
    raise exception 'Invalid Setup configuration';
  end if;
  update public.zuno_setup_orders set configuration = jsonb_build_object(
    'niche',btrim(p_niche),'region',btrim(p_region),'customer_profile',btrim(p_customer_profile),'prospecting_routine',btrim(p_prospecting_routine))
    where order_id = p_order_id and approved_at is not null and revoked_at is null and customer_id is not null and briefing is not null;
  return found;
end $$;
revoke all on function public.publish_setup_configuration(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.publish_setup_configuration(text,text,text,text,text) to service_role, authenticated;

create function public.list_setup_operations()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare orders jsonb;
begin
  if not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then
    raise insufficient_privilege using message = 'Setup admin required';
  end if;
  select coalesce(jsonb_agg(to_jsonb(o) order by o.approved_at desc),'[]'::jsonb) into orders
    from (select order_id as id, approved_at, briefing, configuration
    from public.zuno_setup_orders where approved_at is not null and revoked_at is null
    order by (configuration is not null),approved_at desc limit 50) o;
  return orders;
end $$;
revoke all on function public.list_setup_operations() from public, anon, service_role;
grant execute on function public.list_setup_operations() to authenticated;
