package dev.aurora.browser;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.Debug;
import android.util.Log;
import android.view.Choreographer;

import com.aurora.runtime.NativeQuickJsRuntime;

import org.json.JSONObject;
import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.FutureTask;
import java.util.Map;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.ArrayDeque;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeoutException;

/** Loads bundled Aurora JavaScript and a local HTML page on one confined QuickJS thread. */
final class AuroraNativePageLoader implements AutoCloseable {
    interface Callback {
        void onDisplayList(DisplayList displayList);
        void onError(String message);
        default void onNavigationRequested(String address) {}
        default void onTextInputState(String json) {}
    }

    private static final long EVALUATION_BUDGET_MS = 40_000;
    private static final long PAGE_MEMORY_LIMIT_BYTES = 64L * 1024L * 1024L;
    private static final int MAX_ASSET_BYTES = 4 * 1024 * 1024;
    private final Context appContext;
    private final ThreadPoolExecutor runtimeThread = new ThreadPoolExecutor(
            1, 1, 0L, TimeUnit.MILLISECONDS, new ArrayBlockingQueue<>(16), runnable -> {
                Thread thread = new Thread(runnable, "aurora-quickjs");
                thread.setDaemon(true);
                return thread;
            }, new ThreadPoolExecutor.AbortPolicy());
    private final AtomicBoolean closed = new AtomicBoolean(false);
    private final AtomicLong pageGeneration = new AtomicLong();
    private final AtomicLong scrollFrameCount = new AtomicLong();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Map<Integer, Choreographer.FrameCallback> pendingFrameCallbacks = new ConcurrentHashMap<>();
    private final Map<Integer, ScheduledTimer> pendingTimers = new ConcurrentHashMap<>();
    private final Object schedulerTraceLock = new Object();
    private final ArrayDeque<String> schedulerTrace = new ArrayDeque<>();
    private static final int MAX_SCHEDULER_TRACE = 64;
    private boolean frameSchedulingEnabled = true;
    private volatile boolean pageVisible = true;
    private volatile Callback currentPageCallback;
    private final Object scrollLock = new Object();
    private final Object viewportLock = new Object();
    private float pendingScrollX;
    private float pendingScrollY;
    private float pendingScrollDeltaX;
    private float pendingScrollDeltaY;
    private boolean pendingScrollDispatchWheel;
    private boolean pendingScrollInput;
    private long pendingScrollGeneration;
    private Callback pendingScrollCallback;
    private String pendingScrollPointerMovesJson = "[]";
    private boolean scrollDrainQueued;
    private float pendingViewportWidth;
    private float pendingViewportHeight;
    private volatile float pageViewportWidth;
    private volatile float pageViewportHeight;
    private long pendingViewportGeneration;
    private Callback pendingViewportCallback;
    private boolean viewportDrainQueued;
    private NativeQuickJsRuntime runtime;
    private volatile boolean pageLoaded;

    private static final class ScheduledTimer {
        final int id;
        final long delayMs;
        final boolean repeat;
        final long generation;
        volatile boolean cancelled;
        Runnable runnable;

        ScheduledTimer(int id, long delayMs, boolean repeat, long generation) {
            this.id = id;
            this.delayMs = Math.max(1, Math.min(86_400_000, delayMs));
            this.repeat = repeat;
            this.generation = generation;
        }
    }

    private static final class ScrollInput {
        final float x;
        final float y;
        final float deltaX;
        final float deltaY;
        final boolean dispatchWheel;
        final boolean hasScroll;
        final String pointerMovesJson;
        final long generation;
        final Callback callback;

        ScrollInput(float x, float y, float deltaX, float deltaY, boolean dispatchWheel,
                    boolean hasScroll, String pointerMovesJson, long generation, Callback callback) {
            this.x = x;
            this.y = y;
            this.deltaX = deltaX;
            this.deltaY = deltaY;
            this.dispatchWheel = dispatchWheel;
            this.hasScroll = hasScroll;
            this.pointerMovesJson = pointerMovesJson;
            this.generation = generation;
            this.callback = callback;
        }
    }

