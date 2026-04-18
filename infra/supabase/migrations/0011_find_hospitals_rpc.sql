-- RPC: find_hospitals_within_radius
-- Returns hospitals within `radius_meters` of a lat/lng, with their capability tags.
-- Clients can post-filter by required tags in TS for flexibility (intersection vs. union).

create or replace function public.find_hospitals_within_radius(
  origin_lat double precision,
  origin_lng double precision,
  radius_meters double precision
) returns table (
  hospital_id uuid,
  name text,
  city text,
  state text,
  lat double precision,
  lng double precision,
  distance_meters double precision,
  capabilities text[]
)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select
    h.id as hospital_id,
    h.name,
    h.city,
    h.state,
    st_y(h.location::geometry)::double precision as lat,
    st_x(h.location::geometry)::double precision as lng,
    st_distance(h.location, st_makepoint(origin_lng, origin_lat)::geography)::double precision as distance_meters,
    coalesce(array_agg(hc.capability_tag) filter (where hc.capability_tag is not null), array[]::text[]) as capabilities
  from public.hospitals h
  left join public.hospital_capabilities hc on hc.hospital_id = h.id
  where h.location is not null
    and st_dwithin(h.location, st_makepoint(origin_lng, origin_lat)::geography, radius_meters)
  group by h.id, h.name, h.city, h.state, h.location
  order by distance_meters asc;
$$;

grant execute on function public.find_hospitals_within_radius(double precision, double precision, double precision)
  to anon, authenticated, service_role;
