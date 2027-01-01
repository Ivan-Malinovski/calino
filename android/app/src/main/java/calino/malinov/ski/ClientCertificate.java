package calino.malinov.ski;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.KeyChain;
import android.security.KeyChainException;
import android.util.Log;
import java.net.Socket;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.KeyManager;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLEngine;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509ExtendedKeyManager;
import javax.net.ssl.X509TrustManager;
import okhttp3.OkHttpClient;

/**
 * The TLS client certificate Calino presents when a server asks for one, for
 * servers behind mutual TLS (a reverse proxy or edge such as Cloudflare that
 * rejects connections without a valid client certificate).
 *
 * <p>The certificate itself stays in Android's KeyChain: the user installs it
 * once in system settings and picks it with {@link KeyChain#choosePrivateKeyAlias},
 * which also grants this app access to it. Only the alias is stored here, in
 * plain SharedPreferences rather than the webview's localStorage, because the
 * native HTTP paths and {@link HeadlessSyncWorker} need it without a page.
 *
 * <p>Every path that can reach the user's server presents it:
 *
 * <ul>
 *   <li>{@link DavHttp} (foreground DAV and background sync) via
 *       {@link #applyTo(Context, OkHttpClient)};</li>
 *   <li>CapacitorHttp, which uses {@code HttpURLConnection}, via the process-wide
 *       default set by {@link #applyToHttpsUrlConnection(Context)};</li>
 *   <li>the WebView's own requests via {@link ClientCertificateWebViewClient}.</li>
 * </ul>
 *
 * <p>With no alias chosen, none of these change anything: OkHttp keeps the
 * platform socket factory and {@code HttpURLConnection}'s default is left alone.
 */
final class ClientCertificate {

    private static final String TAG = "CalinoClientCert";
    private static final String PREFS = "calino_client_certificate";
    private static final String KEY_ALIAS = "alias";

    /** TLS state for one alias. Rebuilt on change, so no session outlives it. */
    private static final class Tls {
        final String alias;
        final SSLSocketFactory socketFactory;
        final X509TrustManager trustManager;

        Tls(String alias, SSLSocketFactory socketFactory, X509TrustManager trustManager) {
            this.alias = alias;
            this.socketFactory = socketFactory;
            this.trustManager = trustManager;
        }
    }

    private static Tls tls;
    /** HttpURLConnection's default before we replaced it; null until we do. */
    private static SSLSocketFactory platformHttpsDefault;

    private ClientCertificate() {}

    static String getAlias(Context context) {
        return prefs(context).getString(KEY_ALIAS, null);
    }

    /** Saves (or, with {@code null}, clears) the alias and re-applies it. */
    static synchronized void setAlias(Context context, String alias) {
        SharedPreferences.Editor editor = prefs(context).edit();
        if (alias == null) {
            editor.remove(KEY_ALIAS);
        } else {
            editor.putString(KEY_ALIAS, alias);
        }
        editor.commit();
        applyToHttpsUrlConnection(context);
    }

    /** {@code client} configured to present the chosen certificate, or unchanged without one. */
    static OkHttpClient applyTo(Context context, OkHttpClient client) {
        Tls current = tls(context);
        if (current == null) return client;
        return client.newBuilder().sslSocketFactory(current.socketFactory, current.trustManager).build();
    }

    /**
     * Points {@code HttpsURLConnection}'s process-wide default at the chosen
     * certificate — that is what CapacitorHttp (webcal/ICS feeds and the other
     * patched fetch/XHR calls) opens its connections with. Restores the
     * platform default when the alias is cleared, and never touches it if no
     * alias was ever set.
     */
    static synchronized void applyToHttpsUrlConnection(Context context) {
        Tls current = tls(context);
        if (current == null) {
            if (platformHttpsDefault != null) {
                HttpsURLConnection.setDefaultSSLSocketFactory(platformHttpsDefault);
            }
            return;
        }
        if (platformHttpsDefault == null) {
            platformHttpsDefault = HttpsURLConnection.getDefaultSSLSocketFactory();
        }
        HttpsURLConnection.setDefaultSSLSocketFactory(current.socketFactory);
    }

    /** KeyChain private key for {@code alias}, or null. Blocks; never call on the main thread. */
    static PrivateKey privateKey(Context context, String alias) {
        try {
            return KeyChain.getPrivateKey(context, alias);
        } catch (KeyChainException e) {
            Log.w(TAG, "No access to client certificate key \"" + alias + "\"", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return null;
    }

    /** KeyChain certificate chain for {@code alias}, or null. Blocks; never call on the main thread. */
    static X509Certificate[] certificateChain(Context context, String alias) {
        try {
            return KeyChain.getCertificateChain(context, alias);
        } catch (KeyChainException e) {
            Log.w(TAG, "No access to client certificate chain \"" + alias + "\"", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return null;
    }

    private static synchronized Tls tls(Context context) {
        String alias = getAlias(context);
        if (alias == null) return null;
        if (tls == null || !tls.alias.equals(alias)) {
            tls = createTls(context.getApplicationContext(), alias);
        }
        return tls;
    }

    private static Tls createTls(Context context, String alias) {
        try {
            // The platform default trust manager, so server validation is
            // exactly what it would be without a client certificate (including
            // network_security_config's user CAs).
            TrustManagerFactory factory = TrustManagerFactory.getInstance(
                TrustManagerFactory.getDefaultAlgorithm()
            );
            factory.init((KeyStore) null);
            X509TrustManager trustManager = null;
            for (TrustManager candidate : factory.getTrustManagers()) {
                if (candidate instanceof X509TrustManager) {
                    trustManager = (X509TrustManager) candidate;
                    break;
                }
            }
            if (trustManager == null) throw new GeneralSecurityException("No X509TrustManager");

            SSLContext sslContext = SSLContext.getInstance("TLS");
            sslContext.init(
                new KeyManager[] { new KeyChainKeyManager(context, alias) },
                new TrustManager[] { trustManager },
                null
            );
            return new Tls(alias, sslContext.getSocketFactory(), trustManager);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Could not set up client certificate TLS", e);
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * Offers the one chosen alias whenever a server requests a client
     * certificate. Key and chain are read from KeyChain at handshake time
     * rather than cached, so a certificate removed in system settings stops
     * being presented without restarting the app.
     */
    private static final class KeyChainKeyManager extends X509ExtendedKeyManager {
        private final Context context;
        private final String alias;

        KeyChainKeyManager(Context context, String alias) {
            this.context = context;
            this.alias = alias;
        }

        @Override
        public String chooseClientAlias(String[] keyType, Principal[] issuers, Socket socket) {
            return alias;
        }

        @Override
        public String chooseEngineClientAlias(String[] keyType, Principal[] issuers, SSLEngine engine) {
            return alias;
        }

        @Override
        public String[] getClientAliases(String keyType, Principal[] issuers) {
            return new String[] { alias };
        }

        @Override
        public X509Certificate[] getCertificateChain(String requested) {
            return alias.equals(requested) ? certificateChain(context, alias) : null;
        }

        @Override
        public PrivateKey getPrivateKey(String requested) {
            return alias.equals(requested) ? privateKey(context, alias) : null;
        }

        @Override
        public String[] getServerAliases(String keyType, Principal[] issuers) {
            return null;
        }

        @Override
        public String chooseServerAlias(String keyType, Principal[] issuers, Socket socket) {
            return null;
        }
    }
}