    AuroraNativePageLoader(Context context) {
        appContext = context.getApplicationContext();
        NativeQuickJsRuntime.setWebFontCacheDirectory(new File(appContext.getCacheDir(), "aurora-web-fonts"));
        NativeQuickJsRuntime.setLocalStorageContext(appContext);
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
        final long generation = pageGeneration.incrementAndGet();
        traceScheduler("document-generation", 0, generation, "url=" + url);
        cancelCallbacksBeforeGeneration(generation);
        currentPageCallback = callback;
        pageViewportWidth = widthCssPx;
        pageViewportHeight = heightCssPx;
        pageLoaded = false;
        runtimeThread.getQueue().clear(); // Only the latest requested page remains queued.
        synchronized (scrollLock) {
            pendingScrollCallback = null;
            pendingScrollDeltaX = 0;
            pendingScrollDeltaY = 0;
            pendingScrollInput = false;
            pendingScrollPointerMovesJson = "[]";
            scrollDrainQueued = false;
        }
        synchronized (viewportLock) {
            pendingViewportCallback = null;
            viewportDrainQueued = false;
        }
        executeTask(callback, () -> {
            if (closed.get() || generation != pageGeneration.get()) return;
            try {
                ensureRuntimeLoaded();
                applyPageVisibility();
                String pageHtml = bundledFixture ? readAsset("fixtures/hello.html") : html;
                String htmlArgument = pageHtml == null ? "null" : JSONObject.quote(pageHtml);
                String expression = "AuroraAndroid.load(" + htmlArgument + ","
                        + finiteJsNumber(widthCssPx) + "," + finiteJsNumber(heightCssPx) + ","
                        + JSONObject.quote(url) + ")";
                String json = runtime.evaluateAwaitingPromise(expression, "load.html.js", EVALUATION_BUDGET_MS);
                if (dispatchPendingNavigation(callback)) return;
                if (json == null || !json.trim().startsWith("[")) {
                    throw new IllegalStateException("Aurora returned no JSON display-list array");
                }
                DisplayList displayList = DisplayList.parse(json);
                pageLoaded = true;
                if (generation == pageGeneration.get()) {
                    callback.onDisplayList(displayList);
                    callback.onTextInputState(runtime.evaluate(
                            "AuroraAndroid.textInputState()", "android-text-input-state.js", EVALUATION_BUDGET_MS));
                }
            } catch (Exception | LinkageError error) {
                pageLoaded = false;
                if (generation == pageGeneration.get()) {
                    callback.onError(withMemoryDiagnostic("load.html.js", error));
                }
            }
        });
    }

    void scrollAt(float x, float y, float deltaX, float deltaY, boolean dispatchWheel,
                  String pointerMovesJson, Callback callback) {
        if (closed.get()) return;
        if (pointerMovesJson != null && pointerMovesJson.length() > 8_192) {
            callback.onError("Android pointer move batch exceeds its limit");
            return;
        }
        boolean scheduleDrain = false;
        synchronized (scrollLock) {
            pendingScrollInput = true;
            pendingScrollX = x;
            pendingScrollY = y;
            pendingScrollDeltaX = clampScrollDelta(pendingScrollDeltaX + deltaX);
            pendingScrollDeltaY = clampScrollDelta(pendingScrollDeltaY + deltaY);
            pendingScrollDispatchWheel |= dispatchWheel;
            pendingScrollGeneration = pageGeneration.get();
            pendingScrollCallback = callback;
            pendingScrollPointerMovesJson = pointerMovesJson == null ? "[]" : pointerMovesJson;
            if (!scrollDrainQueued) {
                scrollDrainQueued = true;
                scheduleDrain = true;
            }
        }
        if (scheduleDrain) {
            if (!executeTask(callback, this::drainScrollInput)) {
                synchronized (scrollLock) {
                    pendingScrollCallback = null;
                    pendingScrollDeltaX = 0;
                    pendingScrollDeltaY = 0;
                    pendingScrollDispatchWheel = false;
                    pendingScrollInput = false;
                    pendingScrollPointerMovesJson = "[]";
                    scrollDrainQueued = false;
                }
            }
        }
    }

    void tapAt(float x, float y, Callback callback) {
        evaluateInput("AuroraAndroid.tapAt(" + finiteJsCoordinate(x) + ","
                + finiteJsCoordinate(y) + ")", "android-tap.js", true, callback);
    }

    void pointerEvents(String type, String pointerEventsJson, Callback callback) {
        if (!("pointerdown".equals(type) || "pointerup".equals(type) || "pointercancel".equals(type))) {
            callback.onError("Unsupported Android pointer event");
            return;
        }
        if (pointerEventsJson == null || pointerEventsJson.length() > 8_192) {
            callback.onError("Android pointer event batch exceeds its limit");
            return;
        }
        evaluateInput("AuroraAndroid.pointerEvents(" + JSONObject.quote(type) + ",JSON.parse("
                + JSONObject.quote(pointerEventsJson) + "))", "android-pointer.js", false, callback);
    }

    void commitText(String text, Callback callback) {
        evaluateInput("AuroraAndroid.commitText(" + JSONObject.quote(boundedInputText(text)) + ")",
                "android-ime-commit.js", false, callback);
    }

    void setComposingText(String text, Callback callback) {
        evaluateInput("AuroraAndroid.setComposingText(" + JSONObject.quote(boundedInputText(text)) + ")",
                "android-ime-compose.js", false, callback);
    }

    void finishComposingText(Callback callback) {
        evaluateInput("AuroraAndroid.finishComposingText()", "android-ime-finish-compose.js", false, callback);
    }

    void deleteSurroundingText(int beforeLength, int afterLength, Callback callback) {
        evaluateInput("AuroraAndroid.deleteSurroundingText(" + boundedInputLength(beforeLength) + ","
                + boundedInputLength(afterLength) + ")", "android-ime-delete.js", false, callback);
    }

    void setTextSelection(int start, int end, Callback callback) {
        evaluateInput("AuroraAndroid.setTextSelection(" + boundedInputLength(start) + ","
                + boundedInputLength(end) + ")", "android-ime-selection.js", false, callback);
    }

    void dispatchKey(String key, String code, Callback callback) {
        evaluateInput("AuroraAndroid.dispatchKey(" + JSONObject.quote(boundedKey(key)) + ","
                + JSONObject.quote(boundedKey(code)) + ")", "android-ime-key.js", false, callback);
    }

