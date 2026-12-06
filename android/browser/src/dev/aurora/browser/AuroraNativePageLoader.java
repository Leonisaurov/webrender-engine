package dev.aurora.browser;

import android.content.Context;
import android.net.Uri;

import com.aurora.runtime.NativeQuickJsRuntime;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** Loads bundled Aurora JavaScript and a local HTML page on one confined QuickJS thread. */
final class AuroraNativePageLoader implements AutoCloseable {
    interface Callback {
        void onDisplayList(DisplayList displayList);
        void onError(String message);
        default void onNavigationRequested(String address) {}
    }

    private static final long EVALUATION_BUDGET_MS = 40_000;
    private static final int MAX_ASSET_BYTES = 4 * 1024 * 1024;
    private final Context appContext;
    private final ExecutorService runtimeThread = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "aurora-quickjs");
        thread.setDaemon(true);
        return thread;
    });
    private final AtomicBoolean closed = new AtomicBoolean(false);
    private NativeQuickJsRuntime runtime;

    AuroraNativePageLoader(Context context) {
        appContext = context.getApplicationContext();
    }

    void loadBundledFixture(float widthCssPx, float heightCssPx, Callback callback) {
        loadPage(null, widthCssPx, heightCssPx, "https://aurora.local/", true, callback);
    }

    void loadAddress(String address, float widthCssPx, float heightCssPx, Callback callback) {
        if (!isSafeHttpAddress(address)) {
            callback.onError("Only valid HTTP or HTTPS addresses without user-info are supported.");
            return;
        }
        loadPage(null, widthCssPx, heightCssPx, address, false, callback);
    }

    private void loadPage(String html, float widthCssPx, float heightCssPx, String url,
                          boolean bundledFixture, Callback callback) {
        if (closed.get()) {
            callback.onError("Aurora bridge is closed");
            return;
        }
        runtimeThread.execute(() -> {
            if (closed.get()) return;
            try {
                ensureRuntimeLoaded();
                String pageHtml = bundledFixture ? readAsset("fixtures/hello.html") : html;
                String htmlArgument = pageHtml == null ? "null" : JSONObject.quote(pageHtml);
                String expression = "AuroraAndroid.load(" + htmlArgument + ","
                        + finiteJsNumber(widthCssPx) + "," + finiteJsNumber(heightCssPx) + ","
                        + JSONObject.quote(url) + ")";
                String json = runtime.evaluateAwaitingPromise(expression, "load.html.js", EVALUATION_BUDGET_MS);
                if (json == null || !json.trim().startsWith("[")) {
                    throw new IllegalStateException("Aurora returned no JSON display-list array");
                }
                callback.onDisplayList(DisplayList.parse(json));
            } catch (Exception | LinkageError error) {
                callback.onError(error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage());
            }
        });
    }

    void scrollAt(float x, float y, float deltaX, float deltaY, Callback callback) {
        evaluateInput("AuroraAndroid.scrollAt(" + finiteJsCoordinate(x) + ","
                + finiteJsCoordinate(y) + "," + finiteJsCoordinate(deltaX) + ","
                + finiteJsCoordinate(deltaY) + ")", "android-scroll.js", false, callback);
    }

    void tapAt(float x, float y, Callback callback) {
        evaluateInput("AuroraAndroid.tapAt(" + finiteJsCoordinate(x) + ","
                + finiteJsCoordinate(y) + ")", "android-tap.js", true, callback);
    }

    private void evaluateInput(String expression, String filename, boolean includesNavigation,
                              Callback callback) {
        if (closed.get()) {
            callback.onError("Aurora bridge is closed");
            return;
        }
        runtimeThread.execute(() -> {
            if (closed.get()) return;
            try {
                if (runtime == null) throw new IllegalStateException("No Aurora page is loaded");
                String result = runtime.evaluate(expression, filename, EVALUATION_BUDGET_MS);
                if (includesNavigation) {
                    JSONObject response = new JSONObject(result);
                    Object navigation = response.opt("navigation");
                    if (navigation instanceof String && !((String) navigation).isEmpty()) {
                        callback.onNavigationRequested((String) navigation);
                        return;
                    }
                    Object commands = response.opt("displayList");
                    if (!(commands instanceof org.json.JSONArray)) {
                        throw new IllegalStateException("Aurora tap returned no display-list array");
                    }
                    callback.onDisplayList(DisplayList.parse(commands.toString()));
                    return;
                }
                if (result == null || !result.trim().startsWith("[")) {
                    throw new IllegalStateException("Aurora input returned no JSON display-list array");
                }
                callback.onDisplayList(DisplayList.parse(result));
            } catch (Exception | LinkageError error) {
                callback.onError(error.getMessage() == null
                        ? error.getClass().getSimpleName() : error.getMessage());
            }
        });
    }

    private static boolean isSafeHttpAddress(String address) {
        if (address == null) return false;
        Uri uri = Uri.parse(address);
        String scheme = uri.getScheme();
        return scheme != null && ("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme))
                && uri.getHost() != null
                && !uri.getHost().isEmpty()
                && uri.getUserInfo() == null;
    }

    private void ensureRuntimeLoaded() throws IOException {
        if (runtime != null) return;
        String bundle = readAsset("aurora-engine.js");
        runtime = new NativeQuickJsRuntime();
        runtime.evaluate(bundle, "aurora-engine.js", EVALUATION_BUDGET_MS);
        String ready = runtime.evaluate(
                "typeof AuroraAndroid === 'object' && typeof AuroraAndroid.load === 'function' ? 'ready' : 'missing'",
                "aurora-bridge-check.js", EVALUATION_BUDGET_MS);
        if (!"ready".equals(ready)) {
            throw new IllegalStateException("AuroraAndroid.load is missing from the engine bundle");
        }
        String nativeBridgeVisibility = runtime.evaluate(
                "typeof __auroraNativeResourceRequest", "aurora-native-bridge-check.js", EVALUATION_BUDGET_MS);
        if (!"undefined".equals(nativeBridgeVisibility)) {
            throw new IllegalStateException("Android native resource bridge leaked into the engine global scope");
        }
    }

    private String readAsset(String name) throws IOException {
        try (InputStream input = appContext.getAssets().open(name);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int total = 0;
            int count;
            while ((count = input.read(buffer)) != -1) {
                total += count;
                if (total > MAX_ASSET_BYTES) throw new IOException("Asset is too large: " + name);
                output.write(buffer, 0, count);
            }
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String finiteJsNumber(float value) {
        if (Float.isNaN(value) || Float.isInfinite(value) || value <= 0) {
            throw new IllegalArgumentException("Aurora viewport must be a positive finite size");
        }
        return Float.toString(value);
    }

    private static String finiteJsCoordinate(float value) {
        if (Float.isNaN(value) || Float.isInfinite(value) || Math.abs(value) > 1_000_000f) {
            throw new IllegalArgumentException("Aurora input coordinate is out of range");
        }
        return Float.toString(value);
    }

    @Override
    public void close() {
        if (!closed.compareAndSet(false, true)) return;
        runtimeThread.execute(() -> {
            if (runtime != null) {
                try {
                    runtime.evaluate("AuroraAndroid.close()", "close-page.js", EVALUATION_BUDGET_MS);
                } catch (RuntimeException | LinkageError ignored) {
                    // Closing the QuickJS owner still releases the runtime if the page failed.
                } finally {
                    runtime.close();
                    runtime = null;
                }
            }
        });
        runtimeThread.shutdown();
    }
}
