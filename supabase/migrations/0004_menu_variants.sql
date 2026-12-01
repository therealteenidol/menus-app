-- =====================================================================
-- Platos distintos por miembro.
--
-- Cada comida del menú (día + desayuno/comida/cena) tiene:
--   - como mucho UN plato común (members vacío): lo come todo el que no
--     tenga un plato propio en esa comida;
--   - y los platos distintos que hagan falta (members = quiénes lo comen).
--
-- Se puede ejecutar varias veces sin romper nada.
-- =====================================================================

alter table public.menu_items
  add column if not exists members uuid[] not null default '{}';

-- Antes solo cabía un plato por comida; ahora caben varios
alter table public.menu_items
  drop constraint if exists menu_items_family_id_week_start_day_meal_key;

-- …pero solo un plato común por comida
create unique index if not exists menu_items_common_uniq
  on public.menu_items (family_id, week_start, day, meal)
  where cardinality(members) = 0;

create index if not exists menu_items_week_idx
  on public.menu_items (family_id, week_start);