    void setViewport(float widthCssPx, float heightCssPx, Callback callback) {
        if (closed.get()) return;
        pageViewportWidth = widthCssPx;
        pageViewportHeight = heightCssPx;
        boolean scheduleDrain = false;
        synchronized (viewportLock) {
            pendingViewportWidth = widthCssPx;
            pendingViewportHeight = heightCssPx;
            pendingViewportGeneration = pageGeneration.get();
            pendingViewportCallback = callback;
            if (!viewportDrainQueued) {
                viewportDrainQueued = true;
                scheduleDrain = true;
            }
        }
        if (scheduleDrain && !executeTask(callback, this::drainViewportChanges)) {
            synchronized (viewportLock) {
                pendingViewportCallback = null;
                viewportDrainQueued = false;
            }
        }
    }

    private void drainScrollInput() {
        ScrollInput input;
        synchronized (scrollLock) {
            if (closed.get() || pendingScrollCallback == null) {
                pendingScrollCallback = null;
                pendingScrollPointerMovesJson = "[]";
                pendingScrollDeltaX = 0;
                pendingScrollDeltaY = 0;
                pendingScrollDispatchWheel = false;
                pendingScrollInput = false;
                scrollDrainQueued = false;
                return;
            }
            input = new ScrollInput(pendingScrollX, pendingScrollY,
                    pendingScrollDeltaX, pendingScrollDeltaY,
                    pendingScrollDispatchWheel, pendingScrollInput, pendingScrollPointerMovesJson,
                    pendingScrollGeneration, pendingScrollCallback);
            pendingScrollCallback = null;
            pendingScrollDeltaX = 0;
            pendingScrollDeltaY = 0;
            pendingScrollDispatchWheel = false;
            pendingScrollInput = false;
            pendingScrollPointerMovesJson = "[]";
        }
        if (input.generation == pageGeneration.get() && runtime != null && pageLoaded) {
            try {
                StringBuilder expression = new StringBuilder();
                if (input.hasScroll) {
                    expression.append("AuroraAndroid.scrollAt(").append(finiteJsCoordinate(input.x)).append(',')
                            .append(finiteJsCoordinate(input.y)).append(',').append(finiteJsCoordinate(input.deltaX)).append(',')
                            .append(finiteJsCoordinate(input.deltaY)).append(',').append(input.dispatchWheel)
                            .append(",JSON.parse(").append(JSONObject.quote(input.pointerMovesJson)).append("))");
                }
                String result = runtime.evaluate(expression.toString(), "android-scroll.js", EVALUATION_BUDGET_MS);
                if (dispatchPendingNavigation(input.callback)) return;
                DisplayList displayList = DisplayList.parse(result);
                input.callback.onDisplayList(displayList);
                if (input.dispatchWheel) scrollFrameCount.incrementAndGet();
            } catch (Exception | LinkageError error) {
                String message = withMemoryDiagnostic("android-scroll.js", error);
                input.callback.onError(message);
            }
        }
        rescheduleScrollDrainIfNeeded();
    }

    private void drainViewportChanges() {
        float width;
        float height;
        long generation;
        Callback callback;
        synchronized (viewportLock) {
            if (closed.get() || pendingViewportCallback == null) {
                pendingViewportCallback = null;
                viewportDrainQueued = false;
                return;
            }
            width = pendingViewportWidth;
            height = pendingViewportHeight;
            generation = pendingViewportGeneration;
            callback = pendingViewportCallback;
            pendingViewportCallback = null;
        }
        if (generation == pageGeneration.get() && pageLoaded) {
            try {
                String expression = "AuroraAndroid.setViewport(" + finiteJsNumber(width) + ","
                        + finiteJsNumber(height) + ")";
                String result = runtime.evaluate(expression, "android-resize.js", EVALUATION_BUDGET_MS);
                if (dispatchPendingNavigation(callback)) return;
                callback.onDisplayList(DisplayList.parse(result));
            } catch (Exception | LinkageError error) {
                callback.onError(withMemoryDiagnostic("android-resize.js", error));
            }
        }
        rescheduleViewportDrainIfNeeded();
    }

    private void rescheduleScrollDrainIfNeeded() {
        Callback callback;
        synchronized (scrollLock) {
            if (closed.get() || pendingScrollCallback == null) {
                pendingScrollCallback = null;
                pendingScrollPointerMovesJson = "[]";
                pendingScrollDeltaX = 0;
                pendingScrollDeltaY = 0;
                pendingScrollDispatchWheel = false;
                pendingScrollInput = false;
                scrollDrainQueued = false;
                return;
            }
            callback = pendingScrollCallback;
        }
        if (!executeTask(callback, this::drainScrollInput)) {
            synchronized (scrollLock) {
                pendingScrollCallback = null;
                pendingScrollPointerMovesJson = "[]";
                pendingScrollDeltaX = 0;
                pendingScrollDeltaY = 0;
                pendingScrollDispatchWheel = false;
                pendingScrollInput = false;
                scrollDrainQueued = false;
            }
        }
    }

