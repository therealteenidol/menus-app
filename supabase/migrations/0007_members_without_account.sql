-- =====================================================================
-- Miembros sin cuenta (p. ej. hijos pequeños).
--
-- - Cualquier miembro de la familia puede añadir un miembro sin cuenta:
--   tiene nombre, notas, gustos y platos propios como los demás.
-- - Para darle después su propia cuenta se genera un CÓDIGO DE MIEMBRO
--   (caduca a los 7 días). Quien se registre y lo use en "Unirme a una
--   familia" (o en Familia > Mi cuenta si ya estaba dentro) se queda con
--   ese miembro: sus gustos y sus platos del menú pasan a su cuenta.
--
-- Cambio de modelo: profiles.id ya no tiene que ser un usuario de
-- auth.users. Los miembros con cuenta siguen teniendo id = auth.uid();
-- los que no tienen cuenta tienen un id aleatorio y has_account = false.
--
-- Se puede ejecutar varias veces sin romper nada.
-- =====================================================================

-- ---------- Columnas nuevas ----------

alter table public.profiles add column if not exists has_account boolean not null default true;
alter table public.profiles add column if not exists link_code text;
alter table public.profiles add column if not exists link_code_expires timestamptz;
alter table public.profiles add column if not exists created_by uuid;
alter table public.profiles alter column id set default gen_random_uuid();
create unique index if not exists profiles_link_code_uniq on public.profiles (link_code) where link_code is not null;

-- Quitar la referencia obligatoria profiles.id -> auth.users
do $$
declare c record;
begin
  for c in
    select con.conname from pg_constraint con
     where con.conrelid = 'public.profiles'::regclass and con.contype = 'f'
       and con.confrelid = 'auth.users'::regclass
  loop
    execute format('alter table public.profiles drop constraint %I', c.conname);
  end loop;
end $$;

-- …pero si se borra un usuario de auth, se sigue borrando su perfil
create or replace function public.handle_deleted_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.profiles where id = old.id and has_account;
  return old;
end $$;
drop trigger if exists on_auth_user_deleted on auth.users;
create trigger on_auth_user_deleted after delete on auth.users
  for each row execute function public.handle_deleted_user();

-- ---------- Utilidades ----------

create or replace function public.random_member_code()
returns text language plpgsql as $$
declare
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  code text;
begin
  loop
    code := '';
    for i in 1..8 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.profiles where link_code = code)
          and not exists (select 1 from public.families where invite_code = code);
  end loop;
  return code;
end $$;

-- Miembro sin cuenta de MI familia (o error)
create or replace function public.assert_managed_member(p_id uuid)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare fid uuid := public.my_family_id();
begin
  if fid is null then raise exception 'No perteneces a ninguna familia'; end if;
  if not exists (select 1 from public.profiles where id = p_id and family_id = fid and not has_account) then
    raise exception 'Ese miembro no existe o ya tiene cuenta';
  end if;
  return fid;
end $$;

-- ---------- Funciones que llama la app ----------

