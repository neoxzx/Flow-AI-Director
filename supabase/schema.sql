-- Flow AI Director Studio - Supabase schema
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  email text not null unique,
  display_name text,
  role text not null default 'user' check (role in ('user','admin')),
  approved boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_secrets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  encrypted_api_key text not null,
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.user_secrets enable row level security;

-- Server routes use the Supabase service-role key. No direct browser policies are required.
revoke all on public.profiles from anon, authenticated;
revoke all on public.user_secrets from anon, authenticated;



create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  base_username text;
  final_username text;
  suffix text;
begin
  base_username := lower(coalesce(new.raw_user_meta_data->>'username', split_part(coalesce(new.email,'user'),'@',1)));
  base_username := regexp_replace(base_username, '[^a-z0-9_]+', '', 'g');
  if length(base_username) < 3 then base_username := 'user'; end if;
  final_username := left(base_username, 40);
  if exists(select 1 from public.profiles where username = final_username) then
    suffix := substr(replace(gen_random_uuid()::text,'-',''),1,6);
    final_username := left(base_username, 32) || '_' || suffix;
  end if;

  insert into public.profiles(id, username, email, display_name, role, approved)
  values(
    new.id,
    final_username,
    coalesce(new.email, final_username || '@unknown.local'),
    coalesce(new.raw_user_meta_data->>'display_name', final_username),
    'user',
    false
  )
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Optional helper for deployments that want to manually promote the first admin.
-- update public.profiles set role='admin', approved=true where email='YOUR_ADMIN_EMAIL';
