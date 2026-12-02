package es.teenidol.yeschef;

import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONException;

/**
 * Abre la web del supermercado (Dia, Mercadona…) en una pantalla propia (con la sesión de Dia del usuario guardada en el móvil),
 * ejecuta allí el script de YesChef que llena el carrito y devuelve el resultado a la web.
 */
@CapacitorPlugin(name = "DiaShop")
public class DiaShopPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        String script = call.getString("script");
        if (script == null || script.isEmpty()) {
            call.reject("Falta el script");
            return;
        }
        // El script puede ser grande: se pasa por memoria y no por el Intent
        DiaActivity.pendingScript = script;
        // Rellena la entrada del súper con el usuario y la contraseña guardados (si los hay)
        DiaActivity.pendingLoginScript = call.getString("loginScript");
        Intent intent = new Intent(getContext(), DiaActivity.class);
        intent.putExtra("url", call.getString("url", "https://www.dia.es/"));
        intent.putExtra("hosts", call.getString("hosts", "dia.es"));
        intent.putExtra("title", call.getString("title", "Dia"));
        startActivityForResult(call, intent, "onDiaClosed");
    }

    @ActivityCallback
    private void onDiaClosed(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String json = DiaActivity.lastResult;
        DiaActivity.lastResult = null;
        JSObject ret = new JSObject();
        if (json != null) {
            try {
                ret = new JSObject(json);
            } catch (JSONException e) {
                ret.put("type", "error");
                ret.put("message", "Respuesta no válida");
            }
        } else {
            ret.put("type", "closed");
        }
        call.resolve(ret);
    }
}