create or replace function public.add_member(p_name text, p_notes text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid := public.my_family_id(); mid uuid;
begin
  if fid is null then raise exception 'No perteneces a ninguna familia'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Escribe el nombre'; end if;
  if (select count(*) from public.profiles where family_id = fid) >= 30 then
    raise exception 'La familia ya tiene demasiados miembros';
  end if;
  insert into public.profiles (id, name, notes, family_id, role, has_account, created_by)
  values (gen_random_uuid(), left(trim(p_name), 80), left(coalesce(p_notes, ''), 500), fid, 'member', false, auth.uid())
  returning id into mid;
  return mid;
end $$;

create or replace function public.update_member(p_id uuid, p_name text, p_notes text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_managed_member(p_id);
  update public.profiles
     set name = coalesce(nullif(left(trim(p_name), 80), ''), name),
         notes = left(coalesce(p_notes, notes), 500)
   where id = p_id;
end $$;

-- Genera (o renueva) el código para que ese miembro pase a su propia cuenta
create or replace function public.member_link_code(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare code text := public.random_member_code();
begin
  perform public.assert_managed_member(p_id);
  update public.profiles set link_code = code, link_code_expires = now() + interval '7 days' where id = p_id;
  return code;
end $$;

-- Quedarse con un miembro sin cuenta usando su código.
-- Vale si aún no tienes familia o si ya estás en la misma familia.
create or replace function public.claim_member(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  m public.profiles%rowtype;
  myfid uuid := public.my_family_id();
begin
  if me is null then raise exception 'Tienes que iniciar sesión'; end if;
  select * into m from public.profiles
   where link_code = code and not has_account and link_code_expires > now()
   for update;
  if m.id is null then raise exception 'Ese código de miembro no existe o ha caducado'; end if;
  if myfid is not null and myfid <> m.family_id then
    raise exception 'Ese miembro es de otra familia. Sal de la tuya primero.';
  end if;

  -- Gustos: pasan a tu cuenta (si ya tenías el mismo, se queda el tuyo)
  update public.preferences p set user_id = me
   where p.user_id = m.id
     and not exists (select 1 from public.preferences q where q.user_id = me and q.item = p.item);

  -- Platos propios del menú: donde ponía ese miembro, ahora pones tú
  update public.menu_items
     set members = array(select distinct x from unnest(array_replace(members, m.id, me)) x)
   where family_id = m.family_id and m.id = any(members);

  update public.profiles
     set family_id = m.family_id,
         role = case when myfid is null then 'member' else role end,
         notes = case when coalesce(notes, '') = '' then m.notes else notes end
   where id = me;

  delete from public.profiles where id = m.id;   -- borra también los gustos repetidos que quedaran
  return m.family_id;
end $$;

-- Unirse con un código de familia… o con un código de miembro
create or replace function public.join_family(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  fid uuid;
  code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if auth.uid() is null then raise exception 'Tienes que iniciar sesión'; end if;
  if public.my_family_id() is not null then raise exception 'Ya perteneces a una familia. Sal de ella primero.'; end if;
  if exists (select 1 from public.profiles where link_code = code and not has_account) then
    return public.claim_member(code);
  end if;
  select id into fid from public.families where invite_code = code;
  if fid is null then raise exception 'Ese código de invitación no existe'; end if;
  update public.profiles set family_id = fid, role = 'member' where id = auth.uid();
  return fid;
end $$;

create or replace function public.family_name_for_code(p_code text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select name from public.families where invite_code = upper(trim(p_code))),
    (select f.name from public.profiles p join public.families f on f.id = p.family_id
      where p.link_code = upper(trim(p_code)) and not p.has_account and p.link_code_expires > now()))
$$;

-- Salir: solo cuentan los miembros con cuenta. Si se va el último, se borra todo.
create or replace function public.leave_family()
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid := public.my_family_id();
begin
  if fid is null then return; end if;
  update public.profiles set family_id = null, role = 'member' where id = auth.uid();
  if not exists (select 1 from public.profiles where family_id = fid and has_account) then
    delete from public.profiles where family_id = fid and not has_account;
    delete from public.families where id = fid;
  elsif not exists (select 1 from public.profiles where family_id = fid and role = 'admin') then
    update public.profiles set role = 'admin'
     where id = (select id from public.profiles where family_id = fid and has_account order by created_at limit 1);
  end if;
end $$;

-- Quitar: a un miembro con cuenta lo saca de la familia (solo admin);
-- a uno sin cuenta lo borra (admin o quien lo creó).
create or replace function public.remove_member(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid := public.my_family_id(); target public.profiles%rowtype;
begin
  select * into target from public.profiles where id = p_user and family_id = fid;
  if target.id is null then return; end if;
  if not target.has_account then
    if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
       and target.created_by is distinct from auth.uid() then
      raise exception 'Solo el administrador o quien lo añadió puede quitar a este miembro';
    end if;
    delete from public.profiles where id = p_user;
    return;
  end if;
  perform public.assert_admin();
  if p_user = auth.uid() then raise exception 'Para salir tú, usa "Salir de la familia"'; end if;
  update public.profiles set family_id = null, role = 'member' where id = p_user and family_id = fid;
end $$;

create or replace function public.make_admin(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare fid uuid := public.assert_admin();
begin
  update public.profiles set role = 'admin' where id = p_user and family_id = fid and has_account;
end $$;

-- ---------- Permisos ----------

revoke execute on function public.random_member_code(), public.assert_managed_member(uuid),
  public.handle_deleted_user() from anon, public, authenticated;
revoke execute on function public.add_member(text, text), public.update_member(uuid, text, text),
  public.member_link_code(uuid), public.claim_member(text), public.join_family(text),
  public.family_name_for_code(text), public.leave_family(), public.remove_member(uuid),
  public.make_admin(uuid) from anon, public;
grant execute on function public.add_member(text, text), public.update_member(uuid, text, text),
  public.member_link_code(uuid), public.claim_member(text), public.join_family(text),
  public.family_name_for_code(text), public.leave_family(), public.remove_member(uuid),
  public.make_admin(uuid) to authenticated;
