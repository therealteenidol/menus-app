// Ventanita de Yes Chef que abre el botón de la barra de marcadores desde dia.es.
// Lee la lista con la sesión de Yes Chef, se la pasa a dia.es y marca lo que se ha comprado.
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/+esm";
import { applyResults, linesFrom, resultsHtml, pickedAlternatives } from "./dia-run.js";

const $app = document.getElementById("app");
const cfg = window.MENUS_CONFIG || {};
const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
const DIA = /^https:\/\/(www\.)?dia\.es$/;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const card = (html) => { $app.innerHTML = `<article class="card stack">${html}</article>`; };

let diaOrigin = null; // se sabe cuando dia.es contesta
let pending = [];
let busy = false;

function toDia(o) {
  if (window.opener && !window.opener.closed && diaOrigin) window.opener.postMessage({ yeschef: true, ...o }, diaOrigin);
}

function showReady() {
  if (!pending.length) {
    card(`<h2>Compra en Dia</h2><p>No hay nada pendiente en la lista. Añade productos en <a href="./#/compra" target="_blank">Yes Chef</a> y vuelve a pulsar el botón.</p>`);
    return;
  }
  card(`<h2>Compra en Dia</h2>
    <p>Voy a meter <strong>${pending.length}</strong> producto(s) pendientes en tu carrito de dia.es. Asegúrate de haber entrado con tu cuenta de Dia en la otra ventana. El pago lo haces tú.</p>
    <ul class="dia-results">${pending.slice(0, 40).map((i) => `<li>${esc(i.name)}${i.quantity ? ` <span class="muted small">${esc(i.quantity)}</span>` : ""}</li>`).join("")}</ul>
    <div class="row"><button class="btn primary" id="go" ${diaOrigin ? "" : "disabled"}>Llenar carrito</button>
      <button class="btn link" id="close">Cerrar</button></div>
    ${diaOrigin ? "" : `<p class="muted small">Esperando a dia.es… Si no avanza, cierra esta ventana y pulsa otra vez el botón «Yes Chef → Dia» estando en dia.es.</p>`}`);
  document.getElementById("go").onclick = () => {
    if (busy || !diaOrigin) return;
    busy = true;
    card(`<h2>Compra en Dia</h2><p id="prog">Buscando productos…</p>`);
    toDia({ type: "lines", lines: linesFrom(pending) });
  };
  document.getElementById("close").onclick = () => window.close();
}

window.addEventListener("message", async (e) => {
  if (!DIA.test(e.origin) || !e.data?.yeschef || e.source !== window.opener) return;
  const o = e.data;
  if (o.type === "ready") {
    if (!diaOrigin) {
      diaOrigin = e.origin;
      if (!busy) showReady();
    }
    return;
  }
  if (o.type === "progress") {
    const p = document.getElementById("prog");
    if (p) p.textContent = `Añadiendo ${o.done + 1} de ${o.total}: ${o.name}`;
  } else if (o.type === "need_login") {
    busy = false;
    showReady();
    $app.querySelector(".card").insertAdjacentHTML("afterbegin", `<p class="notice">No has entrado en tu cuenta de Dia. Entra en la otra ventana y pulsa otra vez «Llenar carrito».</p>`);
  } else if (o.type === "error") {
    busy = false;
    showReady();
    $app.querySelector(".card").insertAdjacentHTML("afterbegin", `<p class="notice">Dia: ${esc(o.message)}</p>`);
  } else if (o.type === "done") {
    busy = false;
    await applyResults(sb, pending, o.results);
    card(`<h2>Carrito de Dia</h2>${resultsHtml(o, esc)}
      <div class="row"><button class="btn primary" id="cart">Ver el carrito en Dia</button>
        <button class="btn link" id="close">Cerrar</button></div>`);
    document.getElementById("cart").onclick = () => { toDia({ type: "open-cart" }); window.opener?.focus(); };
    const alts = $app.querySelector('[data-act="dia-alts"]');
    if (alts) alts.onclick = () => {
      const lines = pickedAlternatives($app, o);
      if (!lines.length) return alert("Elige alguna alternativa");
      busy = true;
      card(`<h2>Compra en Dia</h2><p id="prog">Añadiendo alternativas…</p>`);
      toDia({ type: "lines", lines });
    };
    document.getElementById("close").onclick = () => window.close();
  }
});

async function start() {
  if (!window.opener) {
    card(`<h2>Compra en Dia</h2><p>Esta ventana se abre con el botón «Yes Chef → Dia» de la barra de marcadores, estando en dia.es. Tienes las instrucciones en la <a href="./#/compra">lista de la compra</a>.</p>`);
    return;
  }
  const { data: { session } } = await sb.auth.getSession();
  if (!session) {
    card(`<h2>Compra en Dia</h2><p>Primero entra en Yes Chef en este navegador.</p><div class="row"><a class="btn primary" href="./" target="_blank">Abrir Yes Chef</a></div><p class="muted small">Luego vuelve a dia.es y pulsa otra vez el botón.</p>`);
    return;
  }
  const { data: prof, error: pe } = await sb.from("profiles").select("family_id").eq("id", session.user.id).maybeSingle();
  if (pe || !prof?.family_id) {
    card(`<h2>Compra en Dia</h2><p>No encuentro tu familia en Yes Chef. ${esc(pe?.message || "")}</p>`);
    return;
  }
  const { data, error } = await sb.from("shopping_items").select("*").eq("family_id", prof.family_id).eq("checked", false).order("section").order("name");
  if (error) {
    card(`<h2>Compra en Dia</h2><p class="notice">${esc(error.message)}</p>`);
    return;
  }
  pending = data;
  showReady();
  // Saluda a dia.es hasta que conteste (puede que su parte aún se esté cargando)
  const hello = setInterval(() => {
    if (diaOrigin || !window.opener || window.opener.closed) return clearInterval(hello);
    // El saludo no lleva datos: puede ir a cualquier origen. La lista solo va a dia.es.
    window.opener.postMessage({ yeschef: true, type: "hello" }, "*");
  }, 500);
}

start().catch((e) => card(`<h2>Compra en Dia</h2><p class="notice">${esc(e.message || e)}</p>`));
