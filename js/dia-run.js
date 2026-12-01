// Compra en Dia: el asistente se ejecuta DENTRO de dia.es, con la sesión del usuario.
//  - App Android: se pega como script en la pantalla de Dia (plugin nativo DiaShop).
//  - Ordenador: un botón de la barra de marcadores carga js/dia-bookmarklet.js en dia.es,
//    que habla con la ventanita dia.html de Yes Chef (que es quien lee y marca la lista).

import { choose as chooseProduct } from "./dia.js";

// Se ejecuta en la página de dia.es. Recibe la lista y va avisando con report().
// En la app Android se pega como texto (por eso no usa nada de fuera salvo choose y report).
async function diaRunner(LINES, choose, report) {
  report = report || ((o) => {
    try { window.YesChefDia.postMessage(JSON.stringify(o)); } catch { console.log("[YesChef]", o); }
  });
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
  return `(function(){\n${libs}\n;(${diaRunner.toString()})(${JSON.stringify(lines)}, choose, null);\n})();`;
}

// Para el botón del ordenador: se ejecuta directamente en dia.es.
export function runInDia(lines, report) {
  return diaRunner(lines, chooseProduct, report);
}

// Pasa a «En el carro» lo que se metió en el carrito, con el producto elegido como nota.
export async function applyResults(sb, pending, results) {
  const hasNote = pending.some((i) => "market_note" in i);
  for (const r of results.filter((x) => x.action === "add")) {
    const note = r.product ? `Dia: ${r.product.name}${r.units > 1 ? ` ×${r.units}` : ""}` : "";
    const upd = hasNote ? { checked: true, market_note: note.slice(0, 200) } : { checked: true };
    const { error } = await sb.from("shopping_items").update(upd).eq("id", r.id);
    if (error) console.warn("marcar comprado:", error.message);
  }
}

export function linesFrom(pending) {
  return pending.map((i) => ({ id: i.id, name: i.name, quantity: i.quantity, rule: i.buy_rule || "marca_blanca" }));
}

// HTML del resumen (lo usan la app y la ventanita del ordenador)
export function resultsHtml(res, esc) {
  const added = res.results.filter((r) => r.action === "add");
  const skipped = res.results.filter((r) => r.action !== "add");
  const li = (r) => `<li><strong>${esc(r.name)}</strong><br><span class="muted small">${
    r.product ? `${esc(r.product.name)}${r.units > 1 ? ` ×${r.units}` : ""} · ${esc(r.reason || "")}` : esc(r.reason || "")}</span></li>`;
  return `<p>${added.length} añadidos${res.total != null ? `, el carrito suma ${String(res.total).replace(".", ",")} €` : ""}. Lo añadido ha pasado a «En el carro».</p>
    ${skipped.length ? `<h3>Sin añadir (${skipped.length})</h3><ul class="dia-results">${skipped.map(li).join("")}</ul>` : ""}
    ${added.length ? `<h3>Añadidos</h3><ul class="dia-results">${added.map(li).join("")}</ul>` : ""}`;
}

export const SITE = "https://yeschef.teenidol.es";

// Enlace para arrastrar a la barra de marcadores. Abre la ventanita de Yes Chef (tiene que ser
// en el mismo clic, si no el navegador la bloquea) y carga el asistente dentro de dia.es.
export function bookmarkletHref(site = SITE) {
  const code = `(()=>{if(!/(^|\\.)dia\\.es$/.test(location.hostname)){alert('Abre www.dia.es, entra con tu cuenta y pulsa otra vez este botón.');return}`
    + `window.__yeschefWin=window.open('${site}/dia.html','yeschef','popup,width=460,height=720');`
    + `import('${site}/js/dia-bookmarklet.js?v='+Date.now()).catch(e=>alert('Yes Chef: '+e.message))})()`;
  return "javascript:" + encodeURIComponent(code).replace(/%2C/g, ",").replace(/%3A/g, ":").replace(/%2F/g, "/");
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
