-- Project Kat Coin Donations Tracking

create table if not exists public.project_kat_coin_donations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  from_user_id uuid not null references auth.users (id) on delete cascade,
  to_user_id uuid not null references auth.users (id) on delete cascade,
  amount integer not null check (amount > 0),
  created_at timestamptz not null default now()
);

create index if not exists project_kat_coin_donations_project_idx
  on public.project_kat_coin_donations (project_id, created_at desc);
create index if not exists project_kat_coin_donations_from_user_idx
  on public.project_kat_coin_donations (from_user_id, created_at desc);
create index if not exists project_kat_coin_donations_to_user_idx
  on public.project_kat_coin_donations (to_user_id, created_at desc);

alter table public.project_kat_coin_donations enable row level security;

revoke all on table public.project_kat_coin_donations from public, anon, authenticated;
grant all on table public.project_kat_coin_donations to service_role;

create or replace function public.get_project_donations(p_project_id uuid, p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_donations jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id,
    'amount', d.amount,
    'fromUserId', d.from_user_id,
    'fromUserName', p.display_name,
    'fromUserAvatar', p.avatar_url,
    'createdAt', d.created_at
  ) order by d.created_at desc), '[]'::jsonb)
  into v_donations
  from public.project_kat_coin_donations d
  join public.profiles p on p.user_id = d.from_user_id
  where d.project_id = p_project_id
  limit p_limit;

  return v_donations;
end;
$$;

revoke all on function public.get_project_donations(uuid, integer) from public, anon, authenticated;
grant execute on function public.get_project_donations(uuid, integer) to service_role;