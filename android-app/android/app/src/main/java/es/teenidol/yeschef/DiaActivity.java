package es.teenidol.yeschef;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Pantalla con dia.es dentro. Al cargar la web ejecuta el script de YesChef, que mete la lista en
 * el carrito usando la sesión del usuario. Nunca toca el pago: eso lo hace el usuario.
 */
public class DiaActivity extends AppCompatActivity {

    static String pendingScript;
    static String pendingLoginScript;
    static String lastResult;

    private static final int GREEN = Color.parseColor("#1F6E55");

    private WebView web;
    private TextView status;
    private Button fill;
    private String script;
    private String loginScript;
    private boolean running = false;
    private boolean autoTried = false;
    private boolean retryAfterLogin = false; // se ha pedido entrar: al entrar, llenar el carrito solo
    private int autoRuns = 0;
    private String[] hosts = {"dia.es"};
    private String title = "Dia";

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        script = pendingScript;
        loginScript = pendingLoginScript;
        pendingLoginScript = null;
        String h = getIntent().getStringExtra("hosts");
        if (h != null && !h.isEmpty()) hosts = h.split(",");
        String t = getIntent().getStringExtra("title");
        if (t != null && !t.isEmpty()) title = t;
        pendingScript = null;
        lastResult = null;

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(GREEN);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        int pad = dp(8);
        bar.setPadding(pad, pad, pad, pad);

        Button back = makeButton("Volver", false);
        back.setOnClickListener(v -> finishWithResult());
        status = new TextView(this);
        status.setTextColor(Color.WHITE);
        status.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        status.setPadding(dp(10), 0, dp(10), 0);
        status.setText("Cargando " + title + "…");
        fill = makeButton("Llenar carrito", true);
        fill.setOnClickListener(v -> runScript());

        bar.addView(back);
        bar.addView(status, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        bar.addView(fill);

        web = new WebView(this);
        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);

        // Respeta la barra de estado y la de navegación (Android 15 dibuja bajo ellas)
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets s = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime());
            v.setPadding(s.left, s.top, s.right, s.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, true);

        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setSupportMultipleWindows(false);
        ws.setLoadWithOverviewMode(true);
        ws.setUseWideViewPort(true);

        web.addJavascriptInterface(new Bridge(), "YesChefDia");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return false; // todo (también el pago con el banco) se queda dentro de esta pantalla
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                CookieManager.getInstance().flush();
                // Solo en la web del súper: la contraseña no se pega en ninguna otra página
                if (loginScript != null && isMarket(url)) view.evaluateJavascript(loginScript, null);
                if (!running) status.setText(script == null ? title : "Pulsa «Llenar carrito» cuando estés dentro de tu cuenta");
                // La primera vez lo intenta solo; si no hay sesión, el script lo dirá
                if (!autoTried && script != null && isMarket(url)) {
                    autoTried = true;
                    runScript();
                } else if (retryAfterLogin && script != null && isMarket(url)) {
                    autoRetry();
                }
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web.canGoBack()) web.goBack();
                else finishWithResult();
            }
        });

        if (script == null) fill.setVisibility(View.GONE);
        String url = getIntent().getStringExtra("url");
        web.loadUrl(url != null ? url : "https://www.dia.es/");
    }

    private void runScript() {
        if (running || script == null) return;
        if (!isMarket(web.getUrl())) {
            status.setText("Abre la web de " + title + " para llenar el carrito");
            return;
        }
        running = true;
        fill.setEnabled(false);
        status.setText("Buscando productos…");
        web.evaluateJavascript(script, null);
    }

    // Vuelve a probar a llenar el carrito tras entrar en la cuenta (como mucho 4 veces)
    private void autoRetry() {
        if (running || script == null || autoRuns >= 4) return;
        autoRuns++;
        retryAfterLogin = false;
        runScript();
    }

    private void onMessage(String json) {
        // Solo vale lo que diga la web del súper (no, por ejemplo, la página del banco al pagar)
        if (!isMarket(web.getUrl())) return;
        try {
            JSONObject o = new JSONObject(json);
            String type = o.optString("type");
            switch (type) {
                case "progress":
                    status.setText("Añadiendo " + (o.optInt("done") + 1) + " de " + o.optInt("total") + ": " + o.optString("name"));
                    break;
                case "login_filled":
                    if (running) break;
                    if (!o.optBoolean("password")) status.setText("He puesto tu usuario: escribe la contraseña y entra");
                    else if (o.optBoolean("manual")) status.setText("Pulsa «Entrar» (y el captcha, si sale) y luego «Llenar carrito»");
                    else status.setText("Entrando en " + title + "…");
                    break;
                case "login_submitted":
                    if (running) break;
                    status.setText("Entrando en " + title + "…");
                    retryAfterLogin = true;
                    // Si la entrada no cambia de página (una ventanita), se prueba a los pocos segundos
                    web.postDelayed(() -> { if (retryAfterLogin) autoRetry(); }, 5000);
                    break;
                case "need_login":
                    running = false;
                    fill.setEnabled(true);
                    if (loginScript != null) retryAfterLogin = true;
                    status.setText("Inicia sesión en " + title + " y pulsa «Llenar carrito»");
                    break;
                case "error":
                    running = false;
                    fill.setEnabled(true);
                    status.setText("Error: " + o.optString("message"));
                    break;
                case "done": {
                    running = false;
                    lastResult = json;
                    script = null; // ya está: no repetir sin querer
                    loginScript = null;
                    fill.setVisibility(View.GONE);
                    JSONArray r = o.optJSONArray("results");
                    int added = 0, skipped = 0;
                    if (r != null) {
                        for (int i = 0; i < r.length(); i++) {
                            if ("add".equals(r.getJSONObject(i).optString("action"))) added++;
                            else skipped++;
                        }
                    }
                    status.setText(added + " añadidos, " + skipped + " sin añadir. Revisa el carrito y paga tú.");
                    String cart = o.optString("cartPath", "/");
                    android.net.Uri u = android.net.Uri.parse(web.getUrl());
                    web.loadUrl(u.getScheme() + "://" + u.getHost() + (cart.startsWith("/") ? cart : "/"));
                    break;
                }
                default:
                    break;
            }
        } catch (Exception e) {
            status.setText("Error leyendo la respuesta");
        }
    }

    private boolean isMarket(String url) {
        String host = url == null ? null : android.net.Uri.parse(url).getHost();
        if (host == null) return false;
        for (String d : hosts) {
            d = d.trim();
            if (!d.isEmpty() && (host.equals(d) || host.endsWith("." + d))) return true;
        }
        return false;
    }

    private void finishWithResult() {
        setResult(Activity.RESULT_OK);
        finish();
    }

    private Button makeButton(String text, boolean primary) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(primary ? GREEN : Color.WHITE);
        b.setBackgroundColor(primary ? Color.WHITE : Color.TRANSPARENT);
        b.setPadding(dp(14), 0, dp(14), 0);
        return b;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.removeJavascriptInterface("YesChefDia");
            web.destroy();
        }
        super.onDestroy();
    }

    private class Bridge {
        @JavascriptInterface
        public void postMessage(String json) {
            runOnUiThread(() -> onMessage(json));
        }
    }
}
