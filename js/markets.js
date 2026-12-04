// Supermercados que funcionan con el asistente que llena el carrito (adaptador en js/adapters.js).
// Solo se pueden elegir estos; para añadir otro, primero hay que hacerle su adaptador.
export const MARKETS = [
  { key: "dia", name: "Dia", url: "https://www.dia.es", hosts: ["dia.es"], assistant: true },
  { key: "mercadona", name: "Mercadona", url: "https://tienda.mercadona.es", hosts: ["mercadona.es"], assistant: true },
  { key: "carrefour", name: "Carrefour", url: "https://www.carrefour.es/supermercado", hosts: ["carrefour.es"], assistant: true },
];

export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
}

// El supermercado preparado que corresponde a una web (o null si es uno propio)
export function marketFor(url) {
  const h = typeof url === "string" && url.includes("/") ? hostOf(url) : String(url || "").toLowerCase();
  return MARKETS.find((m) => m.hosts.some((d) => h === d || h.endsWith("." + d))) || null;
}

export function assistantHosts() {
  return MARKETS.filter((m) => m.assistant).flatMap((m) => m.hosts);
}
