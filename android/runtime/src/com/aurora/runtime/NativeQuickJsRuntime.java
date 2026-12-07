package com.aurora.runtime;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.os.Build;

import org.json.JSONObject;
import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.CookieHandler;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/** A minimal JNI owner for one isolated QuickJS-NG runtime/context. */
public final class NativeQuickJsRuntime implements AutoCloseable {
    public static final long DEFAULT_MEMORY_LIMIT_BYTES = 32L * 1024L * 1024L;
    public static final long DEFAULT_STACK_LIMIT_BYTES = 512L * 1024L;
    public static final long DEFAULT_TIME_BUDGET_MS = 250L;
    public interface HostScheduler {
        void requestFrame(int id);
        void cancelFrame(int id);
        void scheduleTimer(int id, long delayMs, boolean repeat);
        void cancelTimer(int id);
    }

    private static final ConcurrentMap<Long, HostScheduler> HOST_SCHEDULERS = new ConcurrentHashMap<>();
    private static final int NETWORK_CONNECT_TIMEOUT_MS = 10_000;
    private static final int NETWORK_READ_TIMEOUT_MS = 15_000;
    private static final int NETWORK_TOTAL_TIMEOUT_MS = 30_000;
    private static final int MAX_NETWORK_REDIRECTS = 8;
    private static final int MAX_NETWORK_BODY_BYTES = 4 * 1024 * 1024;
    private static final long MAX_DECODED_IMAGE_PIXELS = 1_250_000L;
    private static final int MAX_IMAGE_CACHE_BYTES = 6 * 1024 * 1024;
    private static final int MAX_TEXT_REQUEST_CHARS = 16 * 1024;
    private static final int MAX_TEXT_RUN_CHARS = 4_096;
    private static final int MAX_TEXT_CACHE_ENTRIES = 512;
    private static final int MAX_TEXT_CACHE_CHARS = 128 * 1024;
    private static final Map<String, StoredImage> IMAGES_BY_ID = new LinkedHashMap<>(16, 0.75f, true);
    private static final Map<String, String> IMAGE_IDS_BY_URL = new HashMap<>();
    private static final Map<String, String> TEXT_METRICS_CACHE = new LinkedHashMap<>(32, 0.75f, true);
    private static final ThreadLocal<Integer> TEXT_MEASURE_CALLS = new ThreadLocal<Integer>() {
        @Override protected Integer initialValue() { return 0; }
    };
    private static final ThreadLocal<Integer> TEXT_PAINT_MEASUREMENTS = new ThreadLocal<Integer>() {
        @Override protected Integer initialValue() { return 0; }
    };
    private static int imageCacheBytes;
    private static int textMetricsCacheChars;

    private static final class StoredImage {
        final String url;
        final Bitmap bitmap;
        final int naturalWidth;
        final int naturalHeight;

        StoredImage(String url, Bitmap bitmap, int naturalWidth, int naturalHeight) {
            this.url = url;
            this.bitmap = bitmap;
            this.naturalWidth = naturalWidth;
            this.naturalHeight = naturalHeight;
        }
    }

    static {
        System.loadLibrary("aurora_qjs_jni");
    }

    private final Thread ownerThread;
    private long handle;

    public NativeQuickJsRuntime() {
        this(DEFAULT_MEMORY_LIMIT_BYTES, DEFAULT_STACK_LIMIT_BYTES);
    }

    public NativeQuickJsRuntime(long memoryLimitBytes, long stackLimitBytes) {
        if (memoryLimitBytes <= 0 || stackLimitBytes <= 0) {
            throw new IllegalArgumentException("Memory and stack limits must be positive");
        }
        ownerThread = Thread.currentThread();
        handle = nativeCreate(memoryLimitBytes, stackLimitBytes);
        if (handle == 0) throw new IllegalStateException("Native QuickJS runtime creation failed");
    }

    public String evaluate(String source, String filename, long timeBudgetMs) {
        requireOwnerAndOpen();
        if (source == null) throw new NullPointerException("source");
        return nativeEvaluate(handle, source, filename == null ? "<page>" : filename, timeBudgetMs, false);
    }

    /** Evaluates source and drains QuickJS jobs until its returned Promise settles. */
    public String evaluateAwaitingPromise(String source, String filename, long timeBudgetMs) {
        requireOwnerAndOpen();
        if (source == null) throw new NullPointerException("source");
        return nativeEvaluate(handle, source, filename == null ? "<page>" : filename, timeBudgetMs, true);
    }

