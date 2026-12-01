// node --test tests/  (datos reales de dia.es, 2026-12-01)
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
  assert.equal(r.reason, "No hay marca Dia, otra marca");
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
