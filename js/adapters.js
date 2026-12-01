// Adaptadores: cómo buscar y añadir al carrito en cada supermercado. Se ejecutan DENTRO de la web
// del supermercado (con la sesión del usuario), así que cada uno debe ser autosuficiente: en la app
// Android se pegan como texto. Todos devuelven los productos con la misma forma:
//   { sku_id, display_name, brand, own_brand, units_in_stock, units_in_cart, prices: {price, price_per_unit}, image }

function diaAdapter() {
  const api = async (path, opts) => {
    const r = await fetch(path, { credentials: "include", ...opts });
    if (!r.ok && r.status !== 204) throw new Error(`Dia respondió ${r.status} en ${path.split("?")[0]}`);
    return r.status === 204 ? null : r.json();
  };
  const raw = (q) => api(`/api/v1/search-back/search/reduced?q=${encodeURIComponent(q)}&page=1`);
  return {
    name: "Dia",
    hosts: ["dia.es"],
    cartPath: "/cart",
    async loggedIn() {
      return (await raw("leche")).login_status !== "ANONYMOUS";
    },
    async search(q) {
      const j = await raw(q);
      return (j.search_items || []).map((i) => ({
        ...i,
        own_brand: !!i.dia_brand,
        image: i.image ? new URL(i.image, location.origin).href : null,
      }));
    },
    add(sku, quantity) {
      return api("/api/v1/cart/current/item", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sku_id: sku, quantity }),
      });
    },
    async total() {
      const c = await api("/api/v1/cart/current/reduced").catch(() => null);
      return c?.total_amount ?? null;
    },
  };
}

export const ADAPTERS = { dia: diaAdapter };