    public String evaluate(String source) {
        return evaluate(source, "<page>", DEFAULT_TIME_BUDGET_MS);
    }

    public void setHostScheduler(HostScheduler scheduler) {
        requireOwnerAndOpen();
        if (scheduler == null) HOST_SCHEDULERS.remove(handle);
        else HOST_SCHEDULERS.put(handle, scheduler);
    }

    /** Returns QuickJS-NG's current allocator usage for diagnostics on this owner thread. */
    public String memoryUsage() {
        requireOwnerAndOpen();
        return nativeMemoryUsage(handle);
    }

    /** Number of bounded Java Paint measurements reached from JNI on this owner thread. */
    public int textMeasurementBridgeCallsForTesting() {
        requireOwnerAndOpen();
        return TEXT_MEASURE_CALLS.get();
    }

    /** Number of valid requests that reached Paint and produced a result on this owner thread. */
    public int successfulPaintMeasurementsForTesting() {
        requireOwnerAndOpen();
        return TEXT_PAINT_MEASUREMENTS.get();
    }

    /**
     * Measures one validated JSON request synchronously from QuickJS. Results
     * use a small process-wide LRU; no page-controlled font files are loaded.
     */
    private static synchronized String measureTextMetrics(String requestJson) {
        int calls = TEXT_MEASURE_CALLS.get();
        if (calls < Integer.MAX_VALUE) TEXT_MEASURE_CALLS.set(calls + 1);
        if (requestJson == null || requestJson.length() > MAX_TEXT_REQUEST_CHARS) return null;
        String cached = TEXT_METRICS_CACHE.get(requestJson);
        if (cached != null) return cached;

        try {
            JSONObject request = new JSONObject(requestJson);
            String kind = request.optString("kind", "");
            String text = request.optString("text", "");
            String rawFamily = request.optString("family", "sans-serif");
            double rawSize = request.optDouble("size", Double.NaN);
            double rawWeight = request.optDouble("weight", Double.NaN);
            double rawLetterSpacing = request.optDouble("letterSpacing", 0.0);
            String fontStyle = request.optString("style", "normal");
            String fontStretch = request.optString("fontStretch", "normal");
            boolean tabular = request.optBoolean("tabular", false);
            if (!("font".equals(kind) || "measure".equals(kind))
                    || text.length() > MAX_TEXT_RUN_CHARS
                    || rawFamily.length() > 512
                    || Double.isNaN(rawSize) || Double.isInfinite(rawSize) || rawSize < 0 || rawSize > 512
                    || Double.isNaN(rawWeight) || Double.isInfinite(rawWeight) || rawWeight < 100 || rawWeight > 900
                    || Double.isNaN(rawLetterSpacing) || Double.isInfinite(rawLetterSpacing)
                    || Math.abs(rawLetterSpacing) > Math.max(1, rawSize * 8)) {
                return null;
            }
            float size = (float) rawSize;
            int weight = (int) Math.round(rawWeight);
            Paint paint = createTextPaint(rawFamily, size, weight, fontStyle, fontStretch,
                    "font".equals(kind) ? 0f : (float) rawLetterSpacing);
            JSONObject result = new JSONObject();
            if ("measure".equals(kind)) {
                float width = paint.measureText(text);
                if (Float.isNaN(width) || Float.isInfinite(width)) return null;
                result.put("width", Math.max(0, width));
            } else {
                Paint.FontMetrics metrics = paint.getFontMetrics();
                Rect xBounds = new Rect();
                paint.getTextBounds("x", 0, 1, xBounds);
                Paint digitPaint = createTextPaint(rawFamily, size, weight, fontStyle, fontStretch, 0f);
                float[] digitWidths = new float[10];
                float tabularAdvance = 0f;
                for (int digit = 0; digit < 10; digit++) {
                    digitWidths[digit] = digitPaint.measureText(String.valueOf((char) ('0' + digit)));
                    tabularAdvance = Math.max(tabularAdvance, digitWidths[digit]);
                }
                result.put("ascent", Math.max(0f, -metrics.ascent));
                result.put("descent", Math.max(0f, metrics.descent));
                result.put("lineHeight", Math.max(0f, metrics.bottom - metrics.top));
                result.put("xHeight", Math.max(0f, -xBounds.top));
                result.put("tabularDigitAdvance", Math.max(0f, tabularAdvance));
                JSONArray digits = new JSONArray();
                for (float digitWidth : digitWidths) digits.put(Math.max(0f, digitWidth));
                result.put("digitWidths", digits);
            }
            String serialized = result.toString();
            int successfulMeasurements = TEXT_PAINT_MEASUREMENTS.get();
            if (successfulMeasurements < Integer.MAX_VALUE) {
                TEXT_PAINT_MEASUREMENTS.set(successfulMeasurements + 1);
            }
            if (requestJson.length() + serialized.length() <= MAX_TEXT_CACHE_CHARS) {
                TEXT_METRICS_CACHE.put(requestJson, serialized);
                textMetricsCacheChars += requestJson.length() + serialized.length();
                while (TEXT_METRICS_CACHE.size() > MAX_TEXT_CACHE_ENTRIES
                        || textMetricsCacheChars > MAX_TEXT_CACHE_CHARS) {
                    Iterator<Map.Entry<String, String>> iterator = TEXT_METRICS_CACHE.entrySet().iterator();
                    if (!iterator.hasNext()) break;
                    Map.Entry<String, String> eldest = iterator.next();
                    textMetricsCacheChars -= eldest.getKey().length() + eldest.getValue().length();
                    iterator.remove();
                }
            }
            return serialized;
        } catch (Exception ignored) {
            return null;
        }
    }