    private void rescheduleViewportDrainIfNeeded() {
        Callback callback;
        synchronized (viewportLock) {
            if (closed.get() || pendingViewportCallback == null) {
                pendingViewportCallback = null;
                viewportDrainQueued = false;
                return;
            }
            callback = pendingViewportCallback;
        }
        if (!executeTask(callback, this::drainViewportChanges)) {
            synchronized (viewportLock) {
                pendingViewportCallback = null;
                viewportDrainQueued = false;
            }
        }
    }

    private static float clampScrollDelta(float delta) {
        if (Float.isNaN(delta)) return 0;
        if (delta > 1_000_000f) return 1_000_000f;
        if (delta < -1_000_000f) return -1_000_000f;
        return delta;
    }

    private static String boundedInputText(String text) {
        if (text == null) return "";
        return text.length() <= 4096 ? text : text.substring(0, 4096);
    }

    private static int boundedInputLength(int length) {
        return Math.max(0, Math.min(65_536, length));
    }

    private static String boundedKey(String key) {
        if (key == null) return "";
        return key.length() <= 64 ? key : key.substring(0, 64);
    }

    private String withMemoryDiagnostic(String source, Throwable error) {
        String detail = error.getMessage() == null ? "<no message>" : error.getMessage();
        String message = source + ": " + error.getClass().getSimpleName() + ": " + detail;
        if (runtime != null) {
            try {
                message += " (QuickJS heap " + runtime.memoryUsage() + ")";
            } catch (RuntimeException ignored) {
                // Keep the source and Java/QuickJS exception details if memory stats are unavailable.
            }
        }
        return message;
    }

    long scrollFrameCount() {
        return scrollFrameCount.get();
    }

    String memoryUsageForTesting() throws Exception {
        FutureTask<String> snapshot = new FutureTask<>(() ->
                runtime == null ? "QuickJS runtime unavailable" : runtime.memoryUsage());
        runtimeThread.execute(snapshot);
        return snapshot.get(10, TimeUnit.SECONDS);
    }

    private void evaluateInput(String expression, String filename, boolean includesNavigation,
                              Callback callback) {
        if (closed.get()) {
            callback.onError("Aurora bridge is closed");
            return;
        }
        final long generation = pageGeneration.get();
        executeTask(callback, () -> {
            if (closed.get() || generation != pageGeneration.get()) return;
            try {
                if (runtime == null) throw new IllegalStateException("No Aurora page is loaded");
                String result = runtime.evaluate(expression, filename, EVALUATION_BUDGET_MS);
                if (!includesNavigation && dispatchPendingNavigation(callback)) return;
                if (includesNavigation) {
                    int separator = result == null ? -1 : result.indexOf('\n');
                    if (separator < 0) throw new IllegalStateException("Aurora tap returned an invalid response");
                    Object navigation = new org.json.JSONTokener(result.substring(0, separator)).nextValue();
                    if (navigation instanceof String && !((String) navigation).isEmpty()) {
                        callback.onNavigationRequested((String) navigation);
                        return;
                    }
                    String commands = result.substring(separator + 1);
                    if (!commands.trim().startsWith("[")) {
                        throw new IllegalStateException("Aurora tap returned no display-list array");
                    }
                    callback.onDisplayList(DisplayList.parse(commands));
                    callback.onTextInputState(runtime.evaluate(
                            "AuroraAndroid.textInputState()", "android-text-input-state.js", EVALUATION_BUDGET_MS));
                    return;
                }
                if (result == null || !result.trim().startsWith("[")) {
                    throw new IllegalStateException("Aurora input returned no JSON display-list array");
                }
                callback.onDisplayList(DisplayList.parse(result));
                callback.onTextInputState(runtime.evaluate(
                        "AuroraAndroid.textInputState()", "android-text-input-state.js", EVALUATION_BUDGET_MS));
            } catch (Exception | LinkageError error) {
                callback.onError(withMemoryDiagnostic(filename, error));
            }
        });
    }

    private boolean executeTask(Callback callback, Runnable task) {
        try {
            runtimeThread.execute(task);
            return true;
        } catch (RejectedExecutionException rejected) {
            callback.onError("Aurora is busy processing the current page; try again shortly.");
            return false;
        }
    }

    private boolean dispatchPendingNavigation(Callback callback) {
        if (runtime == null || callback == null) return false;
        String address = runtime.evaluate("AuroraAndroid.consumeNavigation()",
                "android-consume-navigation.js", EVALUATION_BUDGET_MS);
        if (address == null || address.isEmpty() || "null".equals(address)) return false;
        callback.onNavigationRequested(address);
        return true;
    }

    void setFrameSchedulingEnabled(boolean enabled) {
        runOnMainThread(() -> {
            if (frameSchedulingEnabled == enabled) return;
            frameSchedulingEnabled = enabled;
            pageVisible = enabled;
            if (closed.get()) return;
            Choreographer choreographer = Choreographer.getInstance();
            for (Choreographer.FrameCallback callback : pendingFrameCallbacks.values()) {
                if (enabled) choreographer.postFrameCallback(callback);
                else choreographer.removeFrameCallback(callback);
            }
            schedulePageVisibilityUpdate();
        });
    }

