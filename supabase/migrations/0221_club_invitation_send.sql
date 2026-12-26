begin;
set local lock_timeout='3s';

-- Each intentional invitation is independent. Only retries of that request are deduplicated.
alter table public.club_inbox_messages add column if not exists request_id uuid;
create unique index if not exists club_inbox_request_once
  on public.club_inbox_messages(club,credential,request_id) where request_id is not null;

create or replace function public.club_invitation_send(p_actor uuid,x jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  c public.wallet_credentials;
  rule public.club_inbox_rules;
  pref public.club_inbox_permissions;
  m public.club_inbox_messages;
  msg text := trim(x->>'body');
  request_key uuid := (x->>'request_id')::uuid;
  minimum_snapshot int;
begin
  if p_actor is null or request_key is null or msg is null or length(msg) not between 1 and 360
     or not coalesce(public.wallet_network_27(p_actor,'club','{}') ? 'minutes',false)
    then return null; end if;

  select * into rule from public.club_inbox_rules where club=p_actor for share;
  if not found then return null; end if;
  select * into c from public.wallet_credentials where riviera_id=x->>'rid'
    and revoked_at is null and activated_at is not null and selected_at is not null for update;
  if not found or public.card_status(c.riviera_id) is not true then return null; end if;

  -- Same credential lock as preferences. Never overwrite an explicit opt-out.
  select * into pref from public.club_inbox_permissions where credential=c.id and club=p_actor for share;
  if pref.invitations is false then return null; end if;
  if (select count(*) from public.wallet_visits where credential=c.id and club=p_actor and voided_at is null)
     < rule.minimum then return null; end if;

  if position('{promocion}' in msg)>0 then
    if rule.promo_active is not true or rule.promo_version::text is distinct from x->>'promo_version'
       or rule.minimum is distinct from (x->>'minimum')::int then return null; end if;
    if rule.eligibility='BLACK' and public.membership_state(c.official_player_key,clock_timestamp())->>'plan'
       is distinct from 'BLACK' then return null; end if;
    msg:=replace(msg,'{promocion}',rule.promo_title);
    if length(msg)>360 then return null; end if;
    minimum_snapshot:=rule.minimum;
  end if;

  select * into m from public.club_inbox_messages
    where club=p_actor and credential=c.id and request_id=request_key;
  if found then
    if m.body is distinct from msg or m.revoked_at is not null then return null; end if;
    return jsonb_build_object('id',m.id,'replayed',true);
  end if;

  if pref.club is null then
    insert into public.club_inbox_permissions(credential,club,invitations,email,phone,inherited)
      values(c.id,p_actor,true,false,false,true);
  end if;
  insert into public.club_inbox_messages(credential,club,body,promo_minimum,request_id)
    values(c.id,p_actor,msg,minimum_snapshot,request_key) returning * into m;
  return jsonb_build_object('id',m.id,'subscription',(select subscription from public.club_inbox_push
    where credential=c.id and binding=c.session_hash and c.session_until>now()));
end $$;
revoke all on function public.club_invitation_send(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.club_invitation_send(uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
