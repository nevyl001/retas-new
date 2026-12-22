begin;
-- Only enrich an authenticated lookup. Registration still uses wallet_geo directly.
create function public.wallet_geo_nearby(p_session text, p_rid text, p_fix jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  result jsonb := public.wallet_geo(p_session, p_rid, p_fix, null, null);
  lat1 float8;
  lng1 float8;
  details jsonb;
begin
  if result is null or (result ? 'error' and result->>'error' <> 'outside') then
    return result;
  end if;
  lat1 := (p_fix->>'lat')::float8;
  lng1 := (p_fix->>'lng')::float8;
  -- Same great-circle distance as wallet_geo. No player location is persisted.
  with candidates as (
    select v.club, v.name, v.radius, c.item, c.ord,
      12742000*asin(sqrt(least(1.0,sin(radians(v.lat-lat1)/2)^2+
        cos(radians(lat1))*cos(radians(v.lat))*sin(radians(v.lng-lng1)/2)^2))) as distance
    from public.wallet_venues v
    left join jsonb_array_elements(result->'clubs') with ordinality as c(item,ord)
      on v.club=(c.item->>'id')::uuid
    where v.gps and case when result->>'error' = 'outside'
      then (public.wallet_network_27(v.club,'club','{}') ? 'error') is false
      else c.item is not null end
  )
  select case when result->>'error' = 'outside' then
    jsonb_build_object('nearest', (select jsonb_build_object(
      'name',name,'radius',radius,'distance',round(distance::numeric,1),
      'reason',case when distance>radius then 'distance' else 'precision' end)
      from candidates order by distance,club limit 1))
    else jsonb_build_object('clubs', (select jsonb_agg(item || jsonb_build_object(
      'radius',radius,'distance',round(distance::numeric,1)) order by ord) from candidates))
    end into details;
  return result || details;
end $$;
revoke all on function public.wallet_geo_nearby(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.wallet_geo_nearby(text,text,jsonb) to service_role;
commit;
