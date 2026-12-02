// El script que la app Android pega en la web del súper junta varios módulos en uno.
// Tiene que compilar aunque dos módulos usen el mismo nombre (pasó con STOP).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

globalThis.fetch = async (u) => ({ text: async () => fs.readFileSync(new URL(u)).toString() });
const { buildDiaScript, moduleScope } = await import("../js/dia-run.js");

for (const key of ["dia", "mercadona", "carrefour"]) {
  test(`el script de ${key} compila`, async () => {
    const s = await buildDiaScript([{ id: 1, name: "Leche", quantity: "1 l", rule: "marca_blanca" }], key);
    assert.doesNotThrow(() => new Function(s));
  });
}

test("cada módulo tiene su ámbito y solo comparte lo exportado", () => {
  const a = moduleScope("a", "const STOP = 1;\nexport function f() { return STOP; }");
  const b = moduleScope("b", 'import { f } from "./a.js";\nconst STOP = 2;\nexport const g = () => f() + STOP;');
  const __m = {};
  new Function("__m", `${a}\n${b}`)(__m);
  assert.equal(__m.b.g(), 3);
});

test("el script de entrada compila y lleva bien escapada la contraseña", async () => {
  const { buildLoginScript } = await import("../js/dia-run.js");
  assert.equal(buildLoginScript("", ""), null);
  const s = buildLoginScript("ana@example.com", 'p"a\'ss</script>');
  assert.doesNotThrow(() => new Function(s));
  assert.ok(s.includes(JSON.stringify('p"a\'ss</script>')));
});
