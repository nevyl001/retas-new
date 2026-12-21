begin;
set local lock_timeout='3s';
alter table membership_benefits
 add column category text, add column sponsor text, add column logo text, add column image text,
 add column terms text, add column published_at timestamptz, add column event_id uuid,
 add column amount numeric(12,2),add column base_mxn numeric(12,2),add column destination text,
 add column validation text,add column capacity int check(capacity>0),add column per_player int not null default 1 check(per_player>0),
 add column revision uuid not null default gen_random_uuid(),
 add constraint privilege_price check (amount>=0 and base_mxn>=0 and (kind<>'percentage' or amount<=100));
create index privilege_window on membership_benefits(ends,published_at) where enabled;
create table privilege_log(
 id uuid primary key default gen_random_uuid(),benefit uuid not null references membership_benefits,
 rev uuid not null,player uuid not null references riviera_official_player_identity(official_player_key),
 action text not null check(action in ('view','click','request')),at timestamptz not null default clock_timestamp(),
 confirmed timestamptz,actor uuid,discount numeric(12,2),final_mxn numeric(12,2),event_id uuid,sponsor text,
 check((confirmed is null)=(actor is null)),check(discount>=0 and final_mxn>=0));
alter table privilege_log enable row level security;
revoke all on privilege_log from public,anon,authenticated,service_role;
create index privilege_count on privilege_log(benefit,player,at);
create unique index privilege_event_once on privilege_log(player,event_id) where confirmed is not null and event_id is not null;
create function card_privileges(p_actor uuid,p_session text,p_rid text,p_op text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 b membership_benefits; l privilege_log; k uuid; n int; own_count int; savings numeric; price numeric;
 bid uuid:=nullif(p_input->>'id','')::uuid; ts timestamptz:=clock_timestamp(); admin boolean:=p_actor is not null;
 skip_n int:=greatest(0,coalesce((p_input->>'offset')::int,0));
begin
 if admin then
  if not exists(select from admin_users where user_id=p_actor) then raise exception 'forbidden';end if;
  if p_op='catalog' then
   return jsonb_build_object(
    'clubs',(select jsonb_agg(jsonb_build_object('id',id,'name',get_organizador_display_name(id)) order by name) from users where not is_student_only_account(id)),
    'events',(select jsonb_agg(to_jsonb(e)) from (
      select * from (select id,name,'Retas' category from tournaments union all select id,nombre,'Torneos' from torneo_express) t
      where name ilike '%'||left(coalesce(p_input->>'search',''),80)||'%' order by name,id limit 60) e));
  end if;
  if p_op='report' then
    return jsonb_build_object(
     'active',(select count(*) from membership_benefits where enabled and published_at<=ts and starts<=ts and ends>ts),
     'expired',(select count(*) from membership_benefits where ends<=ts),
     'people',(select count(distinct player) from privilege_log where confirmed is not null),
     'uses',(select count(*) from privilege_log where confirmed is not null),
     'savings',(select sum(discount) from privilege_log where confirmed is not null),
     'conversion',(with cohort as (select player,min(at) enrolled from membership_events where op='select' and details->>'plan'='ID' group by player)
      select round(100.0*count(*) filter(where exists(select from membership_events e where e.player=c.player and e.op in ('gift','confirm') and e.at>c.enrolled))/nullif(count(*),0),1) from cohort c),
     'history',(select jsonb_agg(to_jsonb(h)) from (select v.title,x.confirmed,x.actor,x.discount,x.final_mxn,x.sponsor,x.event_id from privilege_log x join membership_benefits v on v.id=x.benefit where x.confirmed is not null order by confirmed desc limit 25 offset skip_n) h),
     'items',(select jsonb_agg(to_jsonb(m) order by uses desc) from (
      select v.*,count(x.confirmed) uses,count(*) filter(where action='view') views,count(*) filter(where action='click') clicks,count(*) filter(where action='request') requests
      from membership_benefits v left join privilege_log x on x.benefit=v.id group by v.id order by uses desc,v.id limit 25 offset skip_n)m));
  end if;
  if p_op='save' then
   b:=jsonb_populate_record(null::membership_benefits,p_input);
   if b.title is null or trim(b.title)='' or nullif(trim(b.terms),'') is null or b.ends is null or b.published_at is null
    or nullif(trim(b.sponsor),'') is null or b.validation not in ('manual','code','link','contact') or b.validation is null
    or b.kind not in ('percentage','fixed','code','product','service','early','experience','link','contact')
    or (b.kind in ('percentage','fixed') and (coalesce(b.amount,0)<=0 or coalesce(b.base_mxn,0)<=0 or (b.kind='fixed' and b.amount>b.base_mxn)))
    or (b.destination is not null and b.destination !~ '^https://[A-Za-z0-9.-]+(/|$)')
    or (b.validation in ('link','contact') and b.destination is null)
    or (b.category='Retas' and not exists(select from tournaments where id=b.event_id))
    or (b.category='Torneos' and not exists(select from torneo_express where id=b.event_id))
    or (b.event_id is not null and b.category not in ('Retas','Torneos')) then raise exception 'invalid';end if;
   if bid is null then b.id:=gen_random_uuid();b.authorized_by:=p_actor;b.revision:=gen_random_uuid();
    insert into membership_benefits select b.*;
   else
    perform 1 from membership_benefits where id=bid and revision=b.revision for update;
    if not found then raise exception 'conflict';end if;
    if exists(select from privilege_log x join membership_benefits v on x.benefit=v.id where v.id=bid and x.confirmed is not null
       and (v.event_id is distinct from b.event_id or v.sponsor<>b.sponsor)) then raise exception 'history';end if;
    update membership_benefits set title=b.title,description=b.description,kind=b.kind,club=b.club,authorized_by=p_actor,
     starts=b.starts,ends=b.ends,enabled=b.enabled,category=b.category,sponsor=b.sponsor,logo=b.logo,image=b.image,terms=b.terms,
     published_at=b.published_at,event_id=b.event_id,amount=b.amount,base_mxn=b.base_mxn,destination=b.destination,
     validation=b.validation,capacity=b.capacity,per_player=b.per_player,revision=gen_random_uuid() where id=bid;
   end if;
   return jsonb_build_object('id',b.id);
  end if;
  if p_op<>'redeem' then raise exception 'operation';end if;
  select * into strict l from privilege_log where id=(p_input->>'code')::uuid and action='request' and confirmed is null for update;
  bid:=l.benefit;k:=l.player;
  perform 1 from wallet_credentials where official_player_key=k and revoked_at is null and selected_at is not null for update;
  if not found then raise exception 'inactive';end if;
 else
  select c.official_player_key into strict k from wallet_credentials c join riviera_official_player_identity i
   on i.official_player_key=c.official_player_key and i.canonical_riviera_jugador_id=c.verified_profile
   join riviera_jugadores j on j.id=c.verified_profile and j.visible_publico and j.estado='activo'
   where c.session_hash=p_session and c.riviera_id=p_rid and i.riviera_id=p_rid and c.session_until>ts and c.revoked_at is null and c.selected_at is not null for update of c;
  if p_op='list' then
   return jsonb_build_object('items',(select jsonb_agg(to_jsonb(m)) from (
    select v.id,v.revision,v.title,v.description,v.category,v.kind,v.sponsor,v.logo,v.image,v.terms,v.starts,v.ends,v.amount,
     v.base_mxn,v.validation,v.per_player,case when v.capacity is not null then greatest(0,v.capacity-(select count(*) from privilege_log where benefit=v.id and confirmed is not null)) end available
    from membership_benefits v where v.enabled and v.published_at<=ts and v.starts<=ts and v.ends>ts order by v.ends,v.id limit 12 offset skip_n)m));
  end if;
  if p_op not in ('view','click','request') then raise exception 'operation';end if;
 end if;
 select * into strict b from membership_benefits where id=bid for update;
 ts:=clock_timestamp();
 if not b.enabled or b.published_at is null or b.published_at>ts or b.starts>ts or b.ends is null or b.ends<=ts
 or b.revision is distinct from (case when admin then l.rev else (p_input->>'revision')::uuid end) then raise exception 'inactive';end if;
 if p_op in ('view','click') then
  insert into privilege_log(benefit,rev,player,action) values(bid,b.revision,k,p_op);
  return '{"ok":true}';
 end if;
 if membership_state(k,ts)->>'plan' is distinct from 'BLACK' then raise exception 'black';end if;
 select count(*),count(*) filter(where player=k) into n,own_count from privilege_log where benefit=bid and confirmed is not null;
 if n>=b.capacity or own_count>=b.per_player or exists(select from privilege_log where event_id=b.event_id and player=k and confirmed is not null) then raise exception 'limit';end if;
 price:=b.base_mxn;
 if b.kind in ('fixed','percentage') then
   savings:=case when b.kind='fixed' then b.amount else round(price*b.amount/100,2) end;
 end if;
 if admin then
  if l.at<=ts-interval '10 minutes' or p_input->>'verified' is distinct from 'true' then raise exception 'expired';end if;
  update privilege_log set confirmed=ts,actor=p_actor,discount=savings,final_mxn=price-coalesce(savings,0) where id=l.id;
 else
  select * into l from privilege_log where player=k and benefit=bid and rev=b.revision and action='request' and confirmed is null and at>ts-interval '10 minutes' limit 1;
  if not found then
   insert into privilege_log(benefit,rev,player,action,event_id,sponsor,at) values(bid,b.revision,k,'request',b.event_id,b.sponsor,ts) returning * into l;
  end if;
 end if;
 return jsonb_build_object('code',l.id,'until',least(l.at+interval '10 minutes',b.ends),'destination',b.destination,'final',price-coalesce(savings,0),'title',b.title,'discount',savings);
end $$;
revoke all on function card_privileges(uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function card_privileges(uuid,text,text,text,jsonb) to service_role;
commit;
