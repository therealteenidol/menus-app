// Lo carga el botón "Yes Chef" de la barra de marcadores, DENTRO de la web del supermercado.
// No sabe nada de la cuenta de Yes Chef: la ventanita dia.html le pasa la lista y recibe el resultado.

import { runInDia } from "./dia-run.js";

const ORIGIN = new URL(import.meta.url).origin; // https://yeschef.teenidol.es

function badge(text) {
  let el = document.getElementById("yeschef-badge");
  if (!el) {
    el = document.createElement("div");
    el.id = "yeschef-badge";
    el.style.cssText = "position:fixed;z-index:2147483647;left:16px;bottom:16px;max-width:340px;padding:12px 16px;"
      + "border-radius:16px;background:#1F6E55;color:#fff;font:500 14px/1.35 Roboto,Arial,sans-serif;"
      + "box-shadow:0 4px 16px rgba(0,0,0,.3);cursor:pointer";
    el.title = "Ocultar";
    el.onclick = () => el.remove();
    document.body.appendChild(el);
  }
  el.textContent = text;
}

if (!window.__yeschef) {
  const st = (window.__yeschef = { running: false, win: window.__yeschefWin || null, cartPath: "/" });
  const post = (o) => {
    try {
      st.win?.postMessage({ yeschef: true, ...o }, ORIGIN);
    } catch { /* ventanita cerrada */ }
  };

  window.addEventListener("message", async (e) => {
    if (e.origin !== ORIGIN || !e.data?.yeschef) return;
    st.win = e.source;
    switch (e.data.type) {
      case "hello":
        post({ type: "ready" });
        break;
      case "lines":
        if (st.running) return;
        st.running = true;
        badge("Yes Chef: llenando el carrito…");
        try {
          await runInDia(e.data.lines || [], (o) => {
            if (o.type === "progress") badge(`Yes Chef: ${o.done + 1} de ${o.total} · ${o.name}`);
            if (o.type === "need_login") badge("Yes Chef: entra en tu cuenta del supermercado y vuelve a pulsar «Llenar carrito»");
            if (o.type === "done") {
              st.cartPath = o.cartPath || "/";
              badge("Yes Chef: ¡listo! Revisa el carrito y paga tú.");
            }
            if (o.type === "error") badge(`Yes Chef: ${o.message}`);
            post(o);
          });
        } finally {
          st.running = false;
        }
        break;
      case "open-cart":
        location.href = st.cartPath;
        break;
      default:
        break;
    }
  });
}

window.__yeschef.win = window.__yeschefWin || window.__yeschef.win;
if (!window.__yeschef.win || window.__yeschef.win.closed) {
  badge("Yes Chef: el navegador ha bloqueado la ventanita. Permite las ventanas emergentes de esta web y pulsa otra vez el botón.");
} else {
  badge("Yes Chef: sigue en la ventanita de Yes Chef");
  window.__yeschef.win.postMessage({ yeschef: true, type: "ready" }, ORIGIN);
}