    private static Paint createTextPaint(String rawFamily, float size, int weight,
                                         String fontStyle, String fontStretch,
                                         float letterSpacingPx) {
        String family = firstFontFamily(rawFamily);
        if ("system-ui".equalsIgnoreCase(family) || "ui-sans-serif".equalsIgnoreCase(family)
                || "sans-serif-ui".equalsIgnoreCase(family)) family = "sans-serif";
        else if ("ui-serif".equalsIgnoreCase(family)) family = "serif";
        else if ("ui-monospace".equalsIgnoreCase(family)) family = "monospace";
        boolean italic = "italic".equalsIgnoreCase(fontStyle) || "oblique".equalsIgnoreCase(fontStyle);
        Typeface base = Typeface.create(family, Typeface.NORMAL);
        Typeface typeface;
        if (Build.VERSION.SDK_INT >= 28) {
            typeface = Typeface.create(base, weight, italic);
        } else {
            int styleBits = (weight >= 600 ? Typeface.BOLD : Typeface.NORMAL)
                    | (italic ? Typeface.ITALIC : Typeface.NORMAL);
            typeface = Typeface.create(base, styleBits);
        }
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        paint.setTypeface(typeface);
        paint.setTextSize(size);
        float stretch = textScaleX(fontStretch);
        paint.setTextScaleX(stretch);
        if (size > 0f) paint.setLetterSpacing(letterSpacingPx / size);
        return paint;
    }

    private static String firstFontFamily(String rawFamily) {
        String family = rawFamily == null ? "" : rawFamily.trim();
        if (family.isEmpty()) return "sans-serif";
        char quote = family.charAt(0);
        if (quote == '\'' || quote == '"') {
            int end = family.indexOf(quote, 1);
            if (end > 1) family = family.substring(1, end);
        } else {
            int comma = family.indexOf(',');
            if (comma >= 0) family = family.substring(0, comma).trim();
        }
        return family.isEmpty() ? "sans-serif" : family;
    }

    private static float textScaleX(String value) {
        if (value == null) return 1f;
        switch (value.toLowerCase(Locale.ROOT)) {
            case "ultra-condensed": return 0.5f;
            case "extra-condensed": return 0.625f;
            case "condensed": return 0.75f;
            case "semi-condensed": return 0.875f;
            case "normal": return 1f;
            case "semi-expanded": return 1.125f;
            case "expanded": return 1.25f;
            case "extra-expanded": return 1.5f;
            case "ultra-expanded": return 2f;
            default:
                if (!value.endsWith("%")) return 1f;
                try {
                    float percentage = Float.parseFloat(value.substring(0, value.length() - 1).trim());
                    return !Float.isNaN(percentage) && !Float.isInfinite(percentage)
                            ? Math.max(0.5f, Math.min(2f, percentage / 100f)) : 1f;
                } catch (NumberFormatException ignored) {
                    return 1f;
                }
        }
    }

