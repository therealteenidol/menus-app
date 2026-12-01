-- =====================================================================
-- Regla de compra por producto de la lista, para el asistente de Dia:
--   marca_blanca: marca Dia si la hay; si no, otra marca parecida
--   similar:      lo que mejor encaje, de cualquier marca
--   saltar:       solo si hay uno que encaje de verdad; si no, no se compra
--
-- Se puede ejecutar varias veces sin romper nada.
-- =====================================================================

alter table public.shopping_items
  add column if not exists buy_rule text not null default 'marca_blanca';

alter table public.shopping_items
  drop constraint if exists shopping_items_buy_rule_check;
alter table public.shopping_items
  add constraint shopping_items_buy_rule_check check (buy_rule in ('marca_blanca', 'similar', 'saltar'));

-- Lo último que el asistente metió en el carrito para este producto
alter table public.shopping_items
  add column if not exists market_note text;
