// Compra en Dia desde la app Android: prepara el script que se ejecuta DENTRO de dia.es
// (con la sesión del usuario) y habla con la parte nativa (plugin DiaShop).

// Se ejecuta en la página de dia.es. Recibe la lista y avisa a la app con report().
async function diaRunner(LINES, choose) {
  const report = (o) => {
    try { window.YesChefDia.postMessage(JSON.stringify(o)); } catch { console.log("[YesChef]", o); }
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const api = async (path, opts) => {
    const r = await fetch(path, { credentials: "include", ...opts });
    if (!r.ok && r.status !== 204) throw new Error(`Dia respondió ${r.status} en ${path.split("?")[0]}`);
    return r.status === 204 ? null : r.json();
  };
  const search = (q) => api(`/api/v1/search-back/search/reduced?q=${encodeURIComponent(q)}&page=1`);

  try {
    if (!/(^|\.)dia\.es$/.test(location.hostname)) return report({ type: "error", message: "No estamos en dia.es" });
    const probe = await search("leche");
    if (probe.login_status === "ANONYMOUS") return report({ type: "need_login" });

    const results = [];
    for (let i = 0; i < LINES.length; i++) {
      const line = LINES[i];
      report({ type: "progress", done: i, total: LINES.length, name: line.name });
      let res;
      try {
        const found = await search(line.name);
        res = choose(line, found.search_items || [], line.rule);
        if (res.action === "add") {
          const have = res.product.units_in_cart || 0;
          const add = res.units - have;
          if (add > 0) {
            await api("/api/v1/cart/current/item", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ sku_id: res.product.sku_id, quantity: add }),
            });
          } else {
            res.reason = "Ya estaba en el carrito";
          }
        }
      } catch (e) {
        res = { action: "skip", reason: String(e.message || e) };
      }
      results.push({
        id: line.id, name: line.name, action: res.action, reason: res.reason, units: res.units || 0,
        product: res.product ? { sku: res.product.sku_id, name: res.product.display_name, price: res.product.prices?.price } : null,
      });
      await sleep(250);
    }
    const cart = await api("/api/v1/cart/current/reduced").catch(() => null);
    report({ type: "done", results, total: cart?.total_amount ?? null });
  } catch (e) {
    report({ type: "error", message: String(e.message || e) });
  }
}

async function source(path) {
  const t = await (await fetch(new URL(path, import.meta.url), { cache: "no-cache" })).text();
  // Los módulos se pegan tal cual en un solo script: fuera import/export
  return t.replace(/^import .*$/gm, "").replace(/^export /gm, "");
}

export async function buildDiaScript(lines) {
  const libs = (await source("./shopping.js")) + "\n" + (await source("./dia.js"));
  return `(function(){\n${libs}\n;(${diaRunner.toString()})(${JSON.stringify(lines)}, choose);\n})();`;
}

export function isAndroidApp() {
  return !!window.Capacitor?.isNativePlatform?.() && window.Capacitor.getPlatform?.() === "android";
}

// Abre dia.es dentro de la app, llena el carrito y devuelve {results, total} al volver.
export async function shopInDia(lines) {
  const DiaShop = window.Capacitor.registerPlugin("DiaShop");
  const script = await buildDiaScript(lines);
  return DiaShop.open({ url: "https://www.dia.es/", script });
}

export const APK_URL = "https://github.com/therealteenidol/menus-app/releases/download/android/yeschef.apk";
