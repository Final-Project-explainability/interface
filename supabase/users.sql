create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  full_name text not null,
  title text not null default 'None',
  license_id text unique,
  specialty text,
  phone_number text,
  status text not null default 'active' check (status in ('active', 'inactive')),
  gender text not null check (gender in ('male', 'female')),
  email text unique,
  profile_picture_url text,
  is_admin boolean not null default false,
  password_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.users enable row level security;

create index if not exists users_username_idx on public.users (username);
create index if not exists users_license_id_idx on public.users (license_id);