    private void schedulePageVisibilityUpdate() {
        if (closed.get()) return;
        try {
            runtimeThread.execute(() -> {
                try { applyPageVisibility(); }
                catch (RuntimeException ignored) { /* Visibility updates must not interrupt Activity lifecycle. */ }
            });
        } catch (RejectedExecutionException ignored) {
            // The loader is already shutting down.
        }
    }

    private void applyPageVisibility() {
        if (closed.get() || runtime == null) return;
        String state = pageVisible ? "visible" : "hidden";
        runtime.evaluate("AuroraAndroid.setVisibilityState(" + JSONObject.quote(state) + ")",
                "android-document-visibility.js", 2_000);
        Callback callback = currentPageCallback;
        if (!pageLoaded || callback == null) return;
        String displayList = runtime.evaluate("AuroraAndroid.setViewport(" + finiteJsNumber(pageViewportWidth) + ","
                + finiteJsNumber(pageViewportHeight) + ")", "android-document-visibility-repaint.js", 2_000);
        if (displayList != null && displayList.trim().startsWith("[")) {
            try {
                callback.onDisplayList(DisplayList.parse(displayList));
            } catch (org.json.JSONException parseError) {
                throw new IllegalStateException("Aurora returned an invalid visibility repaint", parseError);
            }
        }
    }

    private void runOnMainThread(Runnable action) {
        if (Looper.myLooper() == Looper.getMainLooper()) action.run();
        else mainHandler.post(action);
    }

    private void cancelCallbacksBeforeGeneration(long generation) {
        runOnMainThread(() -> {
            for (ScheduledTimer timer : new java.util.ArrayList<>(pendingTimers.values())) {
                if (timer.generation >= generation) continue;
                cancelTimerOnMain(timer.id);
                traceScheduler("timer-generation-cancel", timer.id, timer.generation,
                        "newGeneration=" + generation);
            }
            Choreographer choreographer = Choreographer.getInstance();
            int cancelledFrames = pendingFrameCallbacks.size();
            for (Choreographer.FrameCallback callback : pendingFrameCallbacks.values()) {
                choreographer.removeFrameCallback(callback);
            }
            pendingFrameCallbacks.clear();
            if (cancelledFrames > 0) {
                traceScheduler("frame-generation-cancel", 0, generation,
                        "cancelledCount=" + cancelledFrames);
            }
        });
    }

    String schedulerDiagnostics() {
        JSONArray events = new JSONArray();
        synchronized (schedulerTraceLock) {
            for (String event : schedulerTrace) {
                try { events.put(new JSONObject(event)); }
                catch (org.json.JSONException ignored) { events.put(event); }
            }
        }
        JSONObject snapshot = new JSONObject();
        try {
            snapshot.put("schemaVersion", 1);
            snapshot.put("pageGeneration", pageGeneration.get());
            snapshot.put("closed", closed.get());
            snapshot.put("pageLoaded", pageLoaded);
            snapshot.put("pendingTimerCount", pendingTimers.size());
            snapshot.put("pendingFrameCount", pendingFrameCallbacks.size());
            long currentGeneration = pageGeneration.get();
            int currentTimers = 0;
            for (ScheduledTimer timer : pendingTimers.values()) if (timer.generation == currentGeneration) currentTimers++;
            snapshot.put("currentGenerationTimerCount", currentTimers);
            snapshot.put("generationScoped", true);
            snapshot.put("events", events);
        } catch (org.json.JSONException ignored) {
            return "{\"schemaVersion\":1,\"error\":\"diagnostic serialization failed\"}";
        }
        return snapshot.toString();
    }

    String qualificationRuntimeDiagnostics() throws Exception {
        FutureTask<String> task = new FutureTask<>(() -> {
            JSONObject snapshot = new JSONObject();
            snapshot.put("pageGeneration", pageGeneration.get());
            snapshot.put("closed", closed.get());
            snapshot.put("scheduler", new JSONObject(schedulerDiagnostics()));
            if (runtime == null) {
                snapshot.put("pendingQuickJsJobs", JSONObject.NULL);
                snapshot.put("pageErrors", JSONObject.NULL);
            } else {
                snapshot.put("pendingQuickJsJobs", new JSONObject(runtime.pendingJobDiagnostics()));
                String errors = runtime.evaluate("JSON.stringify(AuroraAndroid.getPageErrors())",
                        "js1d-page-errors-diagnostic.js", 2_000);
                snapshot.put("pageErrors", errors == null || errors.length() > 4096
                        ? "unavailable-or-over-limit" : new JSONArray(errors));
            }
            return snapshot.toString();
        });
        runtimeThread.execute(task);
        return task.get(10, TimeUnit.SECONDS);
    }

    String qualificationBegin() throws Exception {
        FutureTask<String> task = new FutureTask<>(() -> {
            if (runtime == null || !pageLoaded) throw new IllegalStateException("No loaded page for qualification measurement");
            runtime.beginQualificationMeasurement(pageGeneration.get());
            return "generation=" + pageGeneration.get();
        });
        runtimeThread.execute(task);
        return task.get(10, TimeUnit.SECONDS);
    }

