package calino.malinov.ski;

import android.content.Context;
import android.webkit.ClientCertRequest;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Capacitor's WebView client plus one thing: answering a server's TLS client
 * certificate request with the certificate chosen in settings (see
 * {@link ClientCertificate}). Without a chosen certificate it defers to the
 * platform, which declines the request exactly as before.
 */
public class ClientCertificateWebViewClient extends BridgeWebViewClient {

    // KeyChain lookups block on IPC and throw on the main thread, which is
    // where this callback arrives. ClientCertRequest is safe to answer from
    // any thread.
    private static final ExecutorService KEYCHAIN = Executors.newSingleThreadExecutor();

    private final Context context;

    public ClientCertificateWebViewClient(Bridge bridge) {
        super(bridge);
        this.context = bridge.getContext().getApplicationContext();
    }

    @Override
    public void onReceivedClientCertRequest(WebView view, ClientCertRequest request) {
        String alias = ClientCertificate.getAlias(context);
        if (alias == null) {
            super.onReceivedClientCertRequest(view, request);
            return;
        }
        KEYCHAIN.execute(() -> {
            PrivateKey key = ClientCertificate.privateKey(context, alias);
            X509Certificate[] chain = ClientCertificate.certificateChain(context, alias);
            if (key != null && chain != null) {
                request.proceed(key, chain);
            } else {
                // Continue without a certificate (and without remembering the
                // choice), leaving the server to decide.
                request.ignore();
            }
        });
    }
}
