begin;
set local lock_timeout='3s';
create table public.club_inbox_rules(
 club uuid primary key references public.users(id), minimum int not null check(minimum between 1 and 999)
);
create table public.club_inbox_permissions(
 credential uuid references public.wallet_credentials(id), club uuid references public.users(id),
 invitations boolean not null default false, email boolean not null default false, phone boolean not null default false,
 changed_at timestamptz not null default now(), primary key(credential,club)
);
create table public.club_inbox_messages(
 id uuid primary key default gen_random_uuid(), credential uuid not null, club uuid not null,
 body text not null check(length(body) between 1 and 360), sent_at timestamptz not null default clock_timestamp(),
 read_at timestamptz, hidden_at timestamptz, drafted_at timestamptz,
 foreign key(credential,club) references public.club_inbox_permissions(credential,club)
);
create index club_inbox_recent on public.club_inbox_messages(credential,sent_at desc);
create index club_inbox_by_club on public.club_inbox_messages(club,credential,sent_at desc);
create table public.club_inbox_push(
 credential uuid primary key references public.wallet_credentials(id), subscription jsonb not null,
 binding text not null, endpoint text unique not null
);
alter table public.club_inbox_rules enable row level security;
alter table public.club_inbox_permissions enable row level security;
alter table public.club_inbox_messages enable row level security;
alter table public.club_inbox_push enable row level security;
revoke all on public.club_inbox_rules,public.club_inbox_permissions,public.club_inbox_messages,public.club_inbox_push
 from public,anon,authenticated,service_role;

