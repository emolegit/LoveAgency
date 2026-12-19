begin;

create table public.photo_cleanup (
  object_key text primary key check (public.valid_photos(array[object_key])),
  queued_at timestamptz not null default now()
);
create index photo_cleanup_order on public.photo_cleanup(queued_at, object_key);
alter table public.photo_cleanup enable row level security;
revoke all on public.photo_cleanup from public, anon, authenticated;
grant select,insert,delete on public.photo_cleanup to service_role;

-- The API generates a fresh UUID per upload and never reuses detached keys.
create function public.queue_removed_photos() returns trigger
language plpgsql set search_path = '' as $$
declare
  retained text[] := '{}';
begin
  if tg_op = 'UPDATE' then retained := new.photos; end if;
  insert into public.photo_cleanup(object_key)
    select k from unnest(old.photos) k where not (k = any(retained))
    on conflict do nothing;
  return null;
end;
$$;
revoke execute on function public.queue_removed_photos() from public, anon, authenticated;
grant execute on function public.queue_removed_photos() to service_role;
create trigger queue_removed_photos after delete or update of photos on public.profiles
for each row execute function public.queue_removed_photos();

commit;

-- Rollback after stopping writes and draining the queue with cleanup():
-- drop trigger queue_removed_photos on public.profiles, then the matching
-- public.queue_removed_photos() function and public.photo_cleanup table.