    String qualificationClearDocument() throws Exception {
        FutureTask<String> task = new FutureTask<>(() -> {
            if (runtime == null) throw new IllegalStateException("Native runtime is unavailable");
            runtime.evaluate("AuroraAndroid.close()", "js1d-qualification-clear-document.js", EVALUATION_BUDGET_MS);
            pageLoaded = false;
            return schedulerDiagnostics();
        });
        runtimeThread.execute(task);
        return task.get(10, TimeUnit.SECONDS);
    }

    String qualificationEnd() throws Exception {
        FutureTask<String> task = new FutureTask<>(() -> {
            if (runtime == null) throw new IllegalStateException("Native runtime is unavailable");
            return runtime.endQualificationMeasurement();
        });
        runtimeThread.execute(task);
        return task.get(10, TimeUnit.SECONDS);
    }

    String qualificationSnapshot(String stage) throws Exception {
        FutureTask<String> task = new FutureTask<>(() -> {
            JSONObject snapshot = new JSONObject();
            snapshot.put("stage", stage);
            snapshot.put("documentGeneration", pageGeneration.get());
            snapshot.put("closed", closed.get());
            snapshot.put("pageLoaded", pageLoaded);
            snapshot.put("hostScheduler", new JSONObject(schedulerDiagnostics()));
            if (runtime != null) {
                String ownership = runtime.evaluate("JSON.stringify(AuroraAndroid.qualificationOwnershipSnapshot())",
                        "js1d-qualification-ownership.js", EVALUATION_BUDGET_MS);
                if (ownership == null || ownership.length() > 16384) throw new IllegalStateException("Ownership snapshot is missing or oversized");
                snapshot.put("engineOwnership", new JSONObject(ownership));
                snapshot.put("quickJsMemory", runtime.memoryUsage());
                snapshot.put("nativeHeapAllocatedBytes", Debug.getNativeHeapAllocatedSize());
                snapshot.put("processPssKb", Debug.getPss());
            } else {
                snapshot.put("engineOwnership", JSONObject.NULL);
                snapshot.put("quickJsMemory", JSONObject.NULL);
                snapshot.put("nativeHeapAllocatedBytes", Debug.getNativeHeapAllocatedSize());
                snapshot.put("processPssKb", Debug.getPss());
            }
            return snapshot.toString();
        });
        runtimeThread.execute(task);
        return task.get(10, TimeUnit.SECONDS);
    }

    String qualificationDisposeAndSnapshot() throws Exception {
        close();
        if (!runtimeThread.awaitTermination(10, TimeUnit.SECONDS)) throw new TimeoutException("Runtime disposal did not finish");
        CountDownLatch mainThreadBarrier = new CountDownLatch(1);
        mainHandler.post(mainThreadBarrier::countDown);
        if (!mainThreadBarrier.await(10, TimeUnit.SECONDS)) throw new TimeoutException("Main-thread scheduler disposal did not finish");
        JSONObject snapshot = new JSONObject();
        snapshot.put("stage", "after-disposal");
        snapshot.put("documentGeneration", pageGeneration.get());
        snapshot.put("closed", closed.get());
        snapshot.put("pageLoaded", pageLoaded);
        snapshot.put("pendingTimerCount", pendingTimers.size());
        snapshot.put("pendingFrameCount", pendingFrameCallbacks.size());
        snapshot.put("engineOwnership", JSONObject.NULL);
        snapshot.put("nativeHeapAllocatedBytes", Debug.getNativeHeapAllocatedSize());
        snapshot.put("processPssKb", Debug.getPss());
        return snapshot.toString();
    }

    private void traceScheduler(String phase, int id, long generation, String detail) {
        JSONObject event = new JSONObject();
        try {
            event.put("phase", phase);
            event.put("id", id);
            event.put("generation", generation);
            event.put("monotonicNanos", SystemClock.elapsedRealtimeNanos());
            event.put("detail", detail.length() > 512 ? detail.substring(0, 512) : detail);
        } catch (org.json.JSONException ignored) {
            return;
        }
        String serialized = event.toString();
        synchronized (schedulerTraceLock) {
            if (schedulerTrace.size() >= MAX_SCHEDULER_TRACE) schedulerTrace.removeFirst();
            schedulerTrace.addLast(serialized);
        }
        Log.i("AuroraJsScheduler", serialized);
    }

    private static String summarizeSchedulerResult(String result) {
        if (result == null) return "null";
        String trimmed = result.trim();
        return "length=" + result.length() + ",displayList=" + trimmed.startsWith("[")
                + ",classListMarker=" + result.contains("JS1D_NATIVE_CLASSLIST:");
    }

    private static String describeSchedulerError(Throwable error) {
        String message = error.getMessage() == null ? "" : error.getMessage();
        if (message.length() > 512) message = message.substring(0, 512);
        return "type=" + error.getClass().getName() + ",message=" + message;
    }

    private void postNativeFrame(int id) {
        postNativeFrame(id, pageGeneration.get());
    }