create function public.club_inbox(p_actor uuid, sess text, rid text, op text, x jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 c wallet_credentials; pref club_inbox_permissions; m club_inbox_messages;
 target uuid; threshold int; total int; payload jsonb; msg text;
begin
 if p_actor is null then
  select * into c from wallet_credentials where session_hash=sess and riviera_id=rid
    and session_until>clock_timestamp() and selected_at is not null and activated_at is not null and revoked_at is null for update;
  if not found or card_status(rid) is not true then return null; end if;
  if op='preferences' then
   target:=(x->>'club')::uuid;
   if not exists(select from wallet_visits where club=target and credential=c.id and voided_at is null) and not exists(select from club_inbox_permissions where credential=c.id and club=target) then return null;end if;
   insert into club_inbox_permissions(credential,club,invitations,email,phone)
   values(c.id,target,x->'invitations'='true'::jsonb,x->'invitations'='true'::jsonb and x->'email'='true'::jsonb,x->'invitations'='true'::jsonb and x->'phone'='true'::jsonb)
   on conflict(credential,club) do update set invitations=excluded.invitations,
    email=excluded.invitations and excluded.email,phone=excluded.invitations and excluded.phone,changed_at=clock_timestamp();
   return '{"ok":true}';
  elsif op='push' then
   delete from club_inbox_push where credential=c.id;
   if x ? 'subscription' then
    insert into club_inbox_push values(c.id,x->'subscription',sess,x->'subscription'->>'endpoint')
     on conflict(endpoint) do update set credential=c.id,binding=sess,subscription=excluded.subscription;
   end if;
   return '{"ok":true}';
  elsif op in ('read','hide') then
   update club_inbox_messages set read_at=coalesce(read_at,clock_timestamp()),
    hidden_at=case when op='hide' then clock_timestamp() end
    where credential=c.id and id=(x->>'id')::uuid and hidden_at is null;
   if not found then return null;end if;
   return '{"ok":true}';
  elsif op='inbox' then
   return jsonb_build_object(
    'push',exists(select from club_inbox_push where credential=c.id and binding=sess),
    'clubs',coalesce((select jsonb_agg(jsonb_build_object('club',v.club,'name',get_organizador_display_name(v.club),
     'invitations',coalesce(p.invitations,false),'email',coalesce(p.email,false),'phone',coalesce(p.phone,false)) order by v.last_visit desc)
     from (select club,max(at) last_visit from (select club,visited_at as at from wallet_visits where credential=c.id and voided_at is null union all select club,changed_at from club_inbox_permissions where credential=c.id) history group by club) v
     left join club_inbox_permissions p on p.club=v.club and p.credential=c.id),'[]'::jsonb),
    'messages',coalesce((select jsonb_agg(to_jsonb(t) order by t.sent_at desc) from (
      select id,club,get_organizador_display_name(club) as name,body,sent_at,read_at from club_inbox_messages
      where credential=c.id and hidden_at is null and sent_at>now()-interval '30 days' order by sent_at desc limit 10
    ) t),'[]'::jsonb));
  end if;
  return null;
 end if;
 if sess is not null or rid is not null or not coalesce(wallet_network_27(p_actor,'club','{}') ? 'minutes',false) then return null;end if;
 if op='rule' then
  insert into club_inbox_rules values(p_actor,(x->>'minimum')::int)
   on conflict(club) do update set minimum=excluded.minimum;
  return '{"ok":true}';
 end if;
 select minimum into threshold from club_inbox_rules where club=p_actor for share;
 if op='audience' then
  return jsonb_build_object('minimum',threshold,'players',coalesce((select jsonb_agg(to_jsonb(t) order by t.latest desc) from (
    select w.riviera_id as rid,j.nombre as name,count(*) as visits,max(v.visited_at) as latest
    from wallet_visits v join wallet_credentials w on w.id=v.credential and w.revoked_at is null
      and w.selected_at is not null and w.activated_at is not null
    join club_inbox_permissions p on p.credential=w.id and p.club=p_actor and p.invitations
    join riviera_jugadores j on j.id=w.verified_profile and j.estado='activo'
    where v.club=p_actor and v.voided_at is null and (coalesce(x->>'search','')='' or w.riviera_id=x->>'search')
    group by w.id,j.nombre having count(*)>=threshold order by max(v.visited_at) desc,w.id limit 20
    ) t),'[]'::jsonb));
 end if;
 if threshold is null or op not in ('send','contact','email') then return null;end if;
 select * into c from wallet_credentials where riviera_id=x->>'rid' and revoked_at is null
   and activated_at is not null and selected_at is not null for update;
 if not found or card_status(c.riviera_id) is not true then return null;end if;
 select * into pref from club_inbox_permissions where credential=c.id and club=p_actor and invitations for share;
 if not found then return null;end if;
 select count(*) into total from wallet_visits where credential=c.id and club=p_actor and voided_at is null;
 if total<threshold then return null;end if;
 if op='send' then
  msg:=trim(x->>'body');
  if exists(select from club_inbox_messages where credential=c.id and club=p_actor and sent_at>clock_timestamp()-interval '7 days')
    or (select count(*) from club_inbox_messages where credential=c.id and sent_at>clock_timestamp()-interval '7 days')>=3
   then return '{"limited":true}';end if;
  insert into club_inbox_messages(credential,club,body) values(c.id,p_actor,msg) returning * into m;
  return jsonb_build_object('id',m.id,'subscription',(select subscription from club_inbox_push
    where credential=c.id and binding=c.session_hash and c.session_until>now()));
 end if;
 select * into m from club_inbox_messages where credential=c.id and club=p_actor order by sent_at desc limit 1 for update;
 if not found or m.read_at is null or m.hidden_at is not null or m.sent_at<now()-interval '30 days' then return '{"locked":true}';end if;
 select jsonb_strip_nulls(jsonb_build_object('email',case when pref.email and trim(j.email) ~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]+$' and lower(trim(j.email)) not like '%@padel.local' then trim(j.email) end,
   'phone',case when pref.phone then nullif(trim(j.telefono),'') end)) into payload
 from riviera_jugadores j where j.id=c.verified_profile and j.estado='activo';
 if op='contact' then return payload||jsonb_build_object('drafted',m.drafted_at is not null);end if;
 if m.drafted_at is not null or payload->>'email' is null then return null;end if;
 update club_inbox_messages set drafted_at=clock_timestamp() where id=m.id;
 return jsonb_build_object('id',m.id,'email',payload->'email','body',m.body,'name',get_organizador_display_name(p_actor));
end $$;
revoke all on function public.club_inbox(uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.club_inbox(uuid,text,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
