// Supermercados online preparados. "assistant": tiene asistente que llena el carrito (adaptador
// en js/adapters.js). Los demás se pueden guardar igual, pero la compra se hace a mano.
export const MARKETS = [
  { key: "dia", name: "Dia", url: "https://www.dia.es", hosts: ["dia.es"], assistant: true },
  { key: "mercadona", name: "Mercadona", url: "https://tienda.mercadona.es", hosts: ["mercadona.es"], assistant: true },
  { key: "carrefour", name: "Carrefour", url: "https://www.carrefour.es/supermercado", hosts: ["carrefour.es"], assistant: true },
  { key: "alcampo", name: "Alcampo", url: "https://www.compraonline.alcampo.es", hosts: ["alcampo.es"] },
  { key: "eroski", name: "Eroski", url: "https://supermercado.eroski.es", hosts: ["eroski.es"] },
  { key: "consum", name: "Consum", url: "https://tienda.consum.es", hosts: ["consum.es"] },
  { key: "elcorteingles", name: "El Corte Inglés", url: "https://www.elcorteingles.es/supermercado/", hosts: ["elcorteingles.es"] },
  { key: "ahorramas", name: "Ahorramas", url: "https://www.ahorramas.com", hosts: ["ahorramas.com"] },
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