    private void postNativeFrame(int id, long generation) {
        if (closed.get()) return;
        traceScheduler("frame-request", id, generation, "");
        runOnMainThread(() -> {
            if (closed.get() || generation != pageGeneration.get() || pendingFrameCallbacks.containsKey(id)) {
                traceScheduler("frame-rejected", id, generation, "currentGeneration=" + pageGeneration.get());
                return;
            }
            Choreographer.FrameCallback callback = new Choreographer.FrameCallback() {
                @Override
                public void doFrame(long frameTimeNanos) {
                    if (pendingFrameCallbacks.get(id) != this) return;
                    if (!frameSchedulingEnabled) return;
                    pendingFrameCallbacks.remove(id);
                    if (closed.get()) return;
                    traceScheduler("frame-due", id, generation, "frameTimeNanos=" + frameTimeNanos);
                    Runnable dispatch = () -> dispatchScheduledFrame(id, generation, System.currentTimeMillis());
                    try {
                        runtimeThread.execute(dispatch);
                    } catch (RejectedExecutionException rejected) {
                        if (currentPageCallback != null) {
                            currentPageCallback.onError("Aurora is busy; animation frame was delayed.");
                        }
                        mainHandler.postDelayed(() -> postNativeFrame(id, generation), 32);
                    }
                }
            };
            pendingFrameCallbacks.put(id, callback);
            if (frameSchedulingEnabled) Choreographer.getInstance().postFrameCallback(callback);
        });
    }

    private void cancelNativeFrame(int id) {
        runOnMainThread(() -> {
            Choreographer.FrameCallback callback = pendingFrameCallbacks.remove(id);
            if (callback != null) Choreographer.getInstance().removeFrameCallback(callback);
        });
    }

    private void dispatchScheduledFrame(int id, long generation, long timestamp) {
        if (closed.get() || generation != pageGeneration.get() || !pageLoaded || runtime == null) {
            traceScheduler("frame-suppressed", id, generation, "currentGeneration=" + pageGeneration.get()
                    + ",pageLoaded=" + pageLoaded + ",runtime=" + (runtime != null));
            return;
        }
        Callback callback = currentPageCallback;
        if (callback == null) {
            traceScheduler("frame-suppressed", id, generation, "callback=null");
            return;
        }
        traceScheduler("frame-dispatch-start", id, generation, "timestamp=" + timestamp);
        try {
            String result = runtime.evaluate("AuroraAndroid.runScheduledFrame(" + id + "," + timestamp + ")",
                    "android-animation-frame.js", EVALUATION_BUDGET_MS);
            traceScheduler("frame-dispatch-result", id, generation, "result=" + summarizeSchedulerResult(result));
            if (dispatchPendingNavigation(callback)) return;
            if (result != null && result.trim().startsWith("[")) {
                callback.onDisplayList(DisplayList.parse(result));
            }
        } catch (Exception | LinkageError error) {
            traceScheduler("frame-dispatch-error", id, generation, describeSchedulerError(error));
            callback.onError(withMemoryDiagnostic("android-animation-frame.js", error));
        }
    }

    private void postNativeTimer(int id, long delayMs, boolean repeat) {
        if (closed.get()) {
            traceScheduler("timer-rejected", id, pageGeneration.get(), "closed=true");
            return;
        }
        long generation = pageGeneration.get();
        traceScheduler("timer-request", id, generation, "delayMs=" + delayMs + ",repeat=" + repeat);
        runOnMainThread(() -> {
            if (closed.get() || generation != pageGeneration.get()) {
                traceScheduler("timer-rejected", id, generation, "currentGeneration=" + pageGeneration.get()
                        + ",closed=" + closed.get());
                return;
            }
            cancelTimerOnMain(id);
            ScheduledTimer timer = new ScheduledTimer(id, delayMs, repeat, generation);
            pendingTimers.put(id, timer);
            traceScheduler("timer-registered", id, generation, "delayMs=" + timer.delayMs + ",repeat=" + repeat
                    + ",pending=" + pendingTimers.size());
            postTimerOnMain(timer);
        });
    }

    private void postTimerOnMain(ScheduledTimer timer) {
        if (timer.cancelled || closed.get() || pendingTimers.get(timer.id) != timer) return;
        timer.runnable = () -> {
            if (timer.cancelled || closed.get() || pendingTimers.get(timer.id) != timer) return;
            traceScheduler("timer-due", timer.id, timer.generation, "currentGeneration=" + pageGeneration.get());
            if (!timer.repeat) pendingTimers.remove(timer.id);
            try {
                traceScheduler("timer-dispatch-queued", timer.id, timer.generation, "");
                runtimeThread.execute(() -> dispatchScheduledTimer(timer));
            } catch (RejectedExecutionException rejected) {
                if (!timer.repeat) pendingTimers.remove(timer.id);
                if (currentPageCallback != null) {
                    currentPageCallback.onError("Aurora is busy; a page timer was skipped.");
                }
            }
        };
        mainHandler.postDelayed(timer.runnable, timer.delayMs);
    }

