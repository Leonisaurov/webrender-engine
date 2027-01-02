package com.aurora.runtime;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Base64;

import org.json.JSONObject;
import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.CookieHandler;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CoderResult;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

/** A minimal JNI owner for one isolated QuickJS-NG runtime/context. */
public final class NativeQuickJsRuntime implements AutoCloseable {
    public static final long DEFAULT_MEMORY_LIMIT_BYTES = 32L * 1024L * 1024L;
    public static final long DEFAULT_STACK_LIMIT_BYTES = 512L * 1024L;
    public static final long DEFAULT_TIME_BUDGET_MS = 250L;
    public static final long DEFAULT_GUEST_MEMORY_LIMIT_BYTES = 16L * 1024L * 1024L;
    public static final long DEFAULT_GUEST_STACK_LIMIT_BYTES = 512L * 1024L;
    public static final long DEFAULT_GUEST_TIME_BUDGET_MS = 250L;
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
    private static final int MAX_PAGE_FETCH_BODY_BYTES = 512 * 1024;
    private static final int MAX_PAGE_MODULE_SOURCE_BYTES = 256 * 1024;
    private static final int MAX_PAGE_MODULE_TIMEOUT_MS = 2_000;
    private static final int MAX_STYLESHEET_BODY_BYTES = 512 * 1024;
    private static final int MAX_LOCAL_STORAGE_ENTRIES = 4096;
    private static final int MAX_LOCAL_STORAGE_CHARS = 5 * 1024 * 1024;
    private static final int MAX_LOCAL_STORAGE_KEY_CHARS = 8192;
    private static final int MAX_LOCAL_STORAGE_VALUE_CHARS = 8 * 1024;
    private static final int MAX_LOCAL_STORAGE_LOAD_CHARS = 48 * 1024;
    private static final int MAX_PAGE_FETCH_OPTIONS_CHARS = (MAX_PAGE_FETCH_BODY_BYTES * 6) + (16 * 1024);
    private static final long MAX_DECODED_IMAGE_PIXELS = 1_250_000L;
    private static final int MAX_IMAGE_CACHE_BYTES = 6 * 1024 * 1024;
    private static final int MAX_WEB_FONT_BYTES = 512 * 1024;
    private static final int MAX_WEB_FONT_CACHE_BYTES = 6 * 1024 * 1024;
    private static final int MAX_WEB_FONT_CACHE_ENTRIES = 16;
    private static final int MAX_CRYPTO_RANDOM_BYTES = 24_576;
    private static final int MAX_CRYPTO_DIGEST_BYTES = 512 * 1024;
    private static final int MAX_CRYPTO_DIGEST_BASE64_CHARS = 699_052;
    private static final int MAX_TEXT_DECODER_CHUNK_BYTES = 8_190;
    private static final int MAX_ACTIVE_TEXT_DECODERS = 64;
    private static final int MAX_TEXT_REQUEST_CHARS = 16 * 1024;
    private static final int MAX_TEXT_RUN_CHARS = 4_096;
    private static final int MAX_TEXT_CACHE_ENTRIES = 512;
    private static final int MAX_TEXT_CACHE_CHARS = 128 * 1024;
    private static final AtomicLong NEXT_PAGE_REQUEST_ID = new AtomicLong(1);
    private static final Map<Integer, AndroidTextDecoderState> ACTIVE_TEXT_DECODERS = new HashMap<>();
    private static final SecureRandom CRYPTO_RANDOM = new SecureRandom();
    private static final ConcurrentMap<Long, PageResourceRequest> PAGE_RESOURCE_REQUESTS = new ConcurrentHashMap<>();
    private static final AtomicLong PAGE_RESOURCE_GLOBAL_CAPACITY_REJECTIONS = new AtomicLong();
    private static final AtomicLong PAGE_RESOURCE_RUNTIME_CAPACITY_REJECTIONS = new AtomicLong();
    private static final AtomicLong PAGE_RESOURCE_EXECUTOR_REJECTIONS = new AtomicLong();
    private static final ThreadPoolExecutor PAGE_RESOURCE_EXECUTOR = new ThreadPoolExecutor(
            2, 2, 0L, TimeUnit.MILLISECONDS, new ArrayBlockingQueue<Runnable>(4), new ThreadFactory() {
        @Override public Thread newThread(Runnable runnable) {
            Thread thread = new Thread(runnable, "aurora-page-fetch");
            thread.setDaemon(true);
            return thread;
        }
    }, new ThreadPoolExecutor.AbortPolicy());
    private static final Map<String, StoredImage> IMAGES_BY_ID = new LinkedHashMap<>(16, 0.75f, true);
    private static final Map<String, String> IMAGE_IDS_BY_URL = new HashMap<>();
    private static final Map<String, StoredWebFont> WEB_FONTS = new LinkedHashMap<>(16, 0.75f, true);
    private static final Map<String, String> TEXT_METRICS_CACHE = new LinkedHashMap<>(32, 0.75f, true);
    private static final ThreadLocal<Integer> TEXT_MEASURE_CALLS = new ThreadLocal<Integer>() {
        @Override protected Integer initialValue() { return 0; }
    };
    private static final ThreadLocal<Integer> TEXT_PAINT_MEASUREMENTS = new ThreadLocal<Integer>() {
        @Override protected Integer initialValue() { return 0; }
    };
    private static int imageCacheBytes;
    private static int webFontCacheBytes;
    private static int textMetricsCacheChars;
    private static File webFontCacheDirectory;
    private static volatile Context localStorageContext;

    private static final class AndroidTextDecoderState {
        final String label;
        final boolean fatal;
        final boolean ignoreBOM;
        final CharsetDecoder decoder;
        byte[] pending = new byte[0];
        boolean atStart = true;

        AndroidTextDecoderState(String label, boolean fatal, boolean ignoreBOM) {
            this.label = label;
            this.fatal = fatal;
            this.ignoreBOM = ignoreBOM;
            Charset charset = textDecoderCharset(label);
            this.decoder = charset == null ? null : charset.newDecoder()
                    .onMalformedInput(fatal ? CodingErrorAction.REPORT : CodingErrorAction.REPLACE)
                    .onUnmappableCharacter(fatal ? CodingErrorAction.REPORT : CodingErrorAction.REPLACE)
                    .replaceWith("\uFFFD");
        }
    }

    /** Dispatches Canvas readback to the browser module without coupling the standalone JNI smoke app to it. */
    private static String readCanvasPixels(String displayListJson, double x, double y,
                                           int width, int height, double canvasWidth,
                                           double canvasHeight) {
        try {
            Class<?> surface = Class.forName("dev.aurora.browser.AuroraSurfaceView");
            java.lang.reflect.Method readback = surface.getMethod("readCanvasPixels",
                    String.class, double.class, double.class, int.class, int.class,
                    double.class, double.class);
            return (String) readback.invoke(null, displayListJson, x, y, width, height,
                    canvasWidth, canvasHeight);
        } catch (ReflectiveOperationException error) {
            throw new IllegalStateException("Android browser Canvas renderer is unavailable", error);
        }
    }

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

    private static final class StoredWebFont {
        final String family;
        final int weight;
        final boolean italic;
        final Typeface typeface;
        final File file;
        final int byteCount;

        StoredWebFont(String family, int weight, boolean italic, Typeface typeface, File file, int byteCount) {
            this.family = family;
            this.weight = weight;
            this.italic = italic;
            this.typeface = typeface;
            this.file = file;
            this.byteCount = byteCount;
        }
    }

    /** Sets the private app-cache location used by downloaded web-font files. */
    public static synchronized void setWebFontCacheDirectory(File directory) {
        if (directory == null || (!directory.exists() && !directory.mkdirs()) || !directory.isDirectory()) {
            throw new IllegalArgumentException("Aurora web-font cache directory is unavailable");
        }
        webFontCacheDirectory = directory;
    }

    /** Sets the app-private Android context used to persist localStorage by web origin. */
    public static synchronized void setLocalStorageContext(Context context) {
        if (context == null) throw new IllegalArgumentException("Aurora localStorage context is unavailable");
        localStorageContext = context.getApplicationContext();
    }

    /** Typeface used by Android Canvas when Aurora selects a downloaded @font-face family. */
    public static synchronized Typeface typefaceFor(String rawFamily, int rawWeight, boolean italic) {
        String family = normalizeFontFamily(rawFamily);
        int weight = Math.max(100, Math.min(900, rawWeight));
        StoredWebFont best = null;
        String bestKey = null;
        int bestScore = Integer.MAX_VALUE;
        for (Map.Entry<String, StoredWebFont> entry : WEB_FONTS.entrySet()) {
            StoredWebFont font = entry.getValue();
            if (!font.family.equals(family)) continue;
            int score = Math.abs(font.weight - weight) + (font.italic == italic ? 0 : 1200);
            if (score < bestScore) { best = font; bestKey = entry.getKey(); bestScore = score; }
        }
        if (best == null) return null;
        WEB_FONTS.get(bestKey);
        if (Build.VERSION.SDK_INT >= 28) return Typeface.create(best.typeface, weight, italic);
        return Typeface.create(best.typeface, italic ? Typeface.ITALIC : Typeface.NORMAL);
    }

    private static String normalizeFontFamily(String rawFamily) {
        return firstFontFamily(rawFamily).toLowerCase(Locale.ROOT);
    }

    private static final class FontRequest {
        final String family;
        final int weight;
        final boolean italic;

