// node --test tests/*.test.mjs  (datos reales de dia.es, 2026-12-01)
import { test } from "node:test";
import assert from "node:assert/strict";
import { choose, productSize, unitsNeeded, matchScore } from "../js/dia.js";

const P = (display_name, sku_id, dia_brand = false, units_in_stock = 100) => ({ display_name, sku_id, dia_brand, units_in_stock });

const leche = [
  P("Leche entera Dia Láctea pack 6 x 1 L", "608P6", true),
  P("Leche entera Dia Láctea 1 L", "608", true),
  P("Leche entera Asturiana pack 6 x 1 L", "16065P6"),
  P("Leche entera Asturiana 1 L", "16065"),
  P("Leche entera sin lactosa Dia Láctea 1 L", "225278", true),
];
const tomate = [
  P("Tomate pera bandeja 500 g", "191011"),
  P("Tomate frito Dia Vegecampo 3 x 390 g", "128657", true),
  P("Tomate canario malla 750 g", "272686"),
  P("Tomate triturado Dia Vegecampo 400 g", "326", true),
  P("Tomate ensalada granel 1 Kg aprox.", "110"),
];
const arroz = [
  P("Arroz extra Dia Arrozona 1 Kg", "151", true),
  P("Arroz redondo SOS 1 Kg", "21415"),
  P("Vasos de arroz Dia Al Punto 2 x 125 g", "250021", true),
  P("Arroz con leche Dia Caprichoso 4 x 125 g", "85630", true),
];
const huevos = [
  P("Huevos medianos M Dia 24 unidades", "274009", true),
  P("Huevos grandes L de gallinas criadas en suelo Dia 12 unidades", "306230", true),
  P("Huevos camperos Pazo de Vilane 12 unidades", "241893"),
];
const parmesano = [P("Queso parmesano D.O.P. Dia Selección Mundial 150 g", "263575", true)];

test("tamaños", () => {
  assert.deepEqual(productSize("Leche entera Dia Láctea pack 6 x 1 L"), [6000, "ml"]);
  assert.deepEqual(productSize("Arroz extra Dia Arrozona 1 Kg"), [1000, "g"]);
  assert.deepEqual(productSize("Huevos medianos M Dia 24 unidades"), [24, "ud"]);
  assert.deepEqual(productSize("Leche entera Asturiana pack 6 x 2.2 L"), [13200, "ml"]);
});

test("unidades", () => {
  assert.equal(unitsNeeded("2 l", "Leche entera Dia Láctea 1 L"), 2);
  assert.equal(unitsNeeded("750 g", "Arroz extra Dia Arrozona 1 Kg"), 1);
  assert.equal(unitsNeeded("1,5 kg", "Tomate pera bandeja 500 g"), 3);
  assert.equal(unitsNeeded("", "Lo que sea 1 L"), 1);
  assert.equal(unitsNeeded("30 l", "Leche 1 L"), 10); // tope
});

test("marca blanca: leche entera 2 l -> 2 bricks Dia, no el pack de 6", () => {
  const r = choose({ name: "Leche entera", quantity: "2 l" }, leche, "marca_blanca");
  assert.equal(r.product.sku_id, "608");
  assert.equal(r.units, 2);
});

test("marca blanca sin quantity coge lo primero de Dia que encaja", () => {
  const r = choose({ name: "leche entera", quantity: "" }, leche, "marca_blanca");
  assert.ok(r.product.dia_brand);
  assert.doesNotMatch(r.product.display_name, /lactosa/);
});

test("tomate fresco no es tomate frito", () => {
  const r = choose({ name: "Tomates", quantity: "1 kg" }, tomate, "marca_blanca");
  assert.doesNotMatch(r.product.display_name, /frito|triturado/i);
  assert.equal(r.reason, "No hay marca blanca, otra marca");
});

test("leche no es arroz con leche", () => {
  assert.ok(matchScore("leche", "Arroz con leche Dia Caprichoso 4 x 125 g") < 0.99);
  const r = choose({ name: "Arroz", quantity: "500 g" }, arroz, "marca_blanca");
  assert.equal(r.product.sku_id, "151");
});

