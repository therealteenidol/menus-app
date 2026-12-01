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

// Mercadona (tienda.mercadona.es). Busca con su buscador propio (tornillos.mercadona.es) y guarda
// el carrito con su API (/api/customers/<id>/cart/), con el token que deja su web en localStorage.
function mercadonaAdapter() {
  const user = () => {
    try { return JSON.parse(localStorage.getItem("MO-user") || "null"); } catch { return null; }
  };
  const warehouse = () => {
    const c = document.cookie.split("; ").find((x) => x.startsWith("__mo_da="));
    try { return JSON.parse(decodeURIComponent(c.slice(7))).warehouse || "vlc1"; } catch { return "vlc1"; }
  };
  const api = async (path, opts = {}) => {
    const u = user();
    const r = await fetch(`/api${path}`, {
      ...opts,
      headers: { "content-type": "application/json", ...(u?.token ? { authorization: `Bearer ${u.token}` } : {}), ...opts.headers },
    });
    if (!r.ok) throw new Error(`Mercadona respondió ${r.status}`);
    return r.status === 204 ? null : r.json();
  };
  let cart = null;
  const loadCart = async () => (cart = await api(`/customers/${user().uuid}/cart/`));
  const inCart = (id) => cart?.lines?.find((l) => String(l.product?.id ?? l.product_id) === String(id))?.quantity || 0;
  const unitPrice = (p) => Number(p?.price_instructions?.unit_price) || null;
  return {
    name: "Mercadona",
    hosts: ["mercadona.es"],
    cartPath: "/",
    async loggedIn() {
      if (!user()?.token || !user()?.uuid) return false;
      try { await loadCart(); return true; } catch { return false; }
    },
    async search(q) {
      const r = await fetch("https://tornillos.mercadona.es/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: q, wh: warehouse(), lang: "es" }),
      });
      if (!r.ok) throw new Error(`Mercadona respondió ${r.status} al buscar`);
      const j = await r.json();
      return (j.hits || []).map((h) => {
        const pi = h.price_instructions || {};
        // El tamaño va en el nombre para calcular unidades: "Cebollas 1 kg", "Leche entera 6 ud"
        const size = pi.unit_size ? ` ${pi.unit_size} ${pi.size_format || ""}` : "";
        return {
          sku_id: String(h.id),
          display_name: `${h.display_name}${size}`.trim(),
          brand: h.brand || "",
          own_brand: /hacendado|deliplus|bosque verde|compy/i.test(h.brand || ""),
          units_in_stock: h.published === false || h.unavailable_from ? 0 : 1,
          units_in_cart: inCart(h.id),
          prices: { price: Number(pi.unit_price) || null, price_per_unit: Number(pi.reference_price) || Number(pi.unit_price) || null },
          image: h.thumbnail || null,
        };
      });
    },
    async add(sku, quantity) {
      await loadCart(); // siempre la última versión, por si se ha cambiado desde otro sitio
      const lines = (cart.lines || []).map((l) => ({
        quantity: l.quantity, product_id: l.product?.id ?? l.product_id, ...(l.version && { version: l.version }), sources: l.sources || [],
      }));
      const mine = lines.find((l) => String(l.product_id) === String(sku));
      if (mine) mine.quantity += quantity;
      else lines.unshift({ quantity, product_id: sku, sources: [] });
      cart = await api(`/customers/${user().uuid}/cart/`, {
        method: "PUT",
        body: JSON.stringify({ id: cart.id, ...(cart.version && { version: cart.version }), lines }),
      });
    },
    async total() {
      await loadCart();
      const sum = (cart.lines || []).reduce((t, l) => t + (unitPrice(l.product) || 0) * (l.quantity || 0), 0);
      return Math.round(sum * 100) / 100;
    },
  };
}


// Carrefour (carrefour.es/supermercado). Busca con el buscador de su web (/search-api) y llena el
// carrito de supermercado (s_cart) con /cloud-api/carts-api. El carrito funciona también sin
// entrar en la cuenta; al entrar, Carrefour lo pasa a la cuenta.
function carrefourAdapter() {
  const store = () => {
    const c = document.cookie.split("; ").find((x) => x.startsWith("salepoint="));
    return (c && decodeURIComponent(c.slice(10)).split("|")[0]) || "005290";
  };
  const CART = "/cloud-api/carts-api/v1/carts/current";
  const known = new Map(); // sku -> datos de la búsqueda (ean, product_id, precio) para añadir y sumar
  const items = async () => {
    const r = await fetch(CART, { credentials: "include" });
    if (!r.ok) throw new Error(`Carrefour respondió ${r.status}`);
    return (await r.json()).s_cart?.items || [];
  };
  let cart = [];
  return {
    name: "Carrefour",
    hosts: ["carrefour.es"],
    cartPath: "/MiCarrito", // pide entrar en la cuenta y luego enseña el carrito
    async loggedIn() {
      cart = await items();
      return true;
    },
    async search(q) {
      const p = new URLSearchParams({ query: q, lang: "es", session: "empathy", catalog: "food", store: store(), rows: "24", start: "0" });
      const r = await fetch(`/search-api/query/v1/search?${p}`);
      if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) throw new Error(`Carrefour respondió ${r.status} al buscar`);
      const docs = (await r.json()).content?.docs || [];
      return docs.map((d) => {
        const sku = String(d.catalog_ref_id);
        known.set(sku, { ean: d.ean13, product_id: d.product_id, price: Number(d.active_price) || null });
        return {
          sku_id: sku,
          display_name: d.display_name,
          brand: d.brand || "",
          own_brand: /carrefour|el mercado|simpl|circulo de calidad|círculo de calidad|de nuestra tierra/i.test(d.brand || ""),
          units_in_stock: d.stock ?? 1,
          units_in_cart: cart.find((i) => String(i.sku_id) === sku)?.units || 0,
          prices: { price: Number(d.active_price) || null, price_per_unit: null },
          image: d.image_path || null,
        };
      });
    },
    async add(sku, quantity) {
      const k = known.get(String(sku)) || {};
      const p = new URLSearchParams({ quantity: String(quantity), site: "food", added_from: "search" });
      if (k.ean) p.set("ean", k.ean);
      if (k.product_id) p.set("product_id", k.product_id);
      const r = await fetch(`${CART}/items/${encodeURIComponent(sku)}?${p}`, { method: "POST", credentials: "include" });
      if (!r.ok) throw new Error(`Carrefour respondió ${r.status} al añadir`);
    },
    async total() {
      cart = await items();
      let sum = 0;
      for (const i of cart) {
        const price = known.get(String(i.sku_id))?.price;
        if (price == null) return null; // algo que no hemos buscado: no sabemos su precio
        sum += price * (i.units || 0);
      }
      return Math.round(sum * 100) / 100;
    },
  };
}

export const ADAPTERS = { dia: diaAdapter, mercadona: mercadonaAdapter, carrefour: carrefourAdapter };