    /**
     * Performs a constrained, cookie-free GET for Aurora's privileged engine
     * resources. It is called only through the native engine bridge.
     */
    private static String requestResource(String rawUrl, String destination, String method) throws Exception {
        if (!"GET".equalsIgnoreCase(method)) {
            throw new IOException("Android resource bridge supports GET only");
        }
        if (!isSupportedDestination(destination)) {
            throw new IOException("Unsupported Android resource destination");
        }
        if (CookieHandler.getDefault() != null) {
            throw new IOException("Global cookie handling is disabled for Aurora resource requests");
        }

        URI initialUri = normalizeHttpUri(rawUrl);
        if ("image".equals(destination)) {
            String cached = cachedImageDescriptor(initialUri.toASCIIString());
            if (cached != null) {
                JSONObject response = new JSONObject();
                response.put("status", HttpURLConnection.HTTP_OK);
                response.put("statusText", "OK");
                response.put("url", initialUri.toASCIIString());
                response.put("redirected", false);
                response.put("type", "basic");
                JSONObject headers = new JSONObject();
                headers.put("content-type", "application/x-aurora-image-reference");
                response.put("headers", headers);
                response.put("body", cached);
                return response.toString();
            }
        }
        boolean secureChain = "https".equalsIgnoreCase(initialUri.getScheme());
        URI currentUri = initialUri;
        boolean redirected = false;
        long deadlineNanos = System.nanoTime() + NETWORK_TOTAL_TIMEOUT_MS * 1_000_000L;

        for (int redirectCount = 0; ; redirectCount++) {
            int remainingTimeout = remainingTimeoutMillis(deadlineNanos);
            URL currentUrl = currentUri.toURL();
            HttpURLConnection connection = (HttpURLConnection) currentUrl.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(Math.min(NETWORK_CONNECT_TIMEOUT_MS, remainingTimeout));
            connection.setReadTimeout(Math.min(NETWORK_READ_TIMEOUT_MS, remainingTimeout));
            connection.setRequestMethod("GET");
            connection.setUseCaches(false);
            connection.setAllowUserInteraction(false);
            connection.setRequestProperty("Accept-Encoding", "identity");
            connection.setRequestProperty("Cookie", "");
            connection.setRequestProperty("Cookie2", "");

            final int status;
            try {
                status = connection.getResponseCode();
            } catch (IOException error) {
                connection.disconnect();
                throw error;
            }

            if (isRedirect(status)) {
                String location = connection.getHeaderField("Location");
                if (location != null && !location.trim().isEmpty()) {
                    if (redirectCount >= MAX_NETWORK_REDIRECTS) {
                        connection.disconnect();
                        throw new IOException("Android resource request exceeded the redirect limit");
                    }
                    URI nextUri;
                    try {
                        nextUri = normalizeHttpUri(currentUri.resolve(new URI(location.trim())).toString());
                    } catch (Exception error) {
                        connection.disconnect();
                        throw new IOException("Android resource request received an invalid redirect", error);
                    }
                    if (secureChain && "http".equalsIgnoreCase(nextUri.getScheme())) {
                        connection.disconnect();
                        throw new IOException("HTTPS to HTTP redirects are blocked");
                    }
                    if ("https".equalsIgnoreCase(nextUri.getScheme())) secureChain = true;
                    currentUri = nextUri;
                    redirected = true;
                    connection.disconnect();
                    continue;
                }
            }

            try {
                byte[] body = readBoundedBody(connection, status, deadlineNanos);
                JSONObject headers = normalizedHeaders(connection.getHeaderFields());
                String contentType = connection.getContentType();
                String responseBody = "image".equals(destination)
                        ? (status >= 200 && status < 300
                            ? storeRasterImage(initialUri.toASCIIString(), body, contentType) : "")
                        : decodeBody(body, contentType);
                JSONObject response = new JSONObject();
                response.put("status", status);
                response.put("statusText", emptyIfNull(connection.getResponseMessage()));
                response.put("url", currentUri.toASCIIString());
                response.put("redirected", redirected);
                response.put("type", "basic");
                response.put("headers", headers);
                response.put("body", responseBody);
                return response.toString();
            } finally {
                connection.disconnect();
            }
        }
    }

    /** Returns the bounded decoded bitmap referenced by an Aurora display-list command. */
    public static synchronized Bitmap imageBitmap(String imageId) {
        StoredImage image = IMAGES_BY_ID.get(imageId);
        return image == null ? null : image.bitmap;
    }

    private static synchronized String cachedImageDescriptor(String url) throws Exception {
        String imageId = IMAGE_IDS_BY_URL.get(url);
        StoredImage image = imageId == null ? null : IMAGES_BY_ID.get(imageId);
        return image == null ? null : imageDescriptor(imageId, image);
    }