test("similar: no exige marca Dia", () => {
  const r = choose({ name: "Arroz redondo", quantity: "1 kg" }, arroz, "similar");
  assert.equal(r.product.sku_id, "21415");
});

test("huevos por unidades: 12 -> caja de 12", () => {
  const r = choose({ name: "Huevos", quantity: "12" }, huevos, "marca_blanca");
  assert.equal(r.product.sku_id, "306230");
  assert.equal(r.units, 1);
});

test("saltar: si no hay uno igual, se salta", () => {
  const r = choose({ name: "queso manchego curado", quantity: "" }, parmesano, "saltar");
  assert.equal(r.action, "skip");
  assert.equal(choose({ name: "nada", quantity: "" }, [], "similar").action, "skip");
});

test("sin stock no cuenta", () => {
  const r = choose({ name: "Leche entera", quantity: "1 l" }, [P("Leche entera Dia Láctea 1 L", "608", true, 0), P("Leche entera Asturiana 1 L", "16065")]);
  assert.equal(r.product.sku_id, "16065");
});

// ---------- Con búsquedas reales de Dia ----------
import fs from "node:fs";
const FX = JSON.parse(fs.readFileSync(new URL("./fixtures/dia-search.json", import.meta.url)));
const items = (q) => FX[q].map(([display_name, brand, dia, sku_id, units_in_stock]) => ({ display_name, brand, dia_brand: !!dia, sku_id, units_in_stock }));
const pick = (name, quantity, rule = "marca_blanca") => choose({ name, quantity }, items(name), rule);

test("real: tomates frescos, no fritos ni triturados", () => {
  const r = pick("Tomates", "1 kg");
  assert.doesNotMatch(r.product.display_name, /frito|triturado|rallado/i);
});
test("real: cebolla de malla, no troceada ni en polvo; 3 cebollas = 1 malla", () => {
  const r = pick("Cebolla", "3");
  assert.match(r.product.display_name, /^Cebolla malla/);
  assert.equal(r.units, 1);
});
test("real: arroz marca Dia de verdad, no arroz de marisco ni con leche", () => {
  const r = pick("Arroz", "500 g");
  assert.equal(r.product.sku_id, "151");
});
test("real: patatas frescas, no congeladas ni fritas", () => {
  const r = pick("Patatas", "2 kg");
  assert.doesNotMatch(r.product.display_name, /corte|fritas|prefritas|cocidas/i);
});
test("real: plátanos, no yogur de plátano", () => {
  assert.match(pick("Plátanos", "1 kg").product.display_name, /^Plátano/);
});
test("real: pan de molde marca Dia", () => {
  const r = pick("Pan de molde", "");
  assert.ok(r.product.dia_brand);
  assert.match(r.product.display_name, /^Pan de molde/);
});
test("real: pechuga de pollo 600 g", () => {
  const r = pick("Pechuga de pollo", "600 g");
  assert.match(r.product.display_name, /^Pechugas? (de pollo|enteras)/);
  assert.doesNotMatch(r.product.display_name, /Alacena/); // eso es fiambre
});
test("real: atún en aceite marca Dia", () => {
  assert.ok(pick("Atún en aceite", "").product.dia_brand);
});

import { alternatives, fallbackQueries } from "../js/dia.js";

test("alternativas: comparten palabra principal, en stock, sin basura", () => {
  const alts = alternatives({ name: "Tomates cherry ramo" }, items("Tomates"), 3);
  assert.equal(alts.length, 3);
  for (const a of alts) assert.match(a.display_name, /^Tomate/);
  assert.ok(!alts.some((a) => a.sku_id === "45500")); // sin stock
  assert.equal(alternatives({ name: "Tofu" }, items("Tomates")).length, 0);
});

