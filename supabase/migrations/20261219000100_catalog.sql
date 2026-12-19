begin;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('profile-photos', 'profile-photos', false, 8388608, array['image/webp']);

-- Restrict this bucket even if another bucket has a broad permissive policy.
create policy protect_profile_photos on storage.objects as restrictive
for all to anon, authenticated using (bucket_id <> 'profile-photos')
with check (bucket_id <> 'profile-photos');

create table public.catalog_stats (
  singleton boolean primary key default true check (singleton),
  views bigint not null default 0,
  orders bigint not null default 0
);
insert into public.catalog_stats default values;

create function public.catalog_count(event text) returns void
language sql set search_path = '' as $$
  update public.catalog_stats
  set views = views + (event = 'views')::int,
      orders = orders + (event = 'orders')::int
  where singleton and event in ('views','orders');
$$;

create table public.profile_audit (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor text not null check (actor ~ '^[0-9a-f]{64}$'),
  profile_id integer not null,
  operation text not null check (operation in ('insert','update','delete')),
  status text not null,
  version integer not null,
  adult boolean not null,
  consent boolean not null
);
create index profile_audit_time on public.profile_audit(occurred_at);

create function public.valid_photos(keys text[]) returns boolean
language sql immutable set search_path = '' as $$
  select cardinality(keys) <= 10 and cardinality(keys) = (
    select count(distinct k) from unnest(keys) k
    where k ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.]webp$'
  );
$$;

create table public.profiles (
  id integer generated always as identity primary key,
  name varchar(40) not null check (trim(name) <> ''),
  age smallint not null check (age between 18 and 100),
  city varchar(60) not null,
  summary varchar(160) not null,
  description varchar(2000),
  height smallint check (height between 100 and 230),
  interests varchar(40)[] not null check (cardinality(interests) <= 12),
  photos text[] not null check (public.valid_photos(photos)),
  status text not null default 'draft'
    check (status in ('draft','review','approved','published','hidden','revoked')),
  adult boolean not null default false,
  consent boolean not null default false,
  position integer not null check (position between 0 and 1000000),
  version integer not null default 1 check (version > 0),
  check (status <> 'published' or (adult and consent and cardinality(photos) > 0))
);
create index profile_order on public.profiles(position, id);
create index published_order on public.profiles(position, id) where status = 'published';

-- Compare versions and append the audit event in the same transaction.
create function public.write_profile(payload jsonb, operator_hash text, deleting boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  p public.profiles := jsonb_populate_record(null::public.profiles, payload);
  result public.profiles;
  action text;
begin
  if deleting then
    action := 'delete';
    delete from public.profiles where id = p.id returning * into result;
  elsif p.id = 0 and p.version = 0 then
    action := 'insert';
    insert into public.profiles(name,age,city,summary,description,height,interests,
      photos,status,adult,consent,position)
    values (p.name,p.age,p.city,p.summary,p.description,p.height,p.interests,
      p.photos,p.status,p.adult,p.consent,p.position) returning * into result;
  else
    action := 'update';
    update public.profiles set name=p.name, age=p.age, city=p.city, summary=p.summary,
      description=p.description, height=p.height, interests=p.interests, photos=p.photos,
      status=p.status, adult=p.adult, consent=p.consent, position=p.position, version=p.version+1
    where id=p.id and version=p.version returning * into result;
  end if;
  if result.id is null then return null; end if;
  insert into public.profile_audit(actor,profile_id,operation,status,version,adult,consent)
  values(operator_hash,result.id,action,result.status,result.version,result.adult,result.consent);
  return jsonb_strip_nulls(to_jsonb(result));
end;
$$;

alter table public.profiles enable row level security;
alter table public.profile_audit enable row level security;
alter table public.catalog_stats enable row level security;
revoke all on public.profiles, public.profile_audit, public.catalog_stats from public, anon, authenticated;
grant select,insert,update,delete on public.profiles to service_role;
grant insert on public.profile_audit to service_role;
grant select,update on public.catalog_stats to service_role;
revoke execute on function public.write_profile(jsonb,text,boolean),
  public.valid_photos(text[]), public.catalog_count(text) from public, anon, authenticated;
grant execute on function public.write_profile(jsonb,text,boolean),
  public.valid_photos(text[]), public.catalog_count(text) to service_role;

commit;

-- Rollback only after approved backup and export/removal of private objects.
-- In one transaction drop write_profile, catalog_count, profiles, valid_photos,
-- profile_audit, catalog_stats and policy protect_profile_photos on storage.objects.
-- Remove the empty profile-photos bucket through the Storage API.