    private void dispatchScheduledTimer(ScheduledTimer timer) {
        if (closed.get() || timer.cancelled || timer.generation != pageGeneration.get() || runtime == null) {
            traceScheduler("timer-suppressed", timer.id, timer.generation,
                    "currentGeneration=" + pageGeneration.get() + ",cancelled=" + timer.cancelled
                            + ",runtime=" + (runtime != null));
            return;
        }
        traceScheduler("timer-dispatch-start", timer.id, timer.generation, "repeat=" + timer.repeat);
        try {
            String result = runtime.evaluate("AuroraAndroid.runScheduledTimer(" + timer.id + ")",
                    "android-page-timer.js", EVALUATION_BUDGET_MS);
            traceScheduler("timer-dispatch-result", timer.id, timer.generation,
                    "result=" + summarizeSchedulerResult(result));
            Callback callback = currentPageCallback;
            if (callback != null && dispatchPendingNavigation(callback)) return;
            if (callback != null && result != null && result.trim().startsWith("[")) {
                callback.onDisplayList(DisplayList.parse(result));
            }
        } catch (Exception | LinkageError error) {
            traceScheduler("timer-dispatch-error", timer.id, timer.generation, describeSchedulerError(error));
            if (currentPageCallback != null) currentPageCallback.onError(withMemoryDiagnostic("android-page-timer.js", error));
        } finally {
            if (timer.repeat && !timer.cancelled && !closed.get()) {
                mainHandler.post(() -> postTimerOnMain(timer));
            }
        }
    }

    private void cancelNativeTimer(int id) {
        runOnMainThread(() -> cancelTimerOnMain(id));
    }

    private void cancelTimerOnMain(int id) {
        ScheduledTimer timer = pendingTimers.remove(id);
        if (timer == null) return;
        timer.cancelled = true;
        if (timer.runnable != null) mainHandler.removeCallbacks(timer.runnable);
        traceScheduler("timer-cancelled", id, timer.generation, "pending=" + pendingTimers.size());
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
        NativeQuickJsRuntime created = new NativeQuickJsRuntime(
                PAGE_MEMORY_LIMIT_BYTES, NativeQuickJsRuntime.DEFAULT_STACK_LIMIT_BYTES);
        try {
            created.evaluate(bundle, "aurora-engine.js", EVALUATION_BUDGET_MS);
            created.setHostScheduler(new NativeQuickJsRuntime.HostScheduler() {
                @Override public void requestFrame(int id) { postNativeFrame(id); }
                @Override public void cancelFrame(int id) { cancelNativeFrame(id); }
                @Override public void scheduleTimer(int id, long delayMs, boolean repeat) {
                    postNativeTimer(id, delayMs, repeat);
                }
                @Override public void cancelTimer(int id) { cancelNativeTimer(id); }
            });
            String ready = created.evaluate(
                    "typeof AuroraAndroid === 'object' && typeof AuroraAndroid.load === 'function' "
                            + "&& typeof AuroraAndroid.setViewport === 'function' "
                            + "&& typeof AuroraAndroid.setVisibilityState === 'function' ? 'ready' : 'missing'",
                    "aurora-bridge-check.js", EVALUATION_BUDGET_MS);
            if (!"ready".equals(ready)) {
                throw new IllegalStateException("AuroraAndroid browser bridge is incomplete");
            }
            String nativeBridgeVisibility = created.evaluate(
                    "[typeof __auroraNativeResourceRequest, typeof __auroraNativeResourceStart, "
                            + "typeof __auroraNativeResourcePoll, typeof __auroraNativeResourceCancel, "
                            + "typeof __auroraNativeCanvasRead].join(',')",
                    "aurora-native-bridge-check.js", EVALUATION_BUDGET_MS);
            if (!"undefined,undefined,undefined,undefined,undefined".equals(nativeBridgeVisibility)) {
                throw new IllegalStateException("Android native resource or Canvas bridge leaked into the engine global scope");
            }
            String schedulerBridgeVisibility = created.evaluate(
                    "[typeof __auroraNativeRequestFrame, typeof __auroraNativeCancelFrame, "
                            + "typeof __auroraNativeScheduleTimer, typeof __auroraNativeCancelTimer].join(',')",
                    "aurora-scheduler-bridge-check.js", EVALUATION_BUDGET_MS);
            if (!"undefined,undefined,undefined,undefined".equals(schedulerBridgeVisibility)) {
                throw new IllegalStateException("Android native scheduler bridge leaked into the engine global scope");
            }
            runtime = created;
        } catch (RuntimeException | LinkageError error) {
            created.close();
            throw error;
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
        pageGeneration.incrementAndGet();
        pageLoaded = false;
        currentPageCallback = null;
        runOnMainThread(() -> {
            frameSchedulingEnabled = false;
            Choreographer choreographer = Choreographer.getInstance();
            for (Choreographer.FrameCallback callback : pendingFrameCallbacks.values()) {
                choreographer.removeFrameCallback(callback);
            }
            pendingFrameCallbacks.clear();
            for (ScheduledTimer timer : pendingTimers.values()) {
                timer.cancelled = true;
                if (timer.runnable != null) mainHandler.removeCallbacks(timer.runnable);
            }
            pendingTimers.clear();
        });
        runtimeThread.getQueue().clear();
        synchronized (scrollLock) {
            pendingScrollCallback = null;
            pendingScrollPointerMovesJson = "[]";
            pendingScrollDeltaX = 0;
            pendingScrollDeltaY = 0;
            pendingScrollDispatchWheel = false;
            pendingScrollInput = false;
            scrollDrainQueued = false;
        }
        synchronized (viewportLock) {
            pendingViewportCallback = null;
            viewportDrainQueued = false;
        }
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
