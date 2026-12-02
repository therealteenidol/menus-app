// Compra en el súper: el asistente se ejecuta DENTRO de la web del supermercado, con la sesión
// del usuario. Lo propio de cada supermercado está en js/adapters.js (por ahora, Dia).
//  - App Android: se pega como script en la pantalla del súper (plugin nativo DiaShop).
//  - Ordenador: un botón de la barra de marcadores carga js/dia-bookmarklet.js en la web del súper,
//    que habla con la ventanita dia.html de Yes Chef (que es quien lee y marca la lista).
// (Los nombres "dia" se quedan por compatibilidad con los marcadores y la app ya instalados.)

import * as diaLib from "./dia.js";
import { ADAPTERS } from "./adapters.js";
import { MARKETS, marketFor, assistantHosts } from "./markets.js";

// Se ejecuta en la web del supermercado. Recibe la lista y va avisando con report().
// En la app Android se pega como texto (por eso no usa nada de fuera salvo lib, adapter y report).
// Una línea con "sku" es una alternativa ya elegida: se añade tal cual, sin buscar.
async function shopRunner(LINES, lib, adapter, report) {
  const { choose, alternatives, fallbackQueries, unitsNeeded } = lib;
  report = report || ((o) => {
    try { window.YesChefDia.postMessage(JSON.stringify(o)); } catch { console.log("[YesChef]", o); }
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const brief = (p, units) => ({ sku: p.sku_id, name: p.display_name, price: p.prices?.price ?? null, units, image: p.image || null });

  // Hasta 4 productos que se parezcan, buscando cada vez con menos palabras
  async function findAlternatives(line, firstItems) {
    const seen = new Set();
    let alts = alternatives(line, firstItems, 4, seen);
    alts.forEach((p) => seen.add(p.sku_id));
    for (const q of fallbackQueries(line.name)) {
      if (alts.length >= 4) break;
      await sleep(150);
      const more = alternatives(line, await adapter.search(q), 4 - alts.length, seen);
      more.forEach((p) => seen.add(p.sku_id));
      alts = alts.concat(more);
    }
    return alts.map((p) => brief(p, unitsNeeded(line.quantity, p.display_name)));
  }

  try {
    const h = location.hostname;
    if (!adapter.hosts.some((d) => h === d || h.endsWith("." + d))) {
      return report({ type: "error", message: `Esto no es la web de ${adapter.name}` });
    }
    if (!(await adapter.loggedIn())) return report({ type: "need_login" });

    const results = [];
    for (let i = 0; i < LINES.length; i++) {
      const line = LINES[i];
      report({ type: "progress", done: i, total: LINES.length, name: line.name });
      let res;
      let alts = [];
      try {
        if (line.sku) {
          await adapter.add(line.sku, Math.max(1, line.units || 1));
          results.push({
            id: line.id, name: line.name, action: "add", reason: "Alternativa elegida", units: line.units || 1,
            product: { sku: line.sku, name: line.product_name || line.name, price: line.price ?? null },
          });
          await sleep(250);
          continue;
        }
        const found = await adapter.search(line.name);
        res = choose(line, found, line.rule);
        if (res.action === "add") {
          const have = res.product.units_in_cart || 0;
          const add = res.units - have;
          if (add > 0) await adapter.add(res.product.sku_id, add);
          else res.reason = "Ya estaba en el carrito";
        } else {
          alts = await findAlternatives(line, found);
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
    const total = await adapter.total().catch(() => null);
    report({ type: "done", results, total, cartPath: adapter.cartPath, market: adapter.name });
  } catch (e) {
    report({ type: "error", message: String(e.message || e) });
  }
}

// Cada módulo va en su propio ámbito (dos ficheros pueden tener una constante con el mismo
// nombre, como STOP) y solo comparte lo que exporta. Los import se cambian por lecturas de __m.
export function moduleScope(name, code) {
  const exported = [...code.matchAll(/^export (?:async )?(?:function\*?|const|let|var|class) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  const body = code
    .replace(/^import \{([^}]*)\} from "\.\/([\w-]+)\.js";?$/gm, (_, names, mod) => `const {${names}} = __m[${JSON.stringify(mod)}];`)
    .replace(/^import .*$/gm, "")
    .replace(/^export /gm, "");
  return `__m[${JSON.stringify(name)}] = (function () {\n${body}\nreturn { ${exported.join(", ")} };\n})();`;
}

async function source(name) {
  const t = await (await fetch(new URL(`./${name}.js`, import.meta.url), { cache: "no-cache" })).text();
  return moduleScope(name, t);
}

export async function buildDiaScript(lines, key = "dia") {
  if (!ADAPTERS[key]) throw new Error("Este supermercado aún no tiene asistente");
  const libs = [await source("shopping"), await source("dia"), await source("adapters")].join("\n");
  return `(function(){\nconst __m = {};\n${libs}\n;(${shopRunner.toString()})(${JSON.stringify(lines)}, __m.dia, __m.adapters.ADAPTERS[${JSON.stringify(key)}](), null);\n})();`;
}

// Para el botón del ordenador: se ejecuta directamente en la web del súper (según dónde estemos).
export function runInDia(lines, report, host = location.hostname) {
  const m = marketFor(host);
  if (!m || !ADAPTERS[m.key]) return report({ type: "error", message: "Yes Chef aún no sabe comprar en esta web" });
  return shopRunner(lines, diaLib, ADAPTERS[m.key](), report);
}

// Pasa a «En el carro» lo que se metió en el carrito, con el producto elegido como nota.
export async function applyResults(sb, pending, results, market = "Dia") {
  const hasNote = pending.some((i) => "market_note" in i);
  for (const r of results.filter((x) => x.action === "add")) {
    const note = r.product ? `${market}: ${r.product.name}${r.units > 1 ? ` ×${r.units}` : ""}` : "";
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
// en el mismo clic, si no el navegador la bloquea) y carga el asistente dentro de la web del súper.
export function bookmarkletHref(site = SITE) {
  const hosts = assistantHosts().map((d) => d.replace(/\./g, "\\.")).join("|");
  const code = `(()=>{if(!/(^|\\.)(${hosts})$/.test(location.hostname)){alert('Abre la web de tu supermercado, entra con tu cuenta y pulsa otra vez este botón.');return}`
    + `window.__yeschefWin=window.open('${site}/dia.html','yeschef','popup,width=460,height=720');`
    + `import('${site}/js/dia-bookmarklet.js?v='+Date.now()).catch(e=>alert('Yes Chef: '+e.message))})()`;
  return "javascript:" + encodeURIComponent(code).replace(/%2C/g, ",").replace(/%3A/g, ":").replace(/%2F/g, "/");
}

export function isAndroidApp() {
  return !!window.Capacitor?.isNativePlatform?.() && window.Capacitor.getPlatform?.() === "android";
}

// Abre la web del súper dentro de la app, llena el carrito y devuelve {results, total} al volver.
// login: {username, password} guardados en Familia > Supermercados (opcional), para rellenar la entrada.
export async function shopInDia(lines, market = MARKETS[0], login = null) {
  const cap = window.Capacitor;
  const script = await buildDiaScript(lines, market.key);
  const opts = { url: market.url, script, hosts: market.hosts.join(","), title: market.name };
  const loginScript = login && buildLoginScript(login.username, login.password);
  if (loginScript) opts.loginScript = loginScript;
  // La web se carga desde yeschef.teenidol.es sin @capacitor/core, así que no hay registerPlugin:
  // se llama al plugin nativo directamente por el puente de Capacitor.
  if (typeof cap.nativePromise === "function") return cap.nativePromise("DiaShop", "open", opts);
  return cap.registerPlugin("DiaShop").open(opts);
}

// Se ejecuta en cada página del súper (solo en sus dominios) mientras no se haya llenado el carrito:
// rellena el formulario de entrada con el usuario y la contraseña guardados en Familia > Supermercados
// y pulsa «Entrar» (o «Continuar» si se entra en dos pasos). Lo pulsa como mucho 3 veces por sesión, para
// no reintentar en bucle si la contraseña está mal o sale un captcha: entonces lo hace la persona.
function loginFiller(U, P) {
  if (window.__yeschefLogin) return;
  window.__yeschefLogin = true;
  const report = (o) => {
    try { window.YesChefDia.postMessage(JSON.stringify(o)); } catch { /* fuera de la app */ }
  };
  const setValue = (el, v) => {
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    d.set.call(el, v); // así se enteran React y compañía
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && !el.disabled && !el.readOnly;
  const USER = 'input[type=email], input[type=text], input[type=tel], input:not([type])';
  const looksUser = (el) => /user|login|email|correo|mail|usuario|dni|nif/i.test(
    `${el.name} ${el.id} ${el.autocomplete} ${el.placeholder} ${el.getAttribute("aria-label") || ""}`) || el.type === "email";
  const TRIES = "yeschefLoginTries";
  const tries = () => { try { return Number(sessionStorage.getItem(TRIES)) || 0; } catch { return 0; } };
  const BUTTON = /^(entrar|iniciar( la)? sesi[oó]n|acceder|identif[ií]ca(te|rse)|continuar|siguiente|login|log in|sign in)$/i;
  // Pulsa el botón de enviar del formulario, si no hay captcha a la vista
  const submit = (field) => {
    if (tries() >= 3) return report({ type: "login_filled", password: !!P, manual: true });
    const scope = field.form || field.closest("form, [role=dialog], dialog") || document;
    // Captcha de los de marcar la casilla (el invisible de reCAPTCHA no estorba)
    const captcha = [...document.querySelectorAll('iframe[src*="recaptcha"][src*="size=normal"], iframe[src*="hcaptcha"], .h-captcha')].some(visible);
    if (captcha) return report({ type: "login_filled", password: !!P, manual: true });
    const btns = [...scope.querySelectorAll('button, input[type=submit], [role=button]')].filter(visible);
    const btn = btns.find((b) => b.type === "submit" && BUTTON.test((b.innerText || b.value || "").trim()))
      || btns.find((b) => BUTTON.test((b.innerText || b.value || "").trim()))
      || (field.form ? btns.find((b) => b.type === "submit") : null);
    if (!btn && !field.form) return report({ type: "login_filled", password: !!P, manual: true });
    try { sessionStorage.setItem(TRIES, String(tries() + 1)); } catch { /* sin sessionStorage */ }
    setTimeout(() => {
      if (btn) btn.click();
      else if (field.form?.requestSubmit) field.form.requestSubmit();
      report({ type: "login_submitted" });
    }, 700);
  };
  const tick = () => {
    let filled = false;
    let toSubmit = null;
    const pws = [...document.querySelectorAll("input[type=password]")].filter(visible);
    for (const pw of pws) {
      if (pw.dataset.yeschef) continue;
      pw.dataset.yeschef = "1";
      const scope = pw.form || document;
      const users = [...scope.querySelectorAll(USER)].filter(visible);
      // El campo de usuario es el último antes de la contraseña
      const user = users.filter((u) => u.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
      if (U && user && !user.value) setValue(user, U);
      if (P && !pw.value) setValue(pw, P);
      filled = true;
      if (P && pw.value === P && (!user || user.value)) toSubmit = pw;
    }
    // Entrada en dos pasos (primero el correo): solo un campo que sea claramente de usuario
    if (!pws.length && U) {
      for (const u of [...document.querySelectorAll(USER)].filter(visible)) {
        if (u.dataset.yeschef || u.value || !looksUser(u) || !u.form) continue;
        if (!/login|access|signin|sign-in|auth|cuenta|account|identif/i.test(location.href + " " + (u.form.action || ""))) continue;
        u.dataset.yeschef = "1";
        setValue(u, U);
        filled = true;
        if (P) toSubmit = u; // primer paso: «Continuar» para que salga la contraseña
      }
    }
    if (filled) report({ type: "login_filled", password: !!P });
    if (toSubmit) submit(toSubmit);
  };
  tick();
  setInterval(tick, 800);
}

export function buildLoginScript(username, password) {
  if (!username && !password) return null;
  return `(${loginFiller.toString()})(${JSON.stringify(username || "")}, ${JSON.stringify(password || "")});`;
}

export const APK_URL = "https://github.com/therealteenidol/menus-app/releases/download/android/yeschef.apk";
