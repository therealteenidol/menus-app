// Lógica del agente de compra para dia.es, sin dependencias del navegador.
// Elige qué producto del súper (Dia, de momento) comprar para cada línea de la lista y cuántas unidades,
// según la regla de la línea:
//   "marca_blanca": prefiere la marca del súper (own_brand); si no hay, el más parecido de otra marca.
//   "similar":      el más parecido de cualquier marca, el más barato por kilo/litro.
//   "saltar":       solo si hay uno que encaje de verdad; si no, se salta.

import { parseQty } from "./shopping.js";

export const RULES = ["marca_blanca", "similar", "saltar"];

const STOP = new Set(["de", "del", "la", "el", "los", "las", "y", "con", "en", "al", "a", "para", "sin"]);

export function normalize(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9ñ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stem(w) {
  // Singular y plural iguales: tomate/tomates -> tomat, limon/limones -> limon.
  if (w.length > 3 && w.endsWith("s")) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

export function tokens(s) {
  return normalize(s)
    .split(" ")
    .filter((w) => w.length > 1 && !STOP.has(w) && !/^\d/.test(w))
    .map(stem);
}

// Palabras que convierten un producto en otro distinto ("tomate" frente a "tomate frito").
const TRANSFORM = new Set([
  "frito", "frita", "triturado", "triturada", "salsa", "zumo", "cocido", "cocida", "empanado", "empanada",
  "asado", "asada", "braseado", "rallado", "rallada", "congelado", "congelada", "conserva", "mermelada",
  "crema", "sopa", "pure", "caldo", "vaso", "desnatado", "desnatada", "semidesnatado", "semidesnatada",
  "lactosa", "azucarado", "edulcorado", "escama", "loncha", "polvo", "seco", "seca", "deshidratado",
  "spray", "light", "zero", "chocolate", "nata", "relleno", "rellena", "aliño", "set",
  "troceado", "troceada", "picado", "picada", "laminado", "laminada", "caramelizado", "caramelizada",
  "prefrito", "prefrita", "rebozado", "rebozada", "marinado", "marinada", "ahumado", "ahumada",
  "adobado", "adobada", "tostado", "tostada", "molido", "molida", "corte", "snack", "yogur", "petit", "microondas", "vapor", "tortilla",
].map(stem));

// Palabras de envase o formato que no dicen qué es el producto
const PACKAGING = new Set([
  "bandeja", "malla", "pack", "granel", "aprox", "formato", "familiar", "unidad", "unidade", "bolsa",
  "botella", "brick", "lata", "tarro", "caja", "envase", "pieza", "kg", "ml", "cl", "gr",
].map(stem));

// Lo bien que encaja un producto con una línea de la lista (más alto, mejor; 1 = encaja del todo).
export function matchScore(itemName, productName, brand = "") {
  const want = tokens(itemName);
  if (!want.length) return 0;
  const wantSet0 = new Set(want);
  // Fuera la marca ("Dia Vegecampo") y el envase, salvo que sean justo lo que pedimos
  const drop = new Set([...tokens(brand), ...PACKAGING].filter((w) => !wantSet0.has(w)));
  const haveList = tokens(productName).filter((w) => !drop.has(w));
  const have = new Set(haveList);
  const hits = want.filter((w) => have.has(w)).length / want.length;
  // El producto tiene que "ser" lo que pedimos: "Arroz con leche" no es leche.
  const head = haveList[0] === want[0] ? 0 : -0.4;
  const wantSet = new Set(want);
  const extra = haveList.filter((w) => TRANSFORM.has(w) && !wantSet.has(w)).length;
  // "Arroz con leche": lo que va detrás de "con" y no pedimos lo cambia.
  const con = normalize(productName).match(/\bcon ([a-z]+)/g) || [];
  const conExtra = con.filter((c) => !wantSet.has(stem(c.slice(4)))).length;
  return hits + head - 0.3 * (extra + conExtra);
}

// Tamaño de un producto a partir de su nombre: "pack 6 x 1 L" -> [6000, "ml"].
export function productSize(displayName) {
  const n = String(displayName || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  // "6 x 1 l", "pack de 2 unidades de 125 g", "pack de 6 briks de 200 ml"
  const m = n.match(/(?:(\d+) ?x ?|(\d+) (?:unidades|uds?|briks|latas|botellas|bolsas|tarrinas|vasos) de )?(\d+(?:[.,]\d+)?) ?(kg|g|gr|l|ml|cl)\b/);
  if (!m) {
    const u = n.match(/(\d+) (?:ud|uds|unidades|piezas)\b/);
    return u ? [parseInt(u[1], 10), "ud"] : null;
  }
  const p = parseQty(`${m[3].replace(",", ".")} ${m[4]}`);
  if (!p) return null;
  const k = m[1] || m[2];
  return [p[0] * (k ? parseInt(k, 10) : 1), p[1]];
}

// Unidades a comprar para cubrir la cantidad de la lista ("750 g", "2 l", "3"). Si falta poco (900 g por 1 kg), vale.
export function unitsNeeded(quantity, displayName, max = 10) {
  const q = String(quantity || "").split("+")[0].trim();
  const need = q ? parseQty(q) : null;
  if (!need) return 1;
  const size = productSize(displayName);
  if (!size) return need[1] === "ud" ? Math.min(Math.max(1, Math.ceil(need[0])), max) : 1;
  if (size[1] !== need[1]) return 1; // "3 cebollas" y la malla es de 1 kg: una malla
  return Math.min(Math.max(1, Math.ceil(need[0] / size[0] - 0.15)), max);
}

const STRONG = 0.99; // todas las palabras de la lista, sin transformaciones
const WEAK = 0.5;

// Cuánto sobra si compramos este producto (para no coger un pack de 6 cuando hace falta 1).
function waste(line, p) {
  const q = String(line.quantity || "").split("+")[0].trim();
  const need = q ? parseQty(q) : null;
  const size = productSize(p.display_name);
  if (!need || !size || need[1] !== size[1]) return 0;
  const units = unitsNeeded(line.quantity, p.display_name);
  return Math.max(0, units * size[0] - need[0]) / need[0];
}

// items: search_items de /api/v1/search-back/search/reduced, en el orden de relevancia de Dia.
// Devuelve {action: "add"|"skip", product?, units?, reason}
export function choose(line, items, rule = "marca_blanca") {
  const scored = (items || [])
    .map((p, rank) => ({ p, rank, score: matchScore(line.name, p.display_name, p.brand), waste: 0, units: 1 }))
    .filter((x) => (x.p.units_in_stock ?? 1) > 0 && x.score >= WEAK);
  if (!scored.length) return { action: "skip", reason: "No hay uno que encaje" };
  for (const x of scored) {
    x.waste = waste(line, x.p);
    x.units = unitsNeeded(line.quantity, x.p.display_name);
  }

  // Mejor encaje primero; a igualdad, que no sobre mucho (más del doble); luego el orden de Dia.
  // Muchas unidades sueltas (9 patatas de 240 g) cuentan como sobrar bastante: mejor una malla.
  const bucket = (x) => (x.units > 4 ? 2 : x.waste <= 0.25 ? 0 : x.waste <= 1.5 ? 1 : 2);
  const best = (a, b) => b.score - a.score || bucket(a) - bucket(b) || a.rank - b.rank;
  const strong = scored.filter((x) => x.score >= STRONG).sort(best);
  const all = [...scored].sort(best);

  let pick;
  let reason;
  if (rule === "saltar") {
    pick = strong[0];
    if (!pick) return { action: "skip", reason: "No hay uno igual y la regla es saltar" };
    reason = "Encaja con la lista";
  } else if (rule === "marca_blanca") {
    const own = (x) => x.p.own_brand ?? x.p.dia_brand;
    pick = strong.find(own) || strong[0] || all.find(own) || all[0];
    reason = own(pick) ? "Marca blanca" : "No hay marca blanca, otra marca";
  } else {
    pick = strong[0] || all[0];
    reason = pick.score >= STRONG ? "Encaja con la lista" : "Sustituto parecido";
  }
  if (pick.score < STRONG) reason += " (sustituto)";
  return { action: "add", product: pick.p, units: unitsNeeded(line.quantity, pick.p.display_name), reason };
}

// Alternativas para algo que no se ha podido añadir: productos en stock que comparten
// alguna palabra con lo pedido (mejor si es la principal: "queso" para "queso manchego").
export function alternatives(line, items, n = 4, exclude = new Set()) {
  const want = tokens(line.name);
  if (!want.length) return [];
  return (items || [])
    .map((p, rank) => {
      const have = new Set(tokens(p.display_name));
      return { p, rank, head: have.has(want[0]) ? 1 : 0, hits: want.filter((w) => have.has(w)).length };
    })
    .filter((x) => (x.p.units_in_stock ?? 1) > 0 && x.hits > 0 && !exclude.has(x.p.sku_id))
    .sort((a, b) => b.head - a.head || b.hits - a.hits || a.rank - b.rank)
    .slice(0, n)
    .map((x) => x.p);
}

// Búsquedas cada vez más cortas para encontrar alternativas: "queso manchego curado",
// "queso manchego", "queso".
export function fallbackQueries(name) {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  const out = [];
  for (let k = words.length - 1; k >= 1; k--) {
    const q = words.slice(0, k).join(" ");
    if (tokens(q).length) out.push(q);
  }
  return [...new Set(out)];
}
