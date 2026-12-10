package calino.malinov.ski;

import android.security.KeyChain;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

/**
 * Bridge for choosing the TLS client certificate (see {@link ClientCertificate}).
 * The JS side is src/lib/clientCertificate.ts.
 *
 * <p>Choosing goes through the system KeyChain picker, so the certificate is
 * installed once in Android settings and never passes through Calino; the
 * picker's selection is also what grants the app access to the key.
 */
@CapacitorPlugin(name = "ClientCertificate")
public class ClientCertificatePlugin extends Plugin {

    @PluginMethod
    public void get(PluginCall call) {
        call.resolve(result(ClientCertificate.getAlias(getContext())));
    }

    @PluginMethod
    public void choose(PluginCall call) {
        String current = ClientCertificate.getAlias(getContext());
        KeyChain.choosePrivateKeyAlias(
            getActivity(),
            (alias) -> {
                // null means the picker was dismissed: keep what was there.
                if (alias != null && !alias.equals(current)) {
                    save(alias);
                }
                call.resolve(result(alias != null ? alias : current));
            },
            null,
            null,
            null,
            current
        );
    }

    @PluginMethod
    public void clear(PluginCall call) {
        save(null);
        call.resolve(result(null));
    }

    private void save(String alias) {
        ClientCertificate.setAlias(getContext(), alias);
        // The WebView remembers its answer to a host's certificate request for
        // the life of the process; forget it so the new choice applies.
        getActivity().runOnUiThread(() -> WebView.clearClientCertPreferences(null));
    }

    private static JSObject result(String alias) {
        JSObject result = new JSObject();
        result.put("alias", alias != null ? alias : JSONObject.NULL);
        return result;
    }
}