test("búsquedas de respaldo", () => {
  assert.deepEqual(fallbackQueries("Queso manchego curado"), ["Queso manchego", "Queso"]);
  assert.deepEqual(fallbackQueries("Tofu"), []);
  assert.deepEqual(fallbackQueries("Pan de molde"), ["Pan de", "Pan"]);
});

// Mercadona: resultados reales ya normalizados por el adaptador (own_brand = Hacendado…)
const MX = JSON.parse(fs.readFileSync(new URL("./fixtures/mercadona-search.json", import.meta.url)));
const mpick = (q, qty, rule = "marca_blanca") =>
  choose({ name: q, quantity: qty }, MX[q].map(([display_name, brand, own, sku_id, stock]) =>
    ({ display_name, brand, own_brand: !!own, sku_id, units_in_stock: stock })), rule);

test("mercadona: tomates frescos, no triturado ni frito Hacendado", () => {
  assert.doesNotMatch(mpick("Tomates", "1 kg").product.display_name, /triturado|frito|rallado/i);
});
test("mercadona: cebollas frescas, no troceada ni caramelizada", () => {
  assert.match(mpick("Cebolla", "3").product.display_name, /^Cebollas \d/);
});
test("mercadona: arroz y leche Hacendado", () => {
  assert.equal(mpick("Arroz", "500 g").product.sku_id, "5044");
  assert.match(mpick("Leche entera", "2 l").product.display_name, /^Leche entera Hacendado/);
});
test("mercadona: patatas en malla, no 9 patatas sueltas ni fritas", () => {
  const r = mpick("Patatas", "2 kg");
  assert.doesNotMatch(r.product.display_name, /fritas|prefritas|cocidas|^Patata 0/i);
  assert.ok(r.units <= 4);
});
test("mercadona: pechuga de pollo, no de pavo ni empanada", () => {
  assert.doesNotMatch(mpick("Pechuga de pollo", "600 g").product.display_name, /pavo|empanad|marinad/i);
});
test("mercadona: queso manchego curado", () => {
  assert.equal(mpick("Queso manchego curado", "250 g", "saltar").product.sku_id, "50589");
});

// Carrefour: resultados reales; marca blanca = Carrefour, El Mercado, Círculo de Calidad…
const CX = JSON.parse(fs.readFileSync(new URL("./fixtures/carrefour-search.json", import.meta.url)));
const cpick = (q, qty, rule = "marca_blanca") =>
  choose({ name: q, quantity: qty }, CX[q].map(([display_name, brand, sku_id, stock]) =>
    ({ display_name, brand: brand || "", own_brand: /carrefour|el mercado|circulo de calidad|de nuestra tierra/i.test(brand || ""), sku_id, units_in_stock: stock })), rule);

test("carrefour: tomate, cebolla, leche y patatas frescos de marca Carrefour", () => {
  assert.equal(cpick("Tomates", "1 kg").product.sku_id, "6464030000");
  assert.equal(cpick("Cebolla", "3").product.sku_id, "2354570000");
  assert.equal(cpick("Leche entera", "2 l").product.sku_id, "2313950000");
  assert.doesNotMatch(cpick("Patatas", "2 kg").product.display_name, /microondas|baby|Cebolla/);
});
test("carrefour: arroz de paquete, no vasitos de microondas ni cocido", () => {
  for (const rule of ["marca_blanca", "similar", "saltar"]) {
    assert.doesNotMatch(cpick("Arroz", "500 g", rule).product.display_name, /microondas|cocido/, rule);
  }
});
test("carrefour: sin marca blanca de pan de molde, coge Bimbo", () => {
  const r = cpick("Pan de molde", "");
  assert.match(r.product.display_name, /Bimbo/);
  assert.match(r.reason, /No hay marca blanca/);
});
test("tamaño de packs: «pack de 2 unidades de 125 g» y «6 briks de 200 ml»", () => {
  assert.deepEqual(productSize("Arroz pack de 2 unidades de 125 g."), [250, "g"]);
  assert.deepEqual(productSize("Leche pack de 6 briks de 200 ml."), [1200, "ml"]);
});
