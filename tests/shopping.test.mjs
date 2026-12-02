// node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregateIngredients, productKey } from "../js/shopping.js";

const I = (name, quantity) => ({ name, quantity, section: "Otros" });
const byName = (list) => Object.fromEntries(list.map((i) => [i.name, i.quantity]));

test("junta el mismo producto escrito distinto", () => {
  const out = byName(aggregateIngredients([
    I("Muslo de pollo", "500 g"), I("muslo de pollo troceado", "1 kg"),
    I("Pan de barra", "1 ud"), I("Barra de pan", "2"),
    I("Tomate", "3 ud"), I("Tomates", "2"),
    I("Limones", "2"), I("limón", "1"),
    I("Ajo", "2 dientes"), I("ajos", "1 diente"),
  ]));
  assert.deepEqual(out, {
    "Muslo de pollo": "1,5 kg", "Pan de barra": "3 ud", "Tomate": "5 ud", "limón": "3 ud", "Ajo": "3 dientes",
  });
});

test("no junta productos distintos", () => {
  const out = aggregateIngredients([
    I("Leche", "1 l"), I("Leche de coco", "400 ml"), I("Tomate", "2"), I("Tomate triturado", "400 g"),
    I("Ajo", "2"), I("Ajo en polvo", "1 ud"),
  ]);
  assert.equal(out.length, 6);
});

test("aplica los nombres que junta la IA", () => {
  const rename = new Map([["queso rallado", "Queso parmesano rallado"]]);
  const out = byName(aggregateIngredients([I("Queso parmesano rallado", "50 g"), I("queso rallado", "100 g")], rename));
  assert.deepEqual(out, { "Queso parmesano rallado": "150 g" });
});

test("productKey", () => {
  assert.equal(productKey("Nueces"), productKey("nuez"));
  assert.equal(productKey("Pechugas de pollo"), productKey("pechuga de pollo fileteada"));
  assert.notEqual(productKey("Leche"), productKey("Leche de coco"));
});