    private static synchronized String storeRasterImage(String url, byte[] encoded, String contentType) throws Exception {
        if (contentType != null && contentType.toLowerCase(Locale.ROOT).contains("svg")) {
            throw new IOException("Raster image decoder does not accept SVG documents");
        }
        String existingId = IMAGE_IDS_BY_URL.get(url);
        StoredImage existing = existingId == null ? null : IMAGES_BY_ID.get(existingId);
        if (existing != null) return imageDescriptor(existingId, existing);

        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(encoded, 0, encoded.length, bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0
                || bounds.outWidth > 32_768 || bounds.outHeight > 32_768) {
            throw new IOException("Image dimensions are invalid or exceed 32768 pixels");
        }
        int sampleSize = 1;
        while (((long) Math.ceil(bounds.outWidth / (double) sampleSize)
                * (long) Math.ceil(bounds.outHeight / (double) sampleSize)) > MAX_DECODED_IMAGE_PIXELS) {
            if (sampleSize > 16_384) throw new IOException("Image dimensions exceed the decode budget");
            sampleSize *= 2;
        }
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = sampleSize;
        options.inScaled = false;
        Bitmap bitmap = BitmapFactory.decodeByteArray(encoded, 0, encoded.length, options);
        if (bitmap == null) throw new IOException("Android could not decode the raster image");
        int byteCount = bitmap.getByteCount();
        if (byteCount <= 0 || byteCount > MAX_IMAGE_CACHE_BYTES) {
            bitmap.recycle();
            throw new IOException("Decoded image exceeds the 6 MiB Android image cache");
        }

        String imageId = sha256(url);
        while (!IMAGES_BY_ID.isEmpty() && imageCacheBytes + byteCount > MAX_IMAGE_CACHE_BYTES) {
            Iterator<Map.Entry<String, StoredImage>> iterator = IMAGES_BY_ID.entrySet().iterator();
            Map.Entry<String, StoredImage> eldest = iterator.next();
            StoredImage removed = eldest.getValue();
            iterator.remove();
            if (eldest.getKey().equals(IMAGE_IDS_BY_URL.get(removed.url))) {
                IMAGE_IDS_BY_URL.remove(removed.url);
            }
            imageCacheBytes -= removed.bitmap.getByteCount();
        }
        StoredImage stored = new StoredImage(url, bitmap, bounds.outWidth, bounds.outHeight);
        IMAGES_BY_ID.put(imageId, stored);
        IMAGE_IDS_BY_URL.put(url, imageId);
        imageCacheBytes += byteCount;
        return imageDescriptor(imageId, stored);
    }

    private static String imageDescriptor(String imageId, StoredImage image) throws Exception {
        JSONObject descriptor = new JSONObject();
        descriptor.put("id", imageId);
        descriptor.put("width", image.naturalWidth);
        descriptor.put("height", image.naturalHeight);
        return descriptor.toString();
    }

