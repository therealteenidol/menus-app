// Compra en Dia: el asistente se ejecuta DENTRO de dia.es, con la sesión del usuario.
//  - App Android: se pega como script en la pantalla de Dia (plugin nativo DiaShop).
//  - Ordenador: un botón de la barra de marcadores carga js/dia-bookmarklet.js en dia.es,
//    que habla con la ventanita dia.html de Yes Chef (que es quien lee y marca la lista).

import * as diaLib from "./dia.js";

// Se ejecuta en la página de dia.es. Recibe la lista y va avisando con report().
// En la app Android se pega como texto (por eso no usa nada de fuera salvo lib y report).
// Una línea con "sku" es una alternativa ya elegida: se añade tal cual, sin buscar.
async function diaRunner(LINES, lib, report) {
  const { choose, alternatives, fallbackQueries, unitsNeeded } = lib;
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
  const addToCart = (sku, quantity) => api("/api/v1/cart/current/item", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sku_id: sku, quantity }),
  });
  const brief = (p, units) => ({
    sku: p.sku_id, name: p.display_name, price: p.prices?.price ?? null, units,
    image: p.image ? new URL(p.image, location.origin).href : null,
  });

  // Hasta 4 productos de Dia que se parezcan, buscando cada vez con menos palabras
  async function findAlternatives(line, firstItems) {
    const seen = new Set();
    let alts = alternatives(line, firstItems, 4, seen);
    alts.forEach((p) => seen.add(p.sku_id));
    for (const q of fallbackQueries(line.name)) {
      if (alts.length >= 4) break;
      await sleep(150);
      const more = alternatives(line, (await search(q)).search_items || [], 4 - alts.length, seen);
      more.forEach((p) => seen.add(p.sku_id));
      alts = alts.concat(more);
    }
    return alts.map((p) => brief(p, unitsNeeded(line.quantity, p.display_name)));
  }

  try {
    if (!/(^|\.)dia\.es$/.test(location.hostname)) return report({ type: "error", message: "No estamos en dia.es" });
    const probe = await search("leche");
    if (probe.login_status === "ANONYMOUS") return report({ type: "need_login" });

    const results = [];
    for (let i = 0; i < LINES.length; i++) {
      const line = LINES[i];
      report({ type: "progress", done: i, total: LINES.length, name: line.name });
      let res;
      let alts = [];
      try {
        if (line.sku) {
          await addToCart(line.sku, Math.max(1, line.units || 1));
          results.push({
            id: line.id, name: line.name, action: "add", reason: "Alternativa elegida", units: line.units || 1,
            product: { sku: line.sku, name: line.product_name || line.name, price: line.price ?? null },
          });
          await sleep(250);
          continue;
        }
        const found = await search(line.name);
        res = choose(line, found.search_items || [], line.rule);
        if (res.action === "add") {
          const have = res.product.units_in_cart || 0;
          const add = res.units - have;
          if (add > 0) await addToCart(res.product.sku_id, add);
          else res.reason = "Ya estaba en el carrito";
        } else {
          alts = await findAlternatives(line, found.search_items || []);
        }
      } catch (e) {
        res = { action: "skip", reason: String(e.message || e) };
      }
      results.push({
        id: line.id, name: line.name, action: res.action, reason: res.reason, units: res.units || 0,
        product: res.product ? { sku: res.product.sku_id, name: res.product.display_name, price: res.product.prices?.price } : null,
        alternatives: alts,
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
  return `(function(){\n${libs}\n;(${diaRunner.toString()})(${JSON.stringify(lines)}, { choose, alternatives, fallbackQueries, unitsNeeded }, null);\n})();`;
}

// Para el botón del ordenador: se ejecuta directamente en dia.es.
export function runInDia(lines, report) {
  return diaRunner(lines, diaLib, report);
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

// HTML del resumen (lo usan la app y la ventanita del ordenador). Lo que no se pudo añadir
// sale con alternativas de Dia para elegir; ver pickedAlternatives().
export function resultsHtml(res, esc) {
  const added = res.results.filter((r) => r.action === "add");
  const skipped = res.results.filter((r) => r.action !== "add");
  const money = (n) => (n == null ? "" : `${Number(n).toFixed(2).replace(".", ",")} €`);
  const li = (r) => `<li><strong>${esc(r.name)}</strong><br><span class="muted small">${
    r.product ? `${esc(r.product.name)}${r.units > 1 ? ` ×${r.units}` : ""} · ${esc(r.reason || "")}` : esc(r.reason || "")}</span></li>`;
  const alt = (r, a, k) => `<label class="alt">
      <input type="radio" name="alt-${esc(r.id)}" value="${k}">
      ${a.image ? `<img src="${esc(a.image)}" alt="" loading="lazy">` : `<span class="alt-img"></span>`}
      <span class="alt-name">${esc(a.name)}<span class="muted small">${a.units > 1 ? `×${a.units} · ` : ""}${money(a.price)}</span></span>
    </label>`;
  const skip = (r) => `<li><strong>${esc(r.name)}</strong><br><span class="muted small">${esc(r.reason || "")}</span>
    ${r.alternatives?.length
      ? `<div class="alts" role="radiogroup" aria-label="Alternativas para ${esc(r.name)}">
          ${r.alternatives.map((a, k) => alt(r, a, k)).join("")}
          <label class="alt none"><input type="radio" name="alt-${esc(r.id)}" value="" checked><span class="alt-name">Nada</span></label>
        </div>`
      : `<br><span class="muted small">Dia no tiene nada parecido.</span>`}</li>`;
  const anyAlt = skipped.some((r) => r.alternatives?.length);
  return `<p>${added.length} añadidos${res.total != null ? `, el carrito suma ${money(res.total)}` : ""}. Lo añadido ha pasado a «En el carro».</p>
    ${skipped.length ? `<h3>Sin añadir (${skipped.length})</h3>
      ${anyAlt ? `<p class="small">Elige una alternativa para lo que quieras y pulsa «Añadir alternativas».</p>` : ""}
      <ul class="dia-results">${skipped.map(skip).join("")}</ul>
      ${anyAlt ? `<div class="row"><button type="button" class="btn primary" data-act="dia-alts">Añadir alternativas</button></div>` : ""}` : ""}
    ${added.length ? `<h3>Añadidos</h3><ul class="dia-results">${added.map(li).join("")}</ul>` : ""}`;
}

// Las alternativas marcadas en el resumen, como líneas listas para añadir (con sku).
export function pickedAlternatives(root, res) {
  const lines = [];
  for (const r of res.results) {
    if (r.action === "add" || !r.alternatives?.length) continue;
    const v = root.querySelector(`input[name="alt-${CSS.escape(String(r.id))}"]:checked`)?.value;
    if (v === undefined || v === "") continue;
    const a = r.alternatives[Number(v)];
    if (a) lines.push({ id: r.id, name: r.name, sku: a.sku, units: a.units || 1, product_name: a.name, price: a.price });
  }
  return lines;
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
  const cap = window.Capacitor;
  const script = await buildDiaScript(lines);
  const opts = { url: "https://www.dia.es/", script };
  // La web se carga desde yeschef.teenidol.es sin @capacitor/core, así que no hay registerPlugin:
  // se llama al plugin nativo directamente por el puente de Capacitor.
  if (typeof cap.nativePromise === "function") return cap.nativePromise("DiaShop", "open", opts);
  return cap.registerPlugin("DiaShop").open(opts);
}

export const APK_URL = "https://github.com/therealteenidol/menus-app/releases/download/android/yeschef.apk";