        FontRequest(String family, int weight, boolean italic) {
            this.family = family;
            this.weight = weight;
            this.italic = italic;
        }
    }

    private static FontRequest parseFontRequest(String destination) throws IOException {
        if (destination == null || !destination.startsWith("font|")) return null;
        String[] fields = destination.split("\\|", 4);
        if (fields.length != 4 || fields[1].length() > 384 || fields[2].length() > 16 || fields[3].length() > 16) {
            throw new IOException("Invalid Android web-font metadata");
        }
        String family = android.net.Uri.decode(fields[1]).trim();
        if (family.isEmpty() || family.length() > 128 || family.indexOf('\0') >= 0) {
            throw new IOException("Invalid Android web-font family");
        }
        int weight;
        try { weight = Integer.parseInt(fields[2]); }
        catch (NumberFormatException invalid) { throw new IOException("Invalid Android web-font weight", invalid); }
        if (weight < 100 || weight > 900) throw new IOException("Unsupported Android web-font weight");
        String style = fields[3].toLowerCase(Locale.ROOT);
        if (!("normal".equals(style) || "italic".equals(style) || "oblique".equals(style))) {
            throw new IOException("Unsupported Android web-font style");
        }
        return new FontRequest(family, weight, !"normal".equals(style));
    }

    private static String parseLocalFontFamily(String destination) throws IOException {
        if (destination == null || !destination.startsWith("font-local|")) return null;
        String[] fields = destination.split("\\|", 5);
        if (fields.length != 5 || fields[4].length() > 384) throw new IOException("Invalid Android local-font metadata");
        String family = android.net.Uri.decode(fields[4]).trim();
        if (family.isEmpty() || family.length() > 128 || family.indexOf('\0') >= 0) {
            throw new IOException("Invalid Android local-font family");
        }
        return family;
    }

    private static synchronized String storeWebFont(FontRequest request, byte[] data) throws Exception {
        if (request == null || data == null || data.length == 0 || data.length > MAX_WEB_FONT_BYTES) {
            throw new IOException("Downloaded Android web font is empty or exceeds 512 KiB");
        }
        if (webFontCacheDirectory == null || (!webFontCacheDirectory.exists() && !webFontCacheDirectory.mkdirs())
                || !webFontCacheDirectory.isDirectory()) {
            throw new IOException("Android web-font cache directory is unavailable");
        }
        String family = normalizeFontFamily(request.family);
        String cacheKey = family + "|" + request.weight + "|" + request.italic;
        String digest = sha256(cacheKey + "|" + sha256(data));
        File file = new File(webFontCacheDirectory, digest + ".font");
        File temporary = new File(webFontCacheDirectory, digest + ".tmp");
        try (FileOutputStream output = new FileOutputStream(temporary)) { output.write(data); }
        if (!temporary.renameTo(file)) {
            if (file.exists()) temporary.delete();
            else if (!temporary.renameTo(file)) throw new IOException("Unable to store the Android web-font file");
        }
        final Typeface loaded;
        try {
            Typeface source = Typeface.createFromFile(file);
            loaded = Build.VERSION.SDK_INT >= 28
                    ? Typeface.create(source, request.weight, request.italic)
                    : Typeface.create(source, (request.weight >= 600 ? Typeface.BOLD : Typeface.NORMAL)
                            | (request.italic ? Typeface.ITALIC : Typeface.NORMAL));
        } catch (RuntimeException invalidFont) {
            file.delete();
            throw new IOException("Android could not load this web-font format", invalidFont);
        }
        StoredWebFont previous = WEB_FONTS.remove(cacheKey);
        if (previous != null) {
            webFontCacheBytes -= previous.byteCount;
            if (previous.file != null && !previous.file.equals(file)) previous.file.delete();
        }
        while (!WEB_FONTS.isEmpty() && (WEB_FONTS.size() >= MAX_WEB_FONT_CACHE_ENTRIES
                || webFontCacheBytes + data.length > MAX_WEB_FONT_CACHE_BYTES)) {
            Iterator<Map.Entry<String, StoredWebFont>> iterator = WEB_FONTS.entrySet().iterator();
            Map.Entry<String, StoredWebFont> eldest = iterator.next();
            StoredWebFont removed = eldest.getValue();
            iterator.remove();
            webFontCacheBytes -= removed.byteCount;
            if (removed.file != null && !removed.file.equals(file)) removed.file.delete();
        }
        if (data.length > MAX_WEB_FONT_CACHE_BYTES) throw new IOException("Android web-font cache is full");
        WEB_FONTS.put(cacheKey, new StoredWebFont(family, request.weight, request.italic, loaded, file, data.length));
        webFontCacheBytes += data.length;
        TEXT_METRICS_CACHE.clear();
        textMetricsCacheChars = 0;
        return "registered";
    }

    private static synchronized String removeWebFont(FontRequest request) {
        if (request == null) return "not-found";
        String key = normalizeFontFamily(request.family) + "|" + request.weight + "|" + request.italic;
        StoredWebFont removed = WEB_FONTS.remove(key);
        if (removed == null) return "not-found";
        webFontCacheBytes = Math.max(0, webFontCacheBytes - removed.byteCount);
        if (removed.file != null) removed.file.delete();
        TEXT_METRICS_CACHE.clear();
        textMetricsCacheChars = 0;
        return "removed";
    }

    private static synchronized String registerLocalWebFont(FontRequest request, String localFamily) throws IOException {
        if (request == null || localFamily == null || localFamily.trim().isEmpty() || localFamily.length() > 128) {
            throw new IOException("Invalid Android local-font source");
        }
        String family = normalizeFontFamily(request.family);
        String key = family + "|" + request.weight + "|" + request.italic;
        Typeface source = Typeface.create(localFamily.trim(), Typeface.NORMAL);
        Typeface typeface = Build.VERSION.SDK_INT >= 28
                ? Typeface.create(source, request.weight, request.italic)
                : Typeface.create(source, (request.weight >= 600 ? Typeface.BOLD : Typeface.NORMAL)
                        | (request.italic ? Typeface.ITALIC : Typeface.NORMAL));
        StoredWebFont previous = WEB_FONTS.remove(key);
        if (previous != null) {
            webFontCacheBytes = Math.max(0, webFontCacheBytes - previous.byteCount);
            if (previous.file != null) previous.file.delete();
        }
        while (!WEB_FONTS.isEmpty() && WEB_FONTS.size() >= MAX_WEB_FONT_CACHE_ENTRIES) {
            Iterator<Map.Entry<String, StoredWebFont>> iterator = WEB_FONTS.entrySet().iterator();
            StoredWebFont removed = iterator.next().getValue();
            iterator.remove();
            webFontCacheBytes = Math.max(0, webFontCacheBytes - removed.byteCount);
            if (removed.file != null) removed.file.delete();
        }
        WEB_FONTS.put(key, new StoredWebFont(family, request.weight, request.italic, typeface, null, 0));
        TEXT_METRICS_CACHE.clear();
        textMetricsCacheChars = 0;
        return "registered";
    }

    private static final class PageResourceRequest {
        final long runtimeHandle;
        final String url;
        volatile String resultJson;
        volatile boolean complete;
        volatile Future<?> future;

