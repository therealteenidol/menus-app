-- =====================================================================
-- Clave de IA de prueba: si la familia no ha puesto su API key de Claude,
-- la Edge Function "ai" usa la clave por defecto (secreto
-- ANTHROPIC_API_KEY_DEFAULT) con un límite de usos al mes por familia y
-- otro total para todas las familias.
--
-- public.ai_trial_usage: cuántas llamadas a la IA ha hecho cada familia
-- con la clave de prueba cada mes. Solo la Edge Function (service_role)
-- la lee y la escribe.
--
-- Se puede ejecutar varias veces sin romper nada.
-- =====================================================================

create table if not exists public.ai_trial_usage (
  family_id  uuid not null references public.families on delete cascade,
  month      date not null,               -- día 1 del mes (UTC)
  calls      integer not null default 0 check (calls >= 0),
  updated_at timestamptz not null default now(),
  primary key (family_id, month)
);

alter table public.ai_trial_usage enable row level security;
revoke all on public.ai_trial_usage from anon, authenticated;
grant all on public.ai_trial_usage to service_role;

-- Reserva una llamada de prueba. Devuelve las llamadas usadas este mes
-- (contando esta), o -1 si la familia ya llegó a su límite, o -2 si se
-- llegó al límite total de todas las familias.
create or replace function public.reserve_ai_trial_call(fid uuid, family_limit integer, global_limit integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  m date := date_trunc('month', now() at time zone 'utc')::date;
  used integer;
begin
  -- Un candado por mes para que el límite total no se pase con llamadas a la vez
  perform pg_advisory_xact_lock(hashtext('ai_trial_' || m::text));
  if global_limit > 0 and
     (select coalesce(sum(calls), 0) from ai_trial_usage where month = m) >= global_limit then
    return -2;
  end if;
  insert into ai_trial_usage as u (family_id, month, calls)
    values (fid, m, 1)
    on conflict (family_id, month) do update
      set calls = u.calls + 1, updated_at = now()
      where u.calls < family_limit
    returning calls into used;
  return coalesce(used, -1);
end;
$$;

-- Devuelve una llamada reservada si Claude falló (para no gastar usos)
create or replace function public.refund_ai_trial_call(fid uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update ai_trial_usage set calls = greatest(calls - 1, 0), updated_at = now()
  where family_id = fid and month = date_trunc('month', now() at time zone 'utc')::date;
$$;

revoke all on function public.reserve_ai_trial_call(uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.refund_ai_trial_call(uuid) from public, anon, authenticated;
grant execute on function public.reserve_ai_trial_call(uuid, integer, integer) to service_role;
grant execute on function public.refund_ai_trial_call(uuid) to service_role;
