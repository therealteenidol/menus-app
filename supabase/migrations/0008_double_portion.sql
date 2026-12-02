-- =====================================================================
-- Ración doble por miembro: quien come más de lo normal cuenta como
-- 2 raciones al calcular las cantidades de la lista de la compra.
-- Cualquier miembro de la familia puede marcarlo para cualquier otro
-- (también para los miembros sin cuenta).
--
-- Se puede ejecutar varias veces sin romper nada.
-- =====================================================================

alter table public.profiles add column if not exists double_portion boolean not null default false;

create or replace function public.set_double_portion(p_id uuid, p_double boolean)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid := public.my_family_id();
begin
  if fid is null then raise exception 'No perteneces a ninguna familia'; end if;
  update public.profiles set double_portion = coalesce(p_double, false)
   where id = p_id and family_id = fid;
  if not found then raise exception 'Ese miembro no es de tu familia'; end if;
end $$;

revoke all on function public.set_double_portion(uuid, boolean) from public, anon;
grant execute on function public.set_double_portion(uuid, boolean) to authenticated;
