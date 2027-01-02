-- Confirmación administrativa de un pago externo. No inicia cobros.
begin;
set local lock_timeout = '3s';

create or replace function public.membership_confirm_manual(p_actor uuid, p_input jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  k uuid;
  req uuid := (p_input->>'request')::uuid;
  ref text := nullif(upper(btrim(p_input->>'reference')), '');
  memo text := nullif(btrim(p_input->>'note'), '');
  cutoff date;
  ts timestamptz;
  previous_end timestamptz;
  start_at timestamptz;
  finish timestamptz;
  price int;
  order_id uuid;
  prior public.membership_events;
begin
  if not exists (select 1 from public.admin_users where user_id = p_actor) then
    raise exception 'forbidden';
  end if;
  if req is null or (p_input->'verified') is distinct from 'true'::jsonb then
    raise exception 'unverified';
  end if;
  if (ref is not null and ref !~ '^[A-Z0-9_-]{6,100}$')
     or (ref is null and coalesce(length(memo), 0) < 6) or length(memo) > 500 then
    raise exception 'reference';
  end if;
  if coalesce(p_input->>'end','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'date';
  end if;
  cutoff := (p_input->>'end')::date;
  -- El último día incluido termina a la medianoche local siguiente.
  finish := (cutoff + 1)::timestamp at time zone 'America/Mexico_City';
  -- Mismo orden de bloqueos que membership_admin, también frente a downgrade.
  select official_player_key into strict k from public.riviera_official_player_identity
    where riviera_id = p_input->>'rid' for update;
  select * into prior from public.membership_events where request = req;
  if found then
    if prior.actor = p_actor and prior.player = k and prior.op = 'confirm'
       and prior.details->>'channel' = 'manual'
       and prior.details->>'reference' = coalesce(ref, 'MANUAL:' || req::text)
       and (prior.details->>'note') is not distinct from memo
       and (prior.details->>'ends')::timestamptz = finish
       and prior.details->>'mxn' = p_input->>'mxn' then
      return jsonb_build_object('ok', true, 'repeated', true);
    end if;
    raise exception 'stale';
  end if;
  perform 1 from public.wallet_credentials
    where official_player_key = k and riviera_id = p_input->>'rid'
      and activated_at is not null and selected_at is not null and revoked_at is null for update;
  if not found then raise exception 'inactive'; end if;
  select mxn into strict price from public.membership_plans where plan = 'BLACK' for share;
  select max(ends) into previous_end from public.membership_periods
    where player = k and cancelled_at is null;
  select id into order_id from public.membership_orders
    where player = k and confirmed is null and rejected_at is null for update;
  if (p_input->>'mxn')::int is distinct from price
     or (p_input->>'previous')::timestamptz is distinct from previous_end
     or (p_input->>'order')::uuid is distinct from order_id then
    raise exception 'stale';
  end if;
  ts := clock_timestamp();
  start_at := greatest(ts, previous_end);
  if finish <= start_at then raise exception 'date'; end if;

  perform public.membership_expiry(k);
  -- Una nota sin folio recibe un identificador interno fuera del formato bancario.
  ref := coalesce(ref, 'MANUAL:' || req::text);
  if order_id is null then
    insert into public.membership_orders(player, reference, actor, confirmed, mxn)
      values(k, ref, p_actor, ts, price) returning id into order_id;
  else
    update public.membership_orders set reference = ref, actor = p_actor, confirmed = ts
      where id = order_id and player = k and mxn = price and confirmed is null and rejected_at is null;
    if not found then raise exception 'stale'; end if;
  end if;
  insert into public.membership_periods(payment, player, starts, ends)
    values(order_id, k, start_at, finish);
  insert into public.membership_events(player, actor, op, details, request)
    values(k, p_actor, 'confirm', jsonb_build_object(
      'channel', 'manual', 'reference', ref, 'note', memo, 'mxn', price,
      'order', order_id, 'starts', start_at, 'ends', finish, 'lastDay', cutoff
    ), req);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.membership_confirm_manual(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.membership_confirm_manual(uuid,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