    private static String sha256(String value) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        StringBuilder hex = new StringBuilder(digest.length * 2);
        for (byte item : digest) hex.append(String.format(Locale.ROOT, "%02x", item & 0xff));
        return hex.toString();
    }

    private static boolean isSupportedDestination(String destination) {
        return "document".equals(destination)
                || "script".equals(destination)
                || "stylesheet".equals(destination)
                || "svg".equals(destination)
                || "image".equals(destination)
                || "font".equals(destination)
                || "other".equals(destination);
    }

    private static boolean isRedirect(int status) {
        return status == HttpURLConnection.HTTP_MOVED_PERM
                || status == HttpURLConnection.HTTP_MOVED_TEMP
                || status == HttpURLConnection.HTTP_SEE_OTHER
                || status == 307
                || status == 308;
    }

    private static URI normalizeHttpUri(String rawUrl) throws Exception {
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            throw new IOException("Android resource request URL is empty");
        }
        URI uri = new URI(rawUrl.trim()).normalize();
        String scheme = uri.getScheme();
        if (!uri.isAbsolute() || scheme == null
                || !("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
                || uri.getHost() == null || uri.getHost().isEmpty()
                || uri.getRawUserInfo() != null) {
            throw new IOException("Only absolute HTTP(S) URLs without user-info are supported");
        }
        String normalized = uri.toASCIIString();
        int fragmentStart = normalized.indexOf('#');
        if (fragmentStart >= 0) normalized = normalized.substring(0, fragmentStart);
        return new URI(normalized);
    }

    private static int remainingTimeoutMillis(long deadlineNanos) throws IOException {
        long remainingNanos = deadlineNanos - System.nanoTime();
        if (remainingNanos <= 0) throw new IOException("Android resource request timed out");
        long remainingMillis = (remainingNanos + 999_999L) / 1_000_000L;
        return (int) Math.max(1L, Math.min(Integer.MAX_VALUE, remainingMillis));
    }

    private static byte[] readBoundedBody(HttpURLConnection connection, int status,
                                          long deadlineNanos) throws IOException {
        InputStream stream = status >= HttpURLConnection.HTTP_BAD_REQUEST
                ? connection.getErrorStream() : connection.getInputStream();
        if (stream == null) return new byte[0];
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int total = 0;
            int count;
            while (true) {
                int remainingTimeout = remainingTimeoutMillis(deadlineNanos);
                connection.setReadTimeout(Math.min(NETWORK_READ_TIMEOUT_MS, remainingTimeout));
                count = input.read(buffer);
                if (count == -1) break;
                total += count;
                if (total > MAX_NETWORK_BODY_BYTES) {
                    throw new IOException("Android resource response exceeds 4 MiB");
                }
                output.write(buffer, 0, count);
            }
            return output.toByteArray();
        }
    }

    private static JSONObject normalizedHeaders(Map<String, List<String>> source) throws Exception {
        JSONObject headers = new JSONObject();
        for (Map.Entry<String, List<String>> header : source.entrySet()) {
            String name = header.getKey();
            if (name == null || name.trim().isEmpty()) continue;
            String lowerName = name.toLowerCase(Locale.ROOT);
            if ("set-cookie".equals(lowerName) || "set-cookie2".equals(lowerName)) continue;
            List<String> values = header.getValue();
            if (values == null || values.isEmpty()) continue;
            StringBuilder value = new StringBuilder();
            for (String item : values) {
                if (item == null) continue;
                if (value.length() > 0) value.append(", ");
                value.append(item);
            }
            headers.put(lowerName, value.toString());
        }
        return headers;
    }

    private static String decodeBody(byte[] body, String contentType) {
        Charset charset = StandardCharsets.UTF_8;
        if (contentType != null) {
            java.util.regex.Matcher matcher = java.util.regex.Pattern.compile(
                    "(?i)(?:^|;)\\s*charset\\s*=\\s*[\"']?([^;\\s\"']+)")
                    .matcher(contentType);
            if (matcher.find()) {
                try {
                    charset = Charset.forName(matcher.group(1));
                } catch (Exception ignored) {
                    charset = StandardCharsets.UTF_8;
                }
            }
        }
        return new String(body, charset);
    }

    private static String emptyIfNull(String value) {
        return value == null ? "" : value;
    }

    @Override
    public void close() {
        requireOwnerThread();
        if (handle == 0) return;
        HOST_SCHEDULERS.remove(handle);
        nativeDestroy(handle);
        handle = 0;
    }

    private static void requestFrameFromNative(long runtimeHandle, int id) {
        HostScheduler scheduler = HOST_SCHEDULERS.get(runtimeHandle);
        if (scheduler != null) scheduler.requestFrame(id);
    }

    private static void cancelFrameFromNative(long runtimeHandle, int id) {
        HostScheduler scheduler = HOST_SCHEDULERS.get(runtimeHandle);
        if (scheduler != null) scheduler.cancelFrame(id);
    }

    private static void scheduleTimerFromNative(long runtimeHandle, int id, long delayMs, boolean repeat) {
        HostScheduler scheduler = HOST_SCHEDULERS.get(runtimeHandle);
        if (scheduler != null) scheduler.scheduleTimer(id, delayMs, repeat);
    }

    private static void cancelTimerFromNative(long runtimeHandle, int id) {
        HostScheduler scheduler = HOST_SCHEDULERS.get(runtimeHandle);
        if (scheduler != null) scheduler.cancelTimer(id);
    }

    private void requireOwnerAndOpen() {
        requireOwnerThread();
        if (handle == 0) throw new IllegalStateException("QuickJS runtime is closed");
    }

    private void requireOwnerThread() {
        if (Thread.currentThread() != ownerThread) {
            throw new IllegalStateException("QuickJS runtime must stay on its creating thread");
        }
    }

    private static native long nativeCreate(long memoryLimitBytes, long stackLimitBytes);
    private static native String nativeEvaluate(long handle, String source, String filename, long timeBudgetMs, boolean awaitPromise);
    private static native String nativeMemoryUsage(long handle);
    private static native void nativeDestroy(long handle);
}