        PageResourceRequest(long runtimeHandle, String url) {
            this.runtimeHandle = runtimeHandle;
            this.url = url;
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
        handle = nativeCreate(memoryLimitBytes, stackLimitBytes,
                DEFAULT_GUEST_MEMORY_LIMIT_BYTES,
                DEFAULT_GUEST_STACK_LIMIT_BYTES,
                DEFAULT_GUEST_TIME_BUDGET_MS);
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

    /** Bounded host-only counters for native instrumentation failure reports. */
    public String pageResourceDiagnostics() {
        requireOwnerAndOpen();
        int runtimeRequests = 0;
        int runtimeCompleted = 0;
        for (PageResourceRequest request : PAGE_RESOURCE_REQUESTS.values()) {
            if (request.runtimeHandle != handle) continue;
            runtimeRequests++;
            if (request.complete) runtimeCompleted++;
        }
        return "runtimeRequests=" + runtimeRequests + ",runtimeCompleted=" + runtimeCompleted
                + ",globalRequests=" + PAGE_RESOURCE_REQUESTS.size()
                + ",globalCapacityRejections=" + PAGE_RESOURCE_GLOBAL_CAPACITY_REJECTIONS.get()
                + ",runtimeCapacityRejections=" + PAGE_RESOURCE_RUNTIME_CAPACITY_REJECTIONS.get()
                + ",executorRejections=" + PAGE_RESOURCE_EXECUTOR_REJECTIONS.get()
                + ",executorActive=" + PAGE_RESOURCE_EXECUTOR.getActiveCount()
                + ",executorQueued=" + PAGE_RESOURCE_EXECUTOR.getQueue().size();
    }

    /** Owner-only hint: -1 unknown, 0 definitely empty, 1 pending.
     * An older JNI library or unsettled host jobs must retain actual consumption. */
    public int navigationHintState(){
        requireOwnerAndOpen();
        try{return nativeNavigationHintState(handle);}
        catch(LinkageError unavailable){return -1;}
    }

    /** Bounded process cache counts used to distinguish retained host resources from QuickJS memory. */
    public static synchronized String platformCacheDiagnostics() {
        return "images=" + IMAGES_BY_ID.size() + "/" + imageCacheBytes + "/" + MAX_IMAGE_CACHE_BYTES
                + ",webFonts=" + WEB_FONTS.size() + "/" + webFontCacheBytes + "/" + MAX_WEB_FONT_CACHE_BYTES
                + ",textMetrics=" + TEXT_METRICS_CACHE.size() + "/" + textMetricsCacheChars + "/" + MAX_TEXT_CACHE_CHARS
                + ",activeTextDecoders=" + ACTIVE_TEXT_DECODERS.size()
                + ",pageRequests=" + PAGE_RESOURCE_REQUESTS.size()
                + ",hostSchedulers=" + HOST_SCHEDULERS.size();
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
        Typeface typeface = typefaceFor(family, weight, italic);
        if (typeface == null) {
            Typeface base = Typeface.create(family, Typeface.NORMAL);
            if (Build.VERSION.SDK_INT >= 28) typeface = Typeface.create(base, weight, italic);
            else {
                int styleBits = (weight >= 600 ? Typeface.BOLD : Typeface.NORMAL)
                        | (italic ? Typeface.ITALIC : Typeface.NORMAL);
                typeface = Typeface.create(base, styleBits);
            }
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

    private static String localStorageNamespace(String rawOrigin) throws Exception {
        if (rawOrigin == null || rawOrigin.length() > 1024 || !rawOrigin.equals(originOf(rawOrigin))) {
            throw new SecurityException("Android localStorage requires a valid HTTP or HTTPS origin");
        }
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(rawOrigin.getBytes(StandardCharsets.UTF_8));
        return "origin." + Base64.encodeToString(digest, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    private static String localStoragePreferenceKey(String namespace, String key) {
        String encoded = Base64.encodeToString(key.getBytes(StandardCharsets.UTF_8),
                Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        return namespace + ".value." + encoded;
    }

    private static JSONArray localStorageKeys(SharedPreferences preferences, String keyName) {
        try {
            return new JSONArray(preferences.getString(keyName, "[]"));
        } catch (Exception malformed) {
            return new JSONArray();
        }
    }

    private static String storageResourceResponse(String body) throws Exception {
        JSONObject response = new JSONObject();
        response.put("status", HttpURLConnection.HTTP_OK);
        response.put("statusText", "OK");
        response.put("url", "aurora-storage://localStorage");
        response.put("redirected", false);
        response.put("type", "basic");
        JSONObject headers = new JSONObject();
        headers.put("content-type", "application/json; charset=utf-8");
        response.put("headers", headers);
        response.put("body", body);
        return response.toString();
    }

    /** Handles the engine's synchronous localStorage calls using app-private SharedPreferences. */
    private static String requestLocalStorage(String rawRequest, String method) throws Exception {
        if (method == null || !"GET".equalsIgnoreCase(method)) throw new IOException("Invalid Android localStorage operation");
        Context context = localStorageContext;
        if (context == null) throw new IOException("Android localStorage is unavailable");
        JSONObject request = new JSONObject(rawRequest == null ? "" : rawRequest);
        String operation = request.optString("operation", "");
        String namespace = localStorageNamespace(request.optString("origin", ""));
        String keysPreference = "keys";
        SharedPreferences preferences = context.getSharedPreferences("aurora_local_storage_v1_" + namespace, Context.MODE_PRIVATE);
        String body;
        synchronized (NativeQuickJsRuntime.class) {
            JSONArray keys = localStorageKeys(preferences, keysPreference);
            if ("load".equals(operation)) {
                JSONArray entries = new JSONArray();
                int offset = Math.max(0, Math.min(request.optInt("offset", 0), MAX_LOCAL_STORAGE_ENTRIES));
                int responseChars = 0;
                int storageChars = 0;
                int index = offset;
                for (; index < Math.min(keys.length(), MAX_LOCAL_STORAGE_ENTRIES); index++) {
                    String key = keys.optString(index, "");
                    String value = preferences.getString(localStoragePreferenceKey(namespace, key), null);
                    if (value == null) continue;
                    if (key.length() > MAX_LOCAL_STORAGE_KEY_CHARS || value.length() > MAX_LOCAL_STORAGE_VALUE_CHARS ||
                            storageChars + key.length() + value.length() > MAX_LOCAL_STORAGE_CHARS) continue;
                    JSONArray pair = new JSONArray();
                    pair.put(key);
                    pair.put(value);
                    int pairChars = pair.toString().length() + (entries.length() == 0 ? 0 : 1);
                    if (entries.length() > 0 && responseChars + pairChars > MAX_LOCAL_STORAGE_LOAD_CHARS) break;
                    entries.put(pair);
                    storageChars += key.length() + value.length();
                    responseChars += pairChars;
                }
                JSONObject page = new JSONObject();
                page.put("entries", entries);
                page.put("nextOffset", index);
                page.put("done", index >= Math.min(keys.length(), MAX_LOCAL_STORAGE_ENTRIES));
                body = page.toString();
            } else if ("set".equals(operation)) {
                String key = request.optString("key", "");
                String value = request.optString("value", "");
                if (key.length() > MAX_LOCAL_STORAGE_KEY_CHARS || value.length() > MAX_LOCAL_STORAGE_VALUE_CHARS) {
                    throw new IllegalArgumentException("Android localStorage item exceeds its bounded size");
                }
                boolean found = false;
                int size = 0;
                for (int index = 0; index < keys.length(); index++) {
                    String currentKey = keys.optString(index, "");
                    String currentValue = preferences.getString(localStoragePreferenceKey(namespace, currentKey), "");
                    size += currentKey.length() + currentValue.length();
                    if (currentKey.equals(key)) {
                        size -= currentKey.length() + currentValue.length();
                        found = true;
                    }
                }
                size += key.length() + value.length();
                if (!found && keys.length() >= MAX_LOCAL_STORAGE_ENTRIES || size > MAX_LOCAL_STORAGE_CHARS) {
                    throw new IllegalStateException("Android localStorage quota exceeded");
                }
                if (!found) keys.put(key);
                preferences.edit()
                        .putString(localStoragePreferenceKey(namespace, key), value)
                        .putString(keysPreference, keys.toString())
                        .apply();
                body = "true";
            } else if ("remove".equals(operation)) {
                String key = request.optString("key", "");
                JSONArray retained = new JSONArray();
                boolean removed = false;
                for (int index = 0; index < keys.length(); index++) {
                    String currentKey = keys.optString(index, "");
                    if (currentKey.equals(key)) removed = true; else retained.put(currentKey);
                }
                if (removed) {
                    preferences.edit().remove(localStoragePreferenceKey(namespace, key))
                            .putString(keysPreference, retained.toString()).apply();
                }
                body = Boolean.toString(removed);
            } else if ("clear".equals(operation)) {
                preferences.edit().clear().apply();
                body = "true";
            } else {
                throw new IllegalArgumentException("Unsupported Android localStorage operation");
            }
        }
        return storageResourceResponse(body);
    }

    /**
     * Performs constrained engine resource requests through the native bridge.
     */
    private static String requestResource(String rawUrl, String destination, String method) throws Exception {
        if ("storage".equals(destination)) return requestLocalStorage(rawUrl, method);
        return requestResource(rawUrl, destination, method, null, null, null, false);
    }

    /** Resolves one static module specifier while enforcing the page's same-origin module subset. */
    private static String resolvePageModuleUrl(String baseUrl, String specifier, String pageOrigin) throws Exception {
        URI base = normalizeHttpUri(baseUrl);
        URI originUri = normalizeHttpUri(pageOrigin);
        String origin = originOf(originUri);
        if (!originOf(base).equals(origin)) throw new IOException("Module base URL is outside the page origin");
        URI parsedSpecifier = new URI(specifier == null ? "" : specifier.trim());
        if (parsedSpecifier.toString().isEmpty() || (!parsedSpecifier.isAbsolute() &&
                !parsedSpecifier.toString().startsWith("./") &&
                !parsedSpecifier.toString().startsWith("../") &&
                !parsedSpecifier.toString().startsWith("/"))) {
            throw new IOException("Bare module specifiers are not supported on Android");
        }
        URI resolved = parsedSpecifier.isAbsolute() ? parsedSpecifier : base.resolve(parsedSpecifier);
        URI target = normalizeHttpUri(resolved.toASCIIString());
        if (!originOf(target).equals(origin)) throw new IOException("Cross-origin module imports are blocked on Android");
        return target.toASCIIString();
    }

    /** Fetches and bounds one module source before QuickJS compiles it in the page context. */
    private static String loadPageModuleSource(String rawUrl, String pageOrigin) throws Exception {
        URI target = normalizeHttpUri(rawUrl);
        String origin = originOf(normalizeHttpUri(pageOrigin));
        if (!originOf(target).equals(origin)) throw new IOException("Cross-origin module loads are blocked on Android");
        String responseJson = requestResourceWithBodyBytes(target.toASCIIString(), "module", "GET",
                null, null, origin, false, MAX_PAGE_MODULE_TIMEOUT_MS);
        JSONObject response = new JSONObject(responseJson);
        if (response.optInt("status", 0) < HttpURLConnection.HTTP_OK ||
                response.optInt("status", 0) >= HttpURLConnection.HTTP_MULT_CHOICE) {
            throw new IOException("Android module request returned HTTP " + response.optInt("status", 0));
        }
        URI finalUrl = normalizeHttpUri(response.optString("url", target.toASCIIString()));
        if (!originOf(finalUrl).equals(origin)) throw new IOException("Cross-origin module redirect is blocked on Android");
        String source = response.optString("body", "");
        if (source.getBytes(StandardCharsets.UTF_8).length > MAX_PAGE_MODULE_SOURCE_BYTES) {
            throw new IOException("Android module source exceeds 256 KiB");
        }
        return source;
    }

    /** Supplies bounded cryptographic bytes to the isolated page runtime. */
    private static String randomBytesBase64(int length) {
        if (length < 1 || length > MAX_CRYPTO_RANDOM_BYTES) {
            throw new IllegalArgumentException("Android secure random request is outside the supported range");
        }
        byte[] bytes = new byte[length];
        CRYPTO_RANDOM.nextBytes(bytes);
        try {
            return Base64.encodeToString(bytes, Base64.NO_WRAP);
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    /** Computes a bounded page digest with Android's platform MessageDigest provider. */
    private static String digestBase64(String algorithm, String encodedInput) {
        if (algorithm == null || encodedInput == null || encodedInput.length() > MAX_CRYPTO_DIGEST_BASE64_CHARS ||
                !("SHA-1".equals(algorithm) || "SHA-256".equals(algorithm) ||
                        "SHA-384".equals(algorithm) || "SHA-512".equals(algorithm)) ||
                !encodedInput.matches("(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?")) {
            throw new IllegalArgumentException("Android Web Crypto digest request is invalid");
        }
        final byte[] input;
        try {
            input = Base64.decode(encodedInput, Base64.NO_WRAP);
        } catch (IllegalArgumentException invalidBase64) {
            throw new IllegalArgumentException("Android Web Crypto digest data has invalid encoding", invalidBase64);
        }
        if (input.length > MAX_CRYPTO_DIGEST_BYTES ||
                !Base64.encodeToString(input, Base64.NO_WRAP).equals(encodedInput)) {
            Arrays.fill(input, (byte) 0);
            throw new IllegalArgumentException("Android Web Crypto digest data exceeds 512 KiB or is noncanonical");
        }
        try {
            final byte[] output;
            try {
                output = MessageDigest.getInstance(algorithm).digest(input);
            } catch (NoSuchAlgorithmException unavailable) {
                throw new IllegalArgumentException("Android does not provide " + algorithm, unavailable);
            }
            try {
                return Base64.encodeToString(output, Base64.NO_WRAP);
            } finally {
                Arrays.fill(output, (byte) 0);
            }
        } finally {
            Arrays.fill(input, (byte) 0);
        }
    }

    /** Maps the WHATWG legacy aliases used by Android's page TextDecoder onto platform charsets. */
    private static String canonicalTextEncoding(String rawLabel) {
        if (rawLabel == null || rawLabel.length() > 128) {
            throw new IllegalArgumentException("Unsupported TextDecoder encoding label");
        }
        int start = 0;
        int end = rawLabel.length();
        while (start < end && isAsciiWhitespace(rawLabel.charAt(start))) start++;
        while (end > start && isAsciiWhitespace(rawLabel.charAt(end - 1))) end--;
        String label = rawLabel.substring(start, end).toLowerCase(Locale.ROOT);
        if (label.isEmpty()) throw new IllegalArgumentException("Unsupported TextDecoder encoding label");
        if ("x-user-defined".equals(label)) return label;
        if (isWindows1252Alias(label)) return "windows-1252";
        if ("utf-16".equals(label) || "utf16".equals(label) || "unicode".equals(label) ||
                "ucs-2".equals(label) || "iso-10646-ucs-2".equals(label)) return "utf-16le";
        if ("utf8".equals(label) || "unicode-1-1-utf-8".equals(label) || "x-unicode20utf8".equals(label)) return "utf-8";
        if ("utf16le".equals(label)) return "utf-16le";
        if ("utf16be".equals(label)) return "utf-16be";
        try {
            Charset charset = Charset.forName(label);
            String name = charset.name().toLowerCase(Locale.ROOT);
            if ("iso-8859-1".equals(name) || "us-ascii".equals(name) || "ascii".equals(name)) {
                return "windows-1252";
            }
            if ("utf-16".equals(name)) return "utf-16le";
            if ("x-macroman".equals(name)) return "macintosh";
            if ("x-maccyrillic".equals(name)) return "x-mac-cyrillic";
            if ("windows-936".equals(name) || "gb2312".equals(name)) return "gbk";
            if ("cp949".equals(name)) return "euc-kr";
            if ("shift-jis".equals(name)) return "shift_jis";
            if (isWhatwgEncoding(name)) return name;
        } catch (RuntimeException unsupported) {
            // TextDecoder reports unsupported labels as RangeError at the guest boundary.
        }
        throw new IllegalArgumentException("Unsupported TextDecoder encoding label");
    }

    private static boolean isAsciiWhitespace(char value) {
        return value == '\t' || value == '\n' || value == '\f' || value == '\r' || value == ' ';
    }

    private static boolean isWindows1252Alias(String label) {
        return "iso-8859-1".equals(label) || "iso8859-1".equals(label) || "iso_8859-1".equals(label) ||
                "iso-ir-100".equals(label) || "latin1".equals(label) || "latin-1".equals(label) ||
                "l1".equals(label) || "ibm819".equals(label) || "cp819".equals(label) ||
                "csisolatin1".equals(label) || "us-ascii".equals(label) || "ascii".equals(label) ||
                "ansi_x3.4-1968".equals(label) || "iso646-us".equals(label) || "cp1252".equals(label) ||
                "x-cp1252".equals(label) || "windows-1252".equals(label);
    }

    private static boolean isWhatwgEncoding(String name) {
        return "utf-8".equals(name) || "utf-16le".equals(name) || "utf-16be".equals(name) ||
                "ibm866".equals(name) || name.matches("iso-8859-(2|3|4|5|6|7|8|10|13|14|15|16)") ||
                "koi8-r".equals(name) || "koi8-u".equals(name) || "macintosh".equals(name) ||
                "windows-874".equals(name) || name.matches("windows-125[0-8]") ||
                "x-mac-cyrillic".equals(name) || "gbk".equals(name) || "gb18030".equals(name) ||
                "big5".equals(name) || "euc-jp".equals(name) || "iso-2022-jp".equals(name) ||
                "shift_jis".equals(name) || "euc-kr".equals(name);
    }

    private static Charset textDecoderCharset(String label) {
        if ("x-user-defined".equals(label)) return null;
        String charsetName = "windows-1252".equals(label) ? "windows-1252" : label;
        try {
            return Charset.forName(charsetName);
        } catch (RuntimeException unavailable) {
            throw new IllegalArgumentException("Android does not provide the " + label + " text encoding", unavailable);
        }
    }

    /** Validates a WHATWG encoding label without allocating decoder state. */
    private static String canonicalizeTextDecoderLabel(String label, boolean fatal, boolean ignoreBOM) {
        return canonicalTextEncoding(label);
    }

    /** Decodes a single bounded chunk and preserves incomplete multibyte sequences for stream mode. */
    private static synchronized String decodeTextDecoderChunk(int id, String rawLabel, boolean fatal,
            boolean ignoreBOM, String encodedInput, int expectedBytes, boolean stream) {
        if (id <= 0 || expectedBytes < 0 || expectedBytes > MAX_TEXT_DECODER_CHUNK_BYTES || encodedInput == null ||
                encodedInput.length() != ((expectedBytes + 2) / 3) * 4 ||
                !encodedInput.matches("(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?")) {
            throw new IllegalArgumentException("Android TextDecoder chunk is invalid");
        }
        final String label = canonicalTextEncoding(rawLabel);
        final byte[] chunk;
        try {
            chunk = Base64.decode(encodedInput, Base64.NO_WRAP);
        } catch (IllegalArgumentException invalidBase64) {
            throw new IllegalArgumentException("Android TextDecoder chunk has invalid base64", invalidBase64);
        }
        if (chunk.length != expectedBytes || !Base64.encodeToString(chunk, Base64.NO_WRAP).equals(encodedInput)) {
            Arrays.fill(chunk, (byte) 0);
            throw new IllegalArgumentException("Android TextDecoder chunk has a noncanonical byte length");
        }
        AndroidTextDecoderState state = ACTIVE_TEXT_DECODERS.get(id);
        if (state != null && (!state.label.equals(label) || state.fatal != fatal || state.ignoreBOM != ignoreBOM)) {
            Arrays.fill(chunk, (byte) 0);
            ACTIVE_TEXT_DECODERS.remove(id);
            throw new IllegalArgumentException("Android TextDecoder stream options changed");
        }
        if (state == null) state = new AndroidTextDecoderState(label, fatal, ignoreBOM);
        if (stream && !ACTIVE_TEXT_DECODERS.containsKey(id) && ACTIVE_TEXT_DECODERS.size() >= MAX_ACTIVE_TEXT_DECODERS) {
            Arrays.fill(chunk, (byte) 0);
            throw new IllegalStateException("Android TextDecoder stream limit reached");
        }
        try {
            String output;
            if ("x-user-defined".equals(label)) {
                StringBuilder result = new StringBuilder(chunk.length);
                for (byte value : chunk) {
                    int unsigned = value & 0xff;
                    result.append((char)(unsigned < 0x80 ? unsigned : 0xf780 + unsigned - 0x80));
                }
                output = result.toString();
            } else {
                output = decodeWithAndroidCharset(state, chunk, stream);
            }
            if (state.atStart && output.length() > 0) {
                if (!ignoreBOM && output.charAt(0) == '\uFEFF') output = output.substring(1);
                state.atStart = false;
            }
            if (stream) ACTIVE_TEXT_DECODERS.put(id, state);
            else ACTIVE_TEXT_DECODERS.remove(id);
            return output;
        } catch (RuntimeException failure) {
            ACTIVE_TEXT_DECODERS.remove(id);
            if (fatal) throw new IllegalArgumentException("Fatal TextDecoder input is malformed", failure);
            throw failure;
        } finally {
            Arrays.fill(chunk, (byte) 0);
        }
    }

    private static String decodeWithAndroidCharset(AndroidTextDecoderState state, byte[] chunk, boolean stream) {
        byte[] previousPending = state.pending;
        byte[] inputBytes;
        if (previousPending.length == 0) {
            inputBytes = chunk;
        } else {
            inputBytes = new byte[previousPending.length + chunk.length];
            System.arraycopy(previousPending, 0, inputBytes, 0, previousPending.length);
            System.arraycopy(chunk, 0, inputBytes, previousPending.length, chunk.length);
        }
        ByteBuffer input = ByteBuffer.wrap(inputBytes);
        StringBuilder output = new StringBuilder(inputBytes.length);
        try {
            CoderResult result;
            do {
                CharBuffer chars = CharBuffer.allocate(Math.max(16, inputBytes.length + 8));
                result = state.decoder.decode(input, chars, !stream);
                chars.flip();
                output.append(chars);
                if (result.isError()) result.throwException();
            } while (result.isOverflow());
            if (stream) {
                state.pending = new byte[input.remaining()];
                input.get(state.pending);
            } else {
                state.pending = new byte[0];
                do {
                    CharBuffer chars = CharBuffer.allocate(16);
                    result = state.decoder.flush(chars);
                    chars.flip();
                    output.append(chars);
                    if (result.isError()) result.throwException();
                } while (result.isOverflow());
            }
        } catch (CharacterCodingException malformed) {
            throw new IllegalArgumentException("TextDecoder input is malformed or unmappable", malformed);
        } finally {
            if (inputBytes != chunk) Arrays.fill(inputBytes, (byte) 0);
            if (previousPending != chunk) Arrays.fill(previousPending, (byte) 0);
        }
        return output.toString();
    }

    private static synchronized void releaseTextDecoder(int id) {
        AndroidTextDecoderState state = ACTIVE_TEXT_DECODERS.remove(id);
        if (state != null) Arrays.fill(state.pending, (byte) 0);
    }

    /** Only the native browser navigation owner calls this trusted form path. */
    public static String requestBrowserForm(String url, String body, String initiator) throws Exception {
        if (body == null || body.length() > 65536 || !body.matches("[A-Za-z0-9._*+%=&~\\-]*")) {
            throw new IOException("Invalid or oversized URL-encoded browser form");
        }
        URI source = normalizeHttpUri(initiator);
        URI target = normalizeHttpUri(url);
        if ("https".equalsIgnoreCase(source.getScheme()) && "http".equalsIgnoreCase(target.getScheme())) {
            throw new IOException("HTTPS form cannot submit to cleartext HTTP");
        }
        Map<String,String> headers = new HashMap<>();
        headers.put("content-type", "application/x-www-form-urlencoded");
        return requestResourceWithBodyBytes(target.toASCIIString(), "browser-form", "POST", headers,
                body.getBytes(StandardCharsets.US_ASCII), originOf(source), false);
    }

    private static String requestResource(String rawUrl, String destination, String method,
                                          Map<String, String> requestHeaders, String requestBody,
                                          String requestOrigin, boolean manualRedirect) throws Exception {
        if ("browser-form".equals(destination)) throw new IOException("Browser form requires native navigation admission");
        byte[] requestBodyBytes = requestBody == null ? null : requestBody.getBytes(StandardCharsets.UTF_8);
        return requestResourceWithBodyBytes(rawUrl, destination, method, requestHeaders,
                requestBodyBytes, requestOrigin, manualRedirect);
    }

    private static String requestResourceWithBodyBytes(String rawUrl, String destination, String method,
                                          Map<String, String> requestHeaders, byte[] requestBodyBytes,
                                          String requestOrigin, boolean manualRedirect) throws Exception {
        return requestResourceWithBodyBytes(rawUrl, destination, method, requestHeaders, requestBodyBytes,
                requestOrigin, manualRedirect, NETWORK_TOTAL_TIMEOUT_MS);
    }

    private static String requestResourceWithBodyBytes(String rawUrl, String destination, String method,
                                          Map<String, String> requestHeaders, byte[] requestBodyBytes,
                                          String requestOrigin, boolean manualRedirect, int totalTimeoutMs) throws Exception {
        return requestResourceWithBodyBytes(rawUrl,destination,method,requestHeaders,requestBodyBytes,requestOrigin,manualRedirect,totalTimeoutMs,false);
    }

    private static String requestResourceWithBodyBytes(String rawUrl, String destination, String method,
                                          Map<String,String> requestHeaders, byte[] requestBodyBytes,
                                          String requestOrigin, boolean manualRedirect, int totalTimeoutMs, boolean sameOriginIcon) throws Exception {
        if (destination != null && destination.startsWith("image-data|")) {
            return decodeBlobImage(rawUrl, destination, method, requestBodyBytes);
        }
        if (destination == null || destination.length() > 1024) throw new IOException("Android resource destination exceeds its limit");
        boolean removeFont = destination.startsWith("font-remove|");
        boolean localFont = destination.startsWith("font-local|");
        FontRequest fontRequest;
        if (removeFont) {
            fontRequest = parseFontRequest("font|" + destination.substring("font-remove|".length()));
        } else if (localFont) {
            String[] fields = destination.split("\\|", 5);
            fontRequest = fields.length == 5
                    ? parseFontRequest("font|" + fields[1] + "|" + fields[2] + "|" + fields[3]) : null;
        } else {
            fontRequest = parseFontRequest(destination);
        }
        if (removeFont || localFont) {
            if (fontRequest == null || (method != null && !"GET".equalsIgnoreCase(method))) {
                throw new IOException("Invalid Android local-font request");
            }
            JSONObject response = new JSONObject();
            response.put("status", HttpURLConnection.HTTP_OK);
            response.put("statusText", "OK");
            response.put("url", "https://aurora.font-cache.invalid/");
            response.put("redirected", false);
            response.put("type", "basic");
            response.put("headers", new JSONObject());
            response.put("body", removeFont ? removeWebFont(fontRequest)
                    : registerLocalWebFont(fontRequest, parseLocalFontFamily(destination)));
            return response.toString();
        }
        String requestDestination = fontRequest == null ? destination : "font";
        String initialMethod = method == null ? "GET" : method.toUpperCase(Locale.ROOT);
        if (!"fetch".equals(requestDestination) && !"browser-form".equals(requestDestination) && !"GET".equals(initialMethod)) {
            throw new IOException("Android resource bridge supports GET only");
        }
        if (!("GET".equals(initialMethod) || "HEAD".equals(initialMethod) || "POST".equals(initialMethod) ||
                "PUT".equals(initialMethod) || "DELETE".equals(initialMethod) || "OPTIONS".equals(initialMethod))) {
            throw new IOException("Unsupported Android page fetch method");
        }
        if (requestBodyBytes != null && ("GET".equals(initialMethod) || "HEAD".equals(initialMethod))) {
            throw new IOException("GET and HEAD requests cannot have a body");
        }
        if (requestBodyBytes != null && requestBodyBytes.length > MAX_PAGE_FETCH_BODY_BYTES) {
            throw new IOException("Android page fetch request body exceeds the 512 KiB limit");
        }
        if (!isSupportedDestination(requestDestination) && !"browser-form".equals(requestDestination)) {
            throw new IOException("Unsupported Android resource destination");
        }
        if (CookieHandler.getDefault() != null) {
            throw new IOException("Global cookie handling is disabled for Aurora resource requests");
        }

        final URI initialUri;
        try {
            initialUri = normalizeHttpUri(rawUrl);
        } catch (Exception invalidUri) {
            String category = invalidUri.getMessage();
            throw new IOException("Android " + requestDestination + " resource URI rejected"
                    + (category == null ? "" : ": " + category));
        }
        final boolean engineImage = "engine-image".equals(requestDestination);
        // Keep implicit same-origin chrome icon cache entries separate from
        // ordinary page images that may have followed cross-origin redirects.
        final String imageCacheKey=(sameOriginIcon?"browser-root-icon:":"")+initialUri.toASCIIString();
        if ("image".equals(requestDestination) || engineImage) {
            String cached = cachedImageDescriptor(imageCacheKey);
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
        String currentMethod = initialMethod;
        byte[] currentBody = requestBodyBytes;
        Map<String, String> currentHeaders = requestHeaders == null
                ? new HashMap<String, String>() : new HashMap<>(requestHeaders);
        boolean redirected = false;
        int boundedTotalTimeoutMs = Math.max(1, Math.min(NETWORK_TOTAL_TIMEOUT_MS, totalTimeoutMs));
        if ("module".equals(requestDestination)) {
            boundedTotalTimeoutMs = Math.min(boundedTotalTimeoutMs, MAX_PAGE_MODULE_TIMEOUT_MS);
        }
        long deadlineNanos = System.nanoTime() + boundedTotalTimeoutMs * 1_000_000L;
        if ("fetch".equals(requestDestination) && requestOrigin != null &&
                !requestOrigin.equals(originOf(initialUri)) && requiresCorsPreflight(currentMethod, currentHeaders)) {
            performCorsPreflight(initialUri, requestOrigin, currentMethod, currentHeaders, deadlineNanos);
        }

        for (int redirectCount = 0; ; redirectCount++) {
            int remainingTimeout = remainingTimeoutMillis(deadlineNanos);
            URL currentUrl = currentUri.toURL();
            HttpURLConnection connection = (HttpURLConnection) currentUrl.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(Math.min(NETWORK_CONNECT_TIMEOUT_MS, remainingTimeout));
            connection.setReadTimeout(Math.min(NETWORK_READ_TIMEOUT_MS, remainingTimeout));
            connection.setRequestMethod(currentMethod);
            connection.setUseCaches(false);
            connection.setAllowUserInteraction(false);
            connection.setRequestProperty("Accept-Encoding", "identity");
            connection.setRequestProperty("Cookie", "");
            connection.setRequestProperty("Cookie2", "");
            for (Map.Entry<String, String> header : currentHeaders.entrySet()) {
                connection.setRequestProperty(header.getKey(), header.getValue());
            }
            if (requestOrigin != null && (!"GET".equals(currentMethod) && !"HEAD".equals(currentMethod)
                    || !originOf(requestOrigin).equals(originOf(currentUri)))) {
                connection.setRequestProperty("Origin", requestOrigin);
            }
            if (currentBody != null) {
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(currentBody.length);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(currentBody);
                }
            }

            final int status;
            try {
                status = connection.getResponseCode();
            } catch (IOException error) {
                connection.disconnect();
                throw error;
            }

            if (isRedirect(status)) {
                if (manualRedirect && "fetch".equals(requestDestination)) {
                    JSONObject response = new JSONObject();
                    response.put("status", 0);
                    response.put("statusText", "");
                    response.put("url", "");
                    response.put("redirected", false);
                    response.put("type", "opaqueredirect");
                    response.put("headers", new JSONObject());
                    response.put("body", "");
                    connection.disconnect();
                    return response.toString();
                }
                String location = connection.getHeaderField("Location");
                if (location != null && !location.trim().isEmpty()) {
                    if (redirectCount >= MAX_NETWORK_REDIRECTS) {
                        connection.disconnect();
                        throw new IOException("Android resource request exceeded the redirect limit");
                    }
                    URI nextUri;
                    try {
                        nextUri = resolveHttpRedirect(currentUri, location.trim());
                    } catch (Exception error) {
                        connection.disconnect();
                        throw new IOException("Android resource request received an invalid redirect", error);
                    }
                    if (secureChain && "http".equalsIgnoreCase(nextUri.getScheme())) {
                        connection.disconnect();
                        throw new IOException("HTTPS to HTTP redirects are blocked");
                    }
                    if ("https".equalsIgnoreCase(nextUri.getScheme())) secureChain = true;
                    boolean originChanged = !originOf(currentUri).equals(originOf(nextUri));
                    if (sameOriginIcon && originChanged) {
                        connection.disconnect();
                        throw new IOException("Cross-origin implicit favicon redirect refused");
                    }
                    if ("module".equals(requestDestination) && originChanged) {
                        connection.disconnect();
                        throw new IOException("Cross-origin Android module redirects are blocked");
                    }
                    if (originChanged) {
                        currentHeaders.remove("authorization");
                        currentHeaders.remove("proxy-authorization");
                    }
                    if (status == HttpURLConnection.HTTP_SEE_OTHER ||
                            ((status == HttpURLConnection.HTTP_MOVED_PERM || status == HttpURLConnection.HTTP_MOVED_TEMP)
                                    && "POST".equals(currentMethod))) {
                        currentMethod = "GET";
                        currentBody = null;
                        currentHeaders.remove("content-type");
                    }
                    if (originChanged && "browser-form".equals(requestDestination) && currentBody != null) {
                        connection.disconnect();
                        throw new IOException("Cross-origin body-preserving form redirects are blocked");
                    }
                    if (originChanged && "fetch".equals(requestDestination) && requestOrigin != null && requiresCorsPreflight(currentMethod, currentHeaders)) {
                        performCorsPreflight(nextUri, requestOrigin, currentMethod, currentHeaders, deadlineNanos);
                    }
                    currentUri = nextUri;
                    redirected = true;
                    connection.disconnect();
                    continue;
                }
            }

            try {
                int bodyLimit = "fetch".equals(requestDestination) ? MAX_PAGE_FETCH_BODY_BYTES
                        : "font".equals(requestDestination) ? MAX_WEB_FONT_BYTES
                        : "stylesheet".equals(requestDestination) ? MAX_STYLESHEET_BODY_BYTES
                        : "module".equals(requestDestination) ? MAX_PAGE_MODULE_SOURCE_BYTES : MAX_NETWORK_BODY_BYTES;
                byte[] body = readBoundedBody(connection, status, deadlineNanos, bodyLimit);
                JSONObject headers = normalizedHeaders(connection.getHeaderFields());
                String contentType = connection.getContentType();
                JSONObject response = new JSONObject();
                response.put("status", status);
                response.put("statusText", emptyIfNull(connection.getResponseMessage()));
                response.put("url", currentUri.toASCIIString());
                response.put("redirected", redirected);
                response.put("type", "basic");
                response.put("headers", headers);
                if ("fetch".equals(requestDestination)) {
                    // JSON strings cannot carry arbitrary response bytes. Base64 keeps the native
                    // transport lossless until the isolated guest runtime constructs a Response.
                    response.put("bodyBase64", Base64.encodeToString(body, Base64.NO_WRAP));
                    response.put("bodyLength", body.length);
                } else if ("font".equals(requestDestination)) {
                    if (fontRequest != null && status >= 200 && status < 300) {
                        response.put("body", storeWebFont(fontRequest, body));
                    } else {
                        response.put("body", fontRequest == null ? Base64.encodeToString(body, Base64.NO_WRAP) : "");
                    }
                } else if (engineImage) {
                    // Only the trusted engine image loader uses this destination.
                    // Return a private, typed SVG text carrier after MIME/size
                    // checks, never rasterize untrusted vector content in Java.
                    // Resource rejection remains an ordinary image failure.
                    String value = "";
                    String kind = "application/x-aurora-image-rejected";
                    if (status >= 200 && status < 300) {
                        String mime = contentType == null ? "" : contentType.split(";",2)[0].trim().toLowerCase(Locale.ROOT);
                        if ("image/svg+xml".equals(mime)) {
                            if (body.length <= 2 * 1024 * 1024) {
                                value = decodeBody(body, contentType);
                                kind = "application/x-aurora-svg-source";
                            }
                        } else {
                            try {
                                value = storeRasterImage(imageCacheKey, body, contentType);
                                kind = "application/x-aurora-image-reference";
                            } catch (IOException invalidImage) {
                                // Match a failed image load, not a failed document.
                            }
                        }
                    }
                    headers.put("content-type", kind);
                    response.put("body", value);
                } else {
                    String responseBody = "image".equals(requestDestination) && status >= 200 && status < 300
                            ? storeRasterImage(imageCacheKey, body, contentType)
                            : "image".equals(requestDestination) ? "" : decodeBody(body, contentType);
                    response.put("body", responseBody);
                }
                return response.toString();
            } finally {
                connection.disconnect();
            }
        }
    }

    private static String decodeBlobImage(String rawUrl, String destination, String method,
                                          byte[] encodedBytes) throws Exception {
        if (method == null || !"GET".equalsIgnoreCase(method) || encodedBytes == null ||
                encodedBytes.length < 1 || encodedBytes.length > MAX_PAGE_FETCH_BODY_BYTES ||
                rawUrl == null || rawUrl.length() > 512 ||
                !rawUrl.matches("blob:(?:https?://[^/\\s]{1,320}/|null/)[A-Za-z0-9_-]{1,128}")) {
            if (encodedBytes != null) Arrays.fill(encodedBytes, (byte) 0);
            throw new IOException("Invalid Android Blob image decode request");
        }
        String encodedType = destination.substring("image-data|".length());
        final String contentType;
        try {
            contentType = URLDecoder.decode(encodedType, "UTF-8").toLowerCase(Locale.ROOT);
        } catch (IllegalArgumentException invalidType) {
            Arrays.fill(encodedBytes, (byte) 0);
            throw new IOException("Invalid Android Blob image MIME type", invalidType);
        }
        boolean hasControl = false;
        for (int index = 0; index < contentType.length(); index++) {
            if (Character.isISOControl(contentType.charAt(index))) { hasControl = true; break; }
        }
        if (contentType.length() > 256 || contentType.indexOf('|') >= 0 || hasControl) {
            Arrays.fill(encodedBytes, (byte) 0);
            throw new IOException("Android Blob image byte metadata does not match its payload");
        }
        try {
            String image = storeRasterImage(rawUrl, encodedBytes, contentType);
            JSONObject response = new JSONObject();
            response.put("status", HttpURLConnection.HTTP_OK);
            response.put("statusText", "OK");
            response.put("url", rawUrl);
            response.put("redirected", false);
            response.put("type", "basic");
            JSONObject headers = new JSONObject();
            headers.put("content-type", "application/x-aurora-image-reference");
            response.put("headers", headers);
            response.put("body", image);
            return response.toString();
        } finally {
            Arrays.fill(encodedBytes, (byte) 0);
        }
    }

    private static String originOf(String rawUrl) throws Exception {
        return originOf(normalizeHttpUri(rawUrl));
    }

    private static String originOf(URI uri) {
        int port = uri.getPort();
        String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        boolean defaultPort = port < 0 || ("http".equals(scheme) && port == 80) || ("https".equals(scheme) && port == 443);
        return scheme + "://" + uri.getHost().toLowerCase(Locale.ROOT) + (defaultPort ? "" : ":" + port);
    }

    private static boolean requiresCorsPreflight(String method, Map<String, String> headers) {
        if (!("GET".equals(method) || "HEAD".equals(method) || "POST".equals(method))) return true;
        for (Map.Entry<String, String> header : headers.entrySet()) {
            String name = header.getKey().toLowerCase(Locale.ROOT);
            String value = header.getValue();
            if (value == null || value.length() > 128) return true;
            if ("accept".equals(name) || "accept-language".equals(name) || "content-language".equals(name)) continue;
            if ("content-type".equals(name)) {
                String mediaType = value.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
                if ("application/x-www-form-urlencoded".equals(mediaType) ||
                        "multipart/form-data".equals(mediaType) || "text/plain".equals(mediaType)) continue;
            }
            return true;
        }
        return false;
    }

    private static void performCorsPreflight(URI uri, String origin, String method,
                                             Map<String, String> headers, long deadlineNanos) throws Exception {
        int remainingTimeout = remainingTimeoutMillis(deadlineNanos);
        HttpURLConnection connection = (HttpURLConnection) uri.toURL().openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(Math.min(NETWORK_CONNECT_TIMEOUT_MS, remainingTimeout));
        connection.setReadTimeout(Math.min(NETWORK_READ_TIMEOUT_MS, remainingTimeout));
        connection.setRequestMethod("OPTIONS");
        connection.setUseCaches(false);
        connection.setAllowUserInteraction(false);
        connection.setRequestProperty("Origin", origin);
        connection.setRequestProperty("Access-Control-Request-Method", method);
        connection.setRequestProperty("Accept-Encoding", "identity");
        connection.setRequestProperty("Cookie", "");
        connection.setRequestProperty("Cookie2", "");
        java.util.ArrayList<String> requestedHeaders = new java.util.ArrayList<>();
        for (Map.Entry<String, String> header : headers.entrySet()) {
            String name = header.getKey().toLowerCase(Locale.ROOT);
            if (!("accept".equals(name) || "accept-language".equals(name) || "content-language".equals(name) ||
                    ("content-type".equals(name) && !requiresCorsPreflight("POST", java.util.Collections.singletonMap(name, header.getValue()))))) {
                requestedHeaders.add(name);
            }
        }
        java.util.Collections.sort(requestedHeaders);
        if (!requestedHeaders.isEmpty()) connection.setRequestProperty("Access-Control-Request-Headers", String.join(", ", requestedHeaders));
        try {
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) throw new IOException("CORS preflight was rejected by the server");
            JSONObject responseHeaders = normalizedHeaders(connection.getHeaderFields());
            String allowedOrigin = responseHeaders.optString("access-control-allow-origin", "");
            if (!"*".equals(allowedOrigin) && !origin.equals(allowedOrigin)) {
                throw new IOException("CORS preflight did not allow the page origin");
            }
            String allowedMethods = responseHeaders.optString("access-control-allow-methods", "");
            if (!containsHeaderToken(allowedMethods, method) && !containsHeaderToken(allowedMethods, "*")) {
                throw new IOException("CORS preflight did not allow the request method");
            }
            String allowedHeaders = responseHeaders.optString("access-control-allow-headers", "");
            for (String requested : requestedHeaders) {
                if (!containsHeaderToken(allowedHeaders, requested) && !containsHeaderToken(allowedHeaders, "*")) {
                    throw new IOException("CORS preflight did not allow a request header");
                }
            }
        } finally {
            connection.disconnect();
        }
    }

    private static boolean containsHeaderToken(String commaSeparated, String token) {
        for (String value : commaSeparated.split(",")) {
            if (token.equalsIgnoreCase(value.trim())) return true;
        }
        return false;
    }

    /** Starts a bounded page resource transfer off the QuickJS owner thread. */
    private static synchronized long startPageResourceRequest(long runtimeHandle, String rawUrl,
                                                 String destination, String method, String optionsJson) throws Exception {
        boolean fontRequest = destination != null &&
                (destination.startsWith("font|") || destination.startsWith("font-local|"));
        boolean imageDataRequest = destination != null && destination.startsWith("image-data|");
        boolean stylesheetRequest = "stylesheet".equals(destination);
        if (runtimeHandle == 0 || (!"fetch".equals(destination) && !fontRequest && !imageDataRequest && !stylesheetRequest)) {
            throw new IOException("Android asynchronous page resource is unavailable");
        }
        if (optionsJson == null || optionsJson.length() > MAX_PAGE_FETCH_OPTIONS_CHARS) throw new IOException("Android page fetch request metadata exceeds its bounded limit");
        JSONObject options = new JSONObject(optionsJson);
        JSONObject jsonHeaders = options.optJSONObject("headers");
        Map<String, String> headers = new HashMap<>();
        if (jsonHeaders != null) {
            if (jsonHeaders.length() > 32) throw new IOException("Android page fetch header limit reached");
            java.util.Iterator<String> names = jsonHeaders.keys();
            while (names.hasNext()) {
                String name = names.next().toLowerCase(Locale.ROOT);
                String value = jsonHeaders.optString(name, "").trim();
                if (!name.matches("[!#$%&'*+.^_`|~0-9a-z-]{1,128}") || value.length() > 2048 ||
                        value.indexOf('\r') >= 0 || value.indexOf('\n') >= 0 || value.indexOf('\0') >= 0 ||
                        "cookie".equals(name) || "cookie2".equals(name) || "host".equals(name) || "origin".equals(name) ||
                        "content-length".equals(name) || "connection".equals(name) || "transfer-encoding".equals(name) ||
                        "accept-encoding".equals(name) || name.startsWith("proxy-")) {
                    throw new IOException("Android page fetch contains an invalid or privileged request header");
                }
                headers.put(name, value);
            }
        }
        final boolean hasRequestBody = options.optBoolean("hasBody", false);
        final long requestBodyLength = options.optLong("bodyLength", hasRequestBody ? -1L : 0L);
        final String bodyBase64 = options.isNull("bodyBase64") ? null : options.optString("bodyBase64", null);
        if (requestBodyLength < 0 || requestBodyLength > MAX_PAGE_FETCH_BODY_BYTES ||
                (!hasRequestBody && requestBodyLength != 0)) {
            throw new IOException("Android page fetch request body exceeds the 512 KiB limit");
        }
        final byte[] requestBodyBytes;
        if (hasRequestBody) {
            long expectedEncodedLength = ((requestBodyLength + 2L) / 3L) * 4L;
            if (bodyBase64 == null || bodyBase64.length() != expectedEncodedLength ||
                    !bodyBase64.matches("(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?")) {
                throw new IOException("Android page fetch request body has invalid binary encoding");
            }
            try {
                requestBodyBytes = Base64.decode(bodyBase64, Base64.NO_WRAP);
            } catch (IllegalArgumentException invalidBase64) {
                throw new IOException("Android page fetch request body has invalid binary encoding", invalidBase64);
            }
            if (requestBodyBytes.length != requestBodyLength) {
                throw new IOException("Android page fetch request body length does not match its bytes");
            }
        } else {
            if (bodyBase64 != null) throw new IOException("Android page fetch body metadata is inconsistent");
            requestBodyBytes = null;
        }
        final boolean manualRedirect = "manual".equals(options.optString("redirect", "follow"));
        String providedOrigin = options.optString("origin", "");
        final String requestOrigin = !providedOrigin.isEmpty() && !"null".equals(providedOrigin)
                ? originOf(providedOrigin) : null;
        final String requestMethod = method == null ? "GET" : method.toUpperCase(Locale.ROOT);
        if (!("GET".equals(requestMethod) || "HEAD".equals(requestMethod) || "POST".equals(requestMethod) ||
                "PUT".equals(requestMethod) || "DELETE".equals(requestMethod) || "OPTIONS".equals(requestMethod))) {
            throw new IOException("Unsupported Android page fetch method");
        }
        if (fontRequest && (!"GET".equals(requestMethod) || hasRequestBody || !headers.isEmpty() || manualRedirect)) {
            throw new IOException("Android web-font requests only support header-free GET");
        }
        if (imageDataRequest && (!"GET".equals(requestMethod) || !hasRequestBody || !headers.isEmpty() || manualRedirect)) {
            throw new IOException("Android Blob image decode only supports a bounded body and header-free GET");
        }
        if (stylesheetRequest && (!"GET".equals(requestMethod) || hasRequestBody || !headers.isEmpty() || manualRedirect)) {
            throw new IOException("Android stylesheet requests only support header-free GET");
        }
        String requestUrl;
        if (imageDataRequest) {
            if (rawUrl == null || rawUrl.length() > 512 ||
                    !rawUrl.matches("blob:(?:https?://[^/\\s]{1,320}/|null/)[A-Za-z0-9_-]{1,128}")) {
                throw new IOException("Invalid Android Blob image URL");
            }
            requestUrl = rawUrl;
        } else {
            requestUrl = normalizeHttpUri(rawUrl).toASCIIString();
        }
        if (PAGE_RESOURCE_REQUESTS.size() >= 8) {
            if (stylesheetRequest) {
                PAGE_RESOURCE_GLOBAL_CAPACITY_REJECTIONS.incrementAndGet();
                return -1L;
            }
            throw new IOException("Android global page fetch limit reached");
        }
        int active = 0;
        for (PageResourceRequest request : PAGE_RESOURCE_REQUESTS.values()) {
            if (request.runtimeHandle == runtimeHandle) active++;
        }
        if (active >= 4) {
            if (stylesheetRequest) {
                PAGE_RESOURCE_RUNTIME_CAPACITY_REJECTIONS.incrementAndGet();
                return -1L;
            }
            throw new IOException("Android page fetch limit reached");
        }
        long id = NEXT_PAGE_REQUEST_ID.getAndIncrement();
        if (id <= 0) throw new IOException("Android page fetch identifiers are exhausted");
        PageResourceRequest request = new PageResourceRequest(runtimeHandle, requestUrl);
        PAGE_RESOURCE_REQUESTS.put(id, request);
        try {
            request.future = PAGE_RESOURCE_EXECUTOR.submit(() -> {
                try {
                    request.resultJson = requestResourceWithBodyBytes(request.url, destination, requestMethod,
                            headers, requestBodyBytes, fontRequest ? null : requestOrigin, manualRedirect);
                } catch (Exception error) {
                    JSONObject failure = new JSONObject();
                    try {
                        failure.put("__auroraError", error.getMessage() == null
                                ? "Android page fetch failed" : error.getMessage());
                    } catch (Exception ignored) { /* Keep the request in a terminal state. */ }
                    request.resultJson = failure.toString();
                } finally {
                    request.complete = true;
                }
            });
        } catch (RejectedExecutionException rejected) {
            PAGE_RESOURCE_REQUESTS.remove(id, request);
            if (stylesheetRequest) {
                PAGE_RESOURCE_EXECUTOR_REJECTIONS.incrementAndGet();
                return -1L;
            }
            throw new IOException("Android page fetch queue is full", rejected);
        }
        return id;
    }

    /** Returns null while pending and the bounded response JSON after completion. */
    private static String pollPageResourceRequest(long id) {
        PageResourceRequest request = PAGE_RESOURCE_REQUESTS.get(id);
        if (request == null || !request.complete) return null;
        if (!PAGE_RESOURCE_REQUESTS.remove(id, request)) return null;
        return request.resultJson;
    }

    private static void cancelPageResourceRequest(long id) {
        PageResourceRequest request = PAGE_RESOURCE_REQUESTS.remove(id);
        if (request == null) return;
        Future<?> future = request.future;
        if (future != null) future.cancel(true);
    }

    private static void cancelPageResourceRequestsForRuntime(long runtimeHandle) {
        for (Map.Entry<Long, PageResourceRequest> entry : PAGE_RESOURCE_REQUESTS.entrySet()) {
            if (entry.getValue().runtimeHandle == runtimeHandle) cancelPageResourceRequest(entry.getKey());
        }
    }

    /** Returns the bounded decoded bitmap referenced by an Aurora display-list command. */
    /** Browser chrome only: reuse the credential-free bounded native image transport
     * and actual raster cache. The caller runs this on a bounded background executor. */
    public static Bitmap loadBrowserIcon(String address) throws Exception {
        return loadBrowserIcon(address,false);
    }

    /** Conventional browser root icon: same transport and bounds, with no
     * cross-origin redirect allowance or shared page-image cache provenance. */
    public static Bitmap loadBrowserRootIcon(String address) throws Exception {
        return loadBrowserIcon(address,true);
    }

    private static Bitmap loadBrowserIcon(String address,boolean sameOriginIcon) throws Exception {
        String response=requestResourceWithBodyBytes(address,"image","GET",null,null,null,false,3500,sameOriginIcon);
        JSONObject json=new JSONObject(response);
        int status=json.optInt("status");
        if(status<200||status>=300)return null;
        String id=new JSONObject(json.getString("body")).getString("id");
        Bitmap original=imageBitmap(id);
        if(original==null||original.isRecycled())return null;
        Bitmap scaled=Bitmap.createScaledBitmap(original,32,32,true);
        Bitmap copy=scaled.copy(Bitmap.Config.ARGB_8888,false);
        if(scaled!=original)scaled.recycle();
        return copy;
    }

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

    private static String sha256(byte[] value) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(value);
        StringBuilder hex = new StringBuilder(digest.length * 2);
        for (byte item : digest) hex.append(String.format(Locale.ROOT, "%02x", item & 0xff));
        return hex.toString();
    }

    private static boolean isSupportedDestination(String destination) {
        return "document".equals(destination)
                || "script".equals(destination)
                || "module".equals(destination)
                || "stylesheet".equals(destination)
                || "svg".equals(destination)
                || "image".equals(destination)
                || "engine-image".equals(destination)
                || "fetch".equals(destination)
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
        URI uri = new URI(rawUrl.trim());
        String scheme = uri.getScheme();
        if (!uri.isAbsolute() || scheme == null
                || !("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
                || uri.getHost() == null || uri.getHost().isEmpty()
                || uri.getRawUserInfo() != null) {
            throw new IOException("Only absolute HTTP(S) URLs without user-info are supported"
                    + " [absolute=" + uri.isAbsolute()
                    + ", scheme=" + (scheme == null ? "none" : scheme)
                    + ", host=" + (uri.getHost() == null ? "missing" : "present")
                    + ", userInfo=" + (uri.getRawUserInfo() == null ? "none" : "present") + "]");
        }
        // URI.normalize() merges empty path segments, which are significant
        // to HTTP servers. Resolve literal dot segments without merging the
        // other segments or decoding percent-escaped path/query bytes.
        String rawPath = uri.getRawPath();
        String path = removeHttpDotSegments(rawPath == null ? "" : rawPath);
        URI pathPreserved = new URI(uri.getScheme()+"://"+uri.getRawAuthority()+path+
                (uri.getRawQuery()==null?"":"?"+uri.getRawQuery()));
        String normalized = pathPreserved.toASCIIString();
        int fragmentStart = normalized.indexOf('#');
        if (fragmentStart >= 0) normalized = normalized.substring(0, fragmentStart);
        return new URI(normalized);
    }

    /** RFC 3986 path resolution, preserving empty segments and escaped octets. */
    private static String removeHttpDotSegments(String path) {
        if (path.isEmpty()) return path;
        String[] parts=path.split("/",-1);
        java.util.ArrayList<String> segments=new java.util.ArrayList<>();
        for (int i=0;i<parts.length;i++) {
            String part=parts[i];
            if (".".equals(part)) {
                if(i==parts.length-1)segments.add("");
            } else if ("..".equals(part)) {
                if(segments.size()>1)segments.remove(segments.size()-1);
                if(i==parts.length-1)segments.add("");
            } else segments.add(part);
        }
        String result=String.join("/",segments);
        return result.isEmpty()&&path.startsWith("/")?"/":result;
    }

    private static URI resolveHttpRedirect(URI base,String location) throws Exception {
        URI ref=new URI(location);
        if(ref.isAbsolute())return normalizeHttpUri(ref.toString());
        if(ref.getRawAuthority()!=null)return normalizeHttpUri(base.getScheme()+":"+ref.toString());
        String basePath=base.getRawPath();
        if(basePath==null||basePath.isEmpty())basePath="/";
        String path=ref.getRawPath();
        String query=ref.getRawQuery();
        if(path==null||path.isEmpty()){
            // Java URI.resolve("?q=...") incorrectly drops the last segment.
            // An empty-path reference retains it; only its supplied query changes.
            path=basePath;
            if(query==null)query=base.getRawQuery();
        }else if(!path.startsWith("/")){
            path=basePath.substring(0,basePath.lastIndexOf('/')+1)+path;
        }
        return normalizeHttpUri(base.getScheme()+"://"+base.getRawAuthority()+path+
                (query==null?"":"?"+query));
    }

    private static int remainingTimeoutMillis(long deadlineNanos) throws IOException {
        long remainingNanos = deadlineNanos - System.nanoTime();
        if (remainingNanos <= 0) throw new IOException("Android resource request timed out");
        long remainingMillis = (remainingNanos + 999_999L) / 1_000_000L;
        return (int) Math.max(1L, Math.min(Integer.MAX_VALUE, remainingMillis));
    }

    private static byte[] readBoundedBody(HttpURLConnection connection, int status,
                                          long deadlineNanos, int maxBodyBytes) throws IOException {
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
                if (Thread.currentThread().isInterrupted()) throw new IOException("Android page fetch was cancelled");
                total += count;
                if (total > maxBodyBytes) {
                    throw new IOException("Android resource response exceeds its size limit");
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
        cancelPageResourceRequestsForRuntime(handle);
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

    private static native long nativeCreate(long memoryLimitBytes, long stackLimitBytes,
                                           long guestMemoryLimitBytes, long guestStackLimitBytes,
                                           long guestTimeBudgetMs);
    private static native String nativeEvaluate(long handle, String source, String filename, long timeBudgetMs, boolean awaitPromise);
    private static native String nativeMemoryUsage(long handle);
    private static native int nativeNavigationHintState(long handle);
    private static native void nativeDestroy(long handle);
}