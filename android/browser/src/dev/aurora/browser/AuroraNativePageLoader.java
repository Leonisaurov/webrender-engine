package dev.aurora.browser;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.Choreographer;

import com.aurora.runtime.NativeQuickJsRuntime;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.HashMap;
import java.util.concurrent.FutureTask;
import java.util.Map;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/** Loads bundled Aurora JavaScript and a local HTML page on one confined QuickJS thread. */
final class AuroraNativePageLoader implements AutoCloseable {
    interface Callback {
        void onDisplayList(DisplayList displayList);
        void onError(String message);
        default void onNavigationRequested(String address) {}
        default void onFormPostRequested(String address, String body, String initiator, long generation) {
            onError("POST form navigation is unavailable in this view");
        }
        default void onFormResponseAddress(String address, long generation) {}
        default void onTextInputState(String json) {}
        default void onPageErrors(String json) {}
    }

    static final class RootScrollPosition {
        final long generation;
        final double x,y,maxX,maxY;
        RootScrollPosition(JSONObject json) throws org.json.JSONException {
            generation=json.getLong("generation");
            x=json.getDouble("x"); y=json.getDouble("y");
            maxX=json.getDouble("maxX"); maxY=json.getDouble("maxY");
            if(!inspectorNumber(generation)||!Double.isFinite(x)||!Double.isFinite(y)
                    ||!Double.isFinite(maxX)||!Double.isFinite(maxY)||maxX<0||maxY<0)
                throw new org.json.JSONException("Invalid root scroll position");
        }
        boolean same(RootScrollPosition other) {
            return other!=null&&other.generation==generation&&Math.abs(other.x-x)<0.01
                    &&Math.abs(other.y-y)<0.01&&Math.abs(other.maxX-maxX)<0.01&&Math.abs(other.maxY-maxY)<0.01;
        }
    }
    interface RootScrollListener {
        void onRootScroll(RootScrollPosition position,long referenceSerial);
        default void onRootScrollError(String message) {}
    }
    private static final class RootScrollRequest {
        final long page, epoch, generation, serial;
        final double x,y;
        RootScrollRequest(long page,long epoch,long generation,double x,double y,long serial) {
            this.page=page;this.epoch=epoch;this.generation=generation;this.x=x;this.y=y;this.serial=serial;
        }
    }
    private volatile RootScrollListener rootScrollListener;
    private volatile long rootListenerEpoch;
    private RootScrollPosition lastRootScrollPosition;
    private long lastRootReadMs;
    private final Object rootScrollLock=new Object();
    private RootScrollRequest pendingRootScroll;
    private long rootDrainGeneration=-1,rootDrainEpoch=-1;

    interface InspectorCallback {
        void onResult(String json);
        void onError(String message);
    }
    interface InspectorLifecycle {
        void onPageLoading();
        void onPageReady();
    }

    private volatile InspectorLifecycle inspectorLifecycle;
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
    private long admittedPostGeneration = -1;
    boolean isCurrentPage(long generation) {return !closed.get() && pageVisible && pageGeneration.get() == generation;}
    private final AtomicLong scrollFrameCount = new AtomicLong();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Map<Integer, Choreographer.FrameCallback> pendingFrameCallbacks = new HashMap<>();
    private final Map<Integer, ScheduledTimer> pendingTimers = new HashMap<>();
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
    private NativeMediaLabOwner nativeMediaLab;
    private long mediaLabReadyGeneration=-1,mediaLabActivatedGeneration=-1;private String mediaLabReadyFormat="indexed";
    void attachMediaLabSurface(AuroraSurfaceView surface){if(NativeMediaLabOwner.available(appContext))nativeMediaLab=new NativeMediaLabOwner(appContext,surface,this::mediaLabTick);}
    private void maybeActivateMediaLab(){
        if(nativeMediaLab==null||!pageVisible||!pageLoaded||mediaLabReadyGeneration!=pageGeneration.get()||mediaLabActivatedGeneration==mediaLabReadyGeneration)return;
        mediaLabActivatedGeneration=mediaLabReadyGeneration;
        try{nativeMediaLab.activate(runtime,mediaLabReadyGeneration,NativeMediaLabOwner.PAGE,mediaLabReadyFormat);}catch(Throwable error){nativeMediaLab.failed(error);throw new IllegalStateException("Native media lab activation",error);}
    }
    private void mediaLabTick(){
        NativeMediaLabOwner owner=nativeMediaLab;long generation=pageGeneration.get();
        if(owner==null||closed.get()||!pageLoaded||!owner.owns(generation))return;
        try{runtimeThread.execute(()->{try{if(closed.get()||!pageLoaded||!owner.owns(generation)||runtime==null)return;String json=owner.tick(runtime,generation);if(json!=null&&owner.owns(generation)){DisplayList display=DisplayList.parse(json);Callback callback=currentPageCallback;mainHandler.post(()->{if(!closed.get()&&pageGeneration.get()==generation&&owner.owns(generation)&&callback==currentPageCallback&&callback!=null)callback.onDisplayList(display);});}}catch(Throwable error){owner.failed(error);}finally{owner.schedule(generation);}});}catch(RejectedExecutionException ignored){}
    }
    /** Native menu only; not the ordinary address or arbitrary HTML path. */
    void loadMediaLab(float width,float height,String format,Callback callback){
        if(nativeMediaLab==null){callback.onError("Experimental native media lab is not packaged");return;}
        if(!NativeMediaLabOwner.admittedFormat(appContext,format)){callback.onError("Unsupported bundled format");return;}loadPage(null,width,height,NativeMediaLabOwner.PAGE,false,false,callback,null,null,true,format);
    }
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
        loadPage(null, widthCssPx, heightCssPx, "https://aurora.local/", true, false, callback);
    }

    void loadAddress(String address, float widthCssPx, float heightCssPx, Callback callback) {
        if (!isSafeHttpAddress(address)) {
            callback.onError("Only valid HTTP or HTTPS addresses without user-info are supported.");
            return;
        }
        if(NativeMediaLabOwner.PAGE.equals(address)){loadPage("<html><body><p>Open the bundled Media Lab from Aurora screens.</p></body></html>",widthCssPx,heightCssPx,address,false,false,callback);return;}
        loadPage(null, widthCssPx, heightCssPx, address, false, false, callback);
    }

    void loadFormPost(String address, String body, String initiator, float width, float height, Callback callback) {
        if (!isSafeHttpAddress(address) || !isSafeHttpAddress(initiator) || body == null || body.length() > 65536) {
            callback.onError("Invalid browser form navigation");
            return;
        }
        loadPage(null, width, height, address, false, false, callback, body, initiator);
    }

    /** Local document text is rendered natively; luaOnly disables the page's JavaScript. */
    // Runtime-thread-owned effective scheme for the current loaded document.
    private String appliedPageColorScheme="";
    void applyPageColorScheme(Callback callback) {
        if(closed.get())return;
        final long generation=pageGeneration.get();
        executeTask(callback,()->{
            if(closed.get()||generation!=pageGeneration.get()||!pageLoaded||runtime==null)return;
            final String scheme=AuroraPageTheme.effective(appContext);
            if(scheme.equals(appliedPageColorScheme))return;
            try{
                String json=runtime.evaluate("AuroraAndroid.setPageColorScheme("+JSONObject.quote(scheme)+")","android-page-color-scheme.js",EVALUATION_BUDGET_MS);
                if(closed.get()||generation!=pageGeneration.get())return;
                if(json==null||!json.trim().startsWith("["))throw new IllegalStateException("Invalid page theme display list");
                appliedPageColorScheme=scheme;
                if(dispatchPendingNavigation(callback,generation,false))return;
                callback.onDisplayList(DisplayList.parse(json));
                reportRootScroll(true,0);
            }catch(Exception|LinkageError error){callback.onError(withMemoryDiagnostic("android-page-color-scheme.js",error));}
        });
    }

    void loadHtml(String html, float widthCssPx, float heightCssPx, String url,
                  boolean luaOnly, Callback callback) {
        if (html == null || html.length() > 300_000 || !isSafeHttpAddress(url)) {
            callback.onError("Invalid or oversized local document");
            return;
        }
        loadPage(html, widthCssPx, heightCssPx, url, false, luaOnly, callback);
    }

    private void loadPage(String html, float widthCssPx, float heightCssPx, String url,
                          boolean bundledFixture, boolean luaOnly, Callback callback) {
        loadPage(html, widthCssPx, heightCssPx, url, bundledFixture, luaOnly, callback, null, null);
    }

    private void loadPage(String html, float widthCssPx, float heightCssPx, String url,
                          boolean bundledFixture, boolean luaOnly, Callback callback, String postBody, String initiator) {
        loadPage(html,widthCssPx,heightCssPx,url,bundledFixture,luaOnly,callback,postBody,initiator,false,"indexed");
    }

    private void loadPage(String html, float widthCssPx, float heightCssPx, String url,
                          boolean bundledFixture, boolean luaOnly, Callback callback, String postBody, String initiator, boolean mediaLab, String mediaLabFormat) {
        if (closed.get()) {
            callback.onError("Aurora bridge is closed");
            return;
        }
        final long generation = pageGeneration.incrementAndGet();
        if(nativeMediaLab!=null)nativeMediaLab.invalidate("navigation");
        synchronized(rootScrollLock){pendingRootScroll=null;rootDrainGeneration=-1;rootDrainEpoch=-1;}
        notifyInspectorLifecycle(false, generation);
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
                if(nativeMediaLab!=null)nativeMediaLab.cleanup();
                if (runtimeNeedsReplacement && runtime != null) {
                    // A poisoned runtime cannot reliably cancel JS callbacks.
                    // Main-queue ordering clears old IDs before the new owner
                    // can enqueue callbacks that reuse those same IDs.
                    runOnMainThread(() -> {
                        Choreographer choreographer = Choreographer.getInstance();
                        for (Choreographer.FrameCallback pending : pendingFrameCallbacks.values())
                            choreographer.removeFrameCallback(pending);
                        pendingFrameCallbacks.clear();
                        for (ScheduledTimer timer : pendingTimers.values()) {
                            timer.cancelled = true;
                            if (timer.runnable != null) mainHandler.removeCallbacks(timer.runnable);
                        }
                        pendingTimers.clear();
                    });
                    NativeQuickJsRuntime previous = runtime;
                    runtime = null;
                    previous.close();
                }
                runtimeNeedsReplacement = false;
                ensureRuntimeLoaded();
                applyPageVisibility();
                String pageHtml = mediaLab ? readAsset("fixtures/media-lab/"+("http-hls".equals(mediaLabFormat)?"page-http-hls.html":"http-dash".equals(mediaLabFormat)?"page-http-dash.html":"hls".equals(mediaLabFormat)?"page-hls.html":"dash".equals(mediaLabFormat)?"page-dash.html":"page.html")) : bundledFixture ? readAsset("fixtures/hello.html") : html;
                String documentUrl = url;
                if(postBody != null) {
                    JSONObject response = new JSONObject(NativeQuickJsRuntime.requestBrowserForm(url, postBody, initiator));
                    if (closed.get() || generation != pageGeneration.get()) return;
                    int status = response.getInt("status");
                    if (status < 200 || status >= 300) throw new IOException("HTTP " + status + " al cargar formulario");
                    documentUrl = response.getString("url");
                    pageHtml = response.getString("body");
                    if (!isSafeHttpAddress(documentUrl)) throw new IOException("Invalid browser form response URL");
                    callback.onFormResponseAddress(documentUrl, generation);
                }
                String htmlArgument = pageHtml == null ? "null" : JSONObject.quote(pageHtml);
                final String loadedColorScheme=AuroraPageTheme.effective(appContext);
                String expression = "AuroraAndroid.load(" + htmlArgument + ","
                        + finiteJsNumber(widthCssPx) + "," + finiteJsNumber(heightCssPx) + ","
                        + JSONObject.quote(documentUrl) + "," + luaOnly + ","
                        + JSONObject.quote(loadedColorScheme) + "," + mediaLab + "," + JSONObject.quote(mediaLabFormat) + ")";
                String json = runtime.evaluateAwaitingPromise(expression, "load.html.js", EVALUATION_BUDGET_MS);
                if (dispatchPendingNavigation(callback)) return;
                if (json == null || !json.trim().startsWith("[")) {
                    throw new IllegalStateException("Aurora returned no JSON display-list array");
                }
                DisplayList displayList = DisplayList.parse(json);
                pageLoaded = true;
                appliedPageColorScheme=loadedColorScheme;
                if (generation == pageGeneration.get()) {
                    mediaLabReadyGeneration=mediaLab?generation:-1;mediaLabReadyFormat=mediaLabFormat;maybeActivateMediaLab();
                    callback.onDisplayList(displayList);
                    callback.onTextInputState(runtime.evaluate(
                            "AuroraAndroid.textInputState()", "android-text-input-state.js", EVALUATION_BUDGET_MS));
                    if (luaOnly) callback.onPageErrors(runtime.evaluate(
                            "JSON.stringify(AuroraAndroid.getPageErrors())", "android-lua-page-errors.js", EVALUATION_BUDGET_MS));
                    notifyInspectorLifecycle(true, generation);
                    reportRootScroll(true,0);
                }
            } catch (Exception | LinkageError error) {
                pageLoaded = false;
                if (generation == pageGeneration.get()) {
                    callback.onError(withMemoryDiagnostic("load.html.js", error));
                }
            }
        });
    }

    void setRootScrollListener(RootScrollListener listener) {
        synchronized(rootScrollLock){
            rootScrollListener=listener;rootListenerEpoch++;
            pendingRootScroll=null;rootDrainGeneration=-1;rootDrainEpoch=-1;
        }
        if(listener==null)return;
        try { runtimeThread.execute(()->reportRootScroll(true,0)); }
        catch(RejectedExecutionException error){rootScrollError("Aurora busy; waiting for next frame");}
    }
    /** Coalesce native reference scroll updates; never queue an unbounded event per pixel. */
    void setRootScroll(long generation,double x,double y,long serial) {
        if(closed.get()||rootScrollListener==null||!inspectorNumber(generation)
                ||!Double.isFinite(x)||!Double.isFinite(y)||serial<=0)return;
        long page=pageGeneration.get(),epoch=rootListenerEpoch;
        boolean schedule=false;
        synchronized(rootScrollLock){
            if(rootScrollListener==null||epoch!=rootListenerEpoch)return;
            pendingRootScroll=new RootScrollRequest(page,epoch,generation,Math.max(0,x),Math.max(0,y),serial);
            if(rootDrainGeneration!=page||rootDrainEpoch!=epoch){rootDrainGeneration=page;rootDrainEpoch=epoch;schedule=true;}
        }
        if(schedule)scheduleRootDrain(page,epoch);
    }
    private void scheduleRootDrain(long page,long epoch) {
        try {runtimeThread.execute(()->drainRootScroll(page,epoch));}
        catch(RejectedExecutionException rejected){
            synchronized(rootScrollLock){if(rootDrainGeneration==page&&rootDrainEpoch==epoch){rootDrainGeneration=-1;rootDrainEpoch=-1;pendingRootScroll=null;}}
            rootScrollError("Aurora busy; reference scroll delayed");
        }
    }
    private void drainRootScroll(long page,long epoch) {
        RootScrollRequest request;
        synchronized(rootScrollLock){
            if(rootDrainGeneration!=page||rootDrainEpoch!=epoch)return;
            request=pendingRootScroll;pendingRootScroll=null;
        }
        try {
            if(request==null||request.page!=pageGeneration.get()||request.epoch!=rootListenerEpoch||closed.get()
                    ||rootScrollListener==null||!pageLoaded||runtime==null)return;
            String commands=runtime.evaluate("AuroraAndroid.setRootScroll("+request.generation+","+request.x+","+request.y+")",
                    "android-comparison-set-scroll.js",EVALUATION_BUDGET_MS);
            if(request.page==pageGeneration.get()&&request.epoch==rootListenerEpoch&&commands!=null&&commands.trim().startsWith("[")) {
                Callback callback=currentPageCallback;
                if(callback!=null)callback.onDisplayList(DisplayList.parse(commands));
            }
            // Even a clamped/no-op reference request must acknowledge its serial.
            if(request.page==pageGeneration.get()&&request.epoch==rootListenerEpoch)reportRootScroll(true,request.serial);
        }catch(Exception|LinkageError error){rootScrollError("Aurora scroll: "+error.getMessage());}
        finally {
            boolean again=false;
            synchronized(rootScrollLock){
                if(rootDrainGeneration==page&&rootDrainEpoch==epoch){
                    if(pendingRootScroll!=null&&pendingRootScroll.page==page&&pendingRootScroll.epoch==epoch)again=true;
                    else {rootDrainGeneration=-1;rootDrainEpoch=-1;}
                }
            }
            if(again)scheduleRootDrain(page,epoch);
        }
    }
    private void reportRootScroll(boolean force,long referenceSerial) {
        RootScrollListener listener=rootScrollListener;
        long epoch=rootListenerEpoch;
        if(listener==null||closed.get()||!pageLoaded||runtime==null)return;
        long now=android.os.SystemClock.uptimeMillis();
        if(!force&&now-lastRootReadMs<80)return;
        lastRootReadMs=now;
        long page=pageGeneration.get();
        try {
            String raw=runtime.evaluate("JSON.stringify(AuroraAndroid.getRootScroll())","android-comparison-get-scroll.js",3_000);
            if(raw==null||!raw.trim().startsWith("{")){if(force)rootScrollError("No active root scroll position");return;}
            RootScrollPosition position=new RootScrollPosition(new JSONObject(raw));
            if(!force&&position.same(lastRootScrollPosition))return;
            lastRootScrollPosition=position;
            mainHandler.post(()->{
                if(!closed.get()&&page==pageGeneration.get()&&rootScrollListener==listener&&rootListenerEpoch==epoch)
                    listener.onRootScroll(position,referenceSerial);
            });
        }catch(Exception|LinkageError error){if(force)rootScrollError("Aurora root scroll unavailable: "+error.getMessage());}
    }
    private void rootScrollError(String message) {
        RootScrollListener listener=rootScrollListener;
        long epoch=rootListenerEpoch;
        if(listener!=null)mainHandler.post(()->{if(rootScrollListener==listener&&rootListenerEpoch==epoch&&!closed.get())listener.onRootScrollError(message);});
    }

    void setInspectorLifecycle(InspectorLifecycle listener) {
        inspectorLifecycle = listener;
    }

    private void notifyInspectorLifecycle(boolean ready, long generation) {
        mainHandler.post(() -> {
            if (closed.get() || generation != pageGeneration.get()) return;
            InspectorLifecycle listener = inspectorLifecycle;
            if (listener != null) {
                if (ready) listener.onPageReady(); else listener.onPageLoading();
            }
        });
    }

    void inspectMetadata(InspectorCallback callback) {
        queryInspector("AuroraAndroid.inspectMetadata()",callback);
    }
    void inspectRoot(InspectorCallback callback) {
        queryInspector("AuroraAndroid.inspectTree()", callback);
    }
    void inspectChildren(long generation, long id, int offset, InspectorCallback callback) {
        if (!inspectorNumber(generation) || !inspectorNumber(id) || offset < 0 || offset > 1_000_000) {
            callback.onError("Invalid inspector tree cursor"); return;
        }
        queryInspector("AuroraAndroid.inspectTree(" + generation + "," + id + "," + offset + ")", callback);
    }
    void inspectSelect(long generation, long id, InspectorCallback callback) {
        if (!inspectorNumber(generation) || !inspectorNumber(id)) {
            callback.onError("Invalid inspector selection"); return;
        }
        queryInspector("AuroraAndroid.inspectSelect(" + generation + "," + id + ")", callback);
    }
    long contextPageGeneration() { return pageGeneration.get(); }
    void inspectContext(float x,float y,InspectorCallback callback) {
        queryInspector("AuroraAndroid.inspectContext("+finiteJsCoordinate(x)+","+finiteJsCoordinate(y)+")",callback);
    }
    void contextSelectAll(float x,float y,long generation,long node,int length,Callback callback) {
        if(!inspectorNumber(generation)||!inspectorNumber(node)||length<1||length>65536){callback.onError("Invalid context");return;}
        evaluateInput("AuroraAndroid.contextSelectAll("+finiteJsCoordinate(x)+","+finiteJsCoordinate(y)+","+generation+","+node+","+length+")","android-context-selection.js",false,callback);
    }
    void inspectAt(float x, float y, InspectorCallback callback) {
        queryInspector("AuroraAndroid.inspectAt(" + finiteJsCoordinate(x) + "," + finiteJsCoordinate(y) + ")", callback);
    }
    void inspectConsole(InspectorCallback callback) {
        queryInspector("AuroraAndroid.inspectConsole()", callback);
    }
    void clearInspector(InspectorCallback callback) {
        queryInspector("AuroraAndroid.inspectClear()", callback);
    }
    void editInspectorStyle(long generation, long id, long rule, String name, String value, boolean important, JSONObject original, InspectorCallback callback) {
        if (!inspectorNumber(generation) || !inspectorNumber(id) || !inspectorNumber(rule)
                || name == null || name.length() > 128 || value == null || value.length() > 4096) {
            callback.onError("Declaración CSS inválida");return;
        }
        mutateInspector("AuroraAndroid.inspectEdit(" + generation + "," + id + "," + rule + ","
                + JSONObject.quote(name) + "," + JSONObject.quote(value) + "," + important + ","
                + (original == null ? "null" : "JSON.parse(" + JSONObject.quote(original.toString()) + ")") + ")",callback);
    }
    void inspectAttributeDetails(long generation,long id,int index,int offset,InspectorCallback callback) {
        if(!inspectorNumber(generation)||!inspectorNumber(id)||index<0||offset<0||index>100000||offset>10000000){callback.onError("Atributo fuera del límite");return;}
        queryInspector("AuroraAndroid.inspectAttributeDetails("+generation+","+id+","+index+","+offset+")",callback);
    }
    void editInspectorDom(long generation,long id,String operation,String tag,String originalName,String originalValue,String name,String value,InspectorCallback callback) {
        if (!inspectorNumber(generation)||!inspectorNumber(id)||!java.util.Arrays.asList("attribute","removeAttribute","rename","delete").contains(operation)
                || tag==null||tag.length()>64||originalName==null||originalName.length()>96||originalValue==null||originalValue.length()>2048
                ||name==null||name.length()>96||value==null||value.length()>2048) {callback.onError("DOM edit inválida");return;}
        mutateInspector("AuroraAndroid.inspectEditDom("+generation+","+id+","+JSONObject.quote(operation)+","+JSONObject.quote(tag)+","
                +JSONObject.quote(originalName)+","+JSONObject.quote(originalValue)+","+JSONObject.quote(name)+","+JSONObject.quote(value)+")",callback);
    }
    void evaluateInspector(String language, String source, InspectorCallback callback) {
        if ((! "js".equals(language) && ! "lua".equals(language)) || source == null ||
                source.trim().isEmpty() || source.length() > 16384) {
            callback.onError("Comando de consola inválido");return;
        }
        mutateInspector("AuroraAndroid.inspectEvaluate(" + JSONObject.quote(language) + ","
                + JSONObject.quote(source) + ")",callback);
    }

    /** Mutations are owner-thread operations; only fixed host methods can reach this channel.
     * User commands are quoted data, evaluated in the isolated document language VM, never the host. */
    private void mutateInspector(String expression, InspectorCallback callback) {
        if (closed.get()) { callback.onError("Aurora bridge is closed");return; }
        final long generation = pageGeneration.get();
        try {
            runtimeThread.execute(() -> {
                if (closed.get() || generation != pageGeneration.get()) return;
                try {
                    if (!pageLoaded || runtime == null) throw new IllegalStateException("No Aurora page is loaded");
                    String response = runtime.evaluateAwaitingPromise(
                            "Promise.resolve(" + expression + ").then(value => JSON.stringify(value))",
                            "android-inspector-mutation.js", EVALUATION_BUDGET_MS);
                    if (response == null || response.length() > 2_000_000)
                        throw new IllegalStateException("Inspector result exceeds its limit");
                    JSONObject result = new JSONObject(response);
                    Callback page = currentPageCallback;
                    if (page != null && dispatchPendingNavigation(page)) return;
                    String display = result.getString("display");
                    result.remove("display");
                    if (page != null && generation == pageGeneration.get()) {
                        page.onDisplayList(DisplayList.parse(display));
                        page.onTextInputState(runtime.evaluate("AuroraAndroid.textInputState()",
                                "android-devtools-input-state.js",EVALUATION_BUDGET_MS));
                        reportRootScroll(true,0);
                    }
                    final String raw=result.toString();
                    mainHandler.post(() -> {
                        if (!closed.get() && generation == pageGeneration.get()) callback.onResult(raw);
                    });
                } catch (Exception | LinkageError error) {
                    String message=error.getMessage()==null?error.getClass().getSimpleName():error.getMessage();
                    mainHandler.post(() -> {
                        if (!closed.get() && generation == pageGeneration.get()) callback.onError(message);
                    });
                }
            });
        } catch (RejectedExecutionException rejected) { callback.onError("Aurora está ocupado; inténtalo de nuevo"); }
    }

    private static boolean inspectorNumber(long value) {
        return value >= 0 && value <= 9_007_199_254_740_991L;
    }

    /** Only the fixed read-only inspector methods above may construct this expression. */
    private void queryInspector(String expression, InspectorCallback callback) {
        if (closed.get()) { callback.onError("Aurora bridge is closed"); return; }
        long generation = pageGeneration.get();
        try {
            runtimeThread.execute(() -> {
                if (closed.get() || generation != pageGeneration.get()) return;
                try {
                    if (!pageLoaded || runtime == null) throw new IllegalStateException("No Aurora page is loaded");
                    String result = runtime.evaluate("JSON.stringify((" + expression + ") ?? null)",
                            "android-inspector.js", 8_000);
                    if (result == null || result.length() > 512_000)
                        throw new IllegalStateException("Inspector response exceeds its limit");
                    mainHandler.post(() -> {
                        if (!closed.get() && generation == pageGeneration.get()) callback.onResult(result);
                    });
                } catch (Exception | LinkageError error) {
                    String message = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
                    mainHandler.post(() -> {
                        if (!closed.get() && generation == pageGeneration.get()) callback.onError(message);
                    });
                }
            });
        } catch (RejectedExecutionException rejected) {
            callback.onError("Aurora is busy; try again");
        }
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
        String expression="AuroraAndroid.tapAt(" + finiteJsCoordinate(x) + "," + finiteJsCoordinate(y) + ")";
        if(nativeMediaLab!=null&&nativeMediaLab.owns(pageGeneration.get()))expression="__auroraNativeMediaLab.gesture(()=>"+expression+")";
        evaluateInput(expression, "android-tap.js", true, callback);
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
                if(rootScrollListener!=null&&input.dispatchWheel)
                    android.util.Log.d("AuroraComparison","Aurora input CSS x="+input.x+" y="+input.y+" dx="+input.deltaX+" dy="+input.deltaY);
                String result = runtime.evaluate(expression.toString(), "android-scroll.js", EVALUATION_BUDGET_MS);
                if (dispatchPendingNavigation(input.callback)) return;
                DisplayList displayList = DisplayList.parse(result);
                input.callback.onDisplayList(displayList);
                reportRootScroll(true,0);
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
                reportRootScroll(true,0);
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

    // Runtime-thread confined: a fatal allocation rejection may leave the
    // engine unable to allocate even during close. Recreate only on explicit
    // page navigation, not repeatedly from animation/resize callbacks.
    private boolean runtimeNeedsReplacement;

    private String withMemoryDiagnostic(String source, Throwable error) {
        String detail = error.getMessage() == null ? "<no message>" : error.getMessage();
        String lower = detail.toLowerCase(java.util.Locale.ROOT);
        if (lower.contains("out of memory") || lower.contains("null rejection")
                || lower.contains("heap exhaustion")) {
            runtimeNeedsReplacement = true;
            pageLoaded = false;
        }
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
                if (closed.get() || generation != pageGeneration.get()) return;
                if (!includesNavigation && dispatchPendingNavigation(callback, generation, true)) return;
                if (includesNavigation) {
                    int separator = result == null ? -1 : result.indexOf('\n');
                    if (separator < 0) throw new IllegalStateException("Aurora tap returned an invalid response");
                    Object navigation = new org.json.JSONTokener(result.substring(0, separator)).nextValue();
                    if (dispatchNavigation(navigation, callback, generation)) return;
                    String commands = result.substring(separator + 1);
                    if (!commands.trim().startsWith("[")) {
                        throw new IllegalStateException("Aurora tap returned no display-list array");
                    }
                    callback.onDisplayList(DisplayList.parse(commands));
                    callback.onTextInputState(runtime.evaluate(
                            "AuroraAndroid.textInputState()", "android-text-input-state.js", EVALUATION_BUDGET_MS));
                    reportRootScroll(true,0);
                    return;
                }
                if (result == null || !result.trim().startsWith("[")) {
                    throw new IllegalStateException("Aurora input returned no JSON display-list array");
                }
                callback.onDisplayList(DisplayList.parse(result));
                callback.onTextInputState(runtime.evaluate(
                        "AuroraAndroid.textInputState()", "android-text-input-state.js", EVALUATION_BUDGET_MS));
                reportRootScroll(true,0);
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
        return dispatchPendingNavigation(callback, pageGeneration.get(), false);
    }

    private boolean dispatchPendingNavigation(Callback callback, long generation, boolean nativeInput) {
        if (runtime == null || callback == null || closed.get() || generation != pageGeneration.get()) return false;
        // Skip only a proven-empty host closure with no pending host jobs.
        // Present/unknown hints use the unchanged address-consuming operation.
        if(runtime.navigationHintState()==0)return false;
        String address = runtime.evaluate("AuroraAndroid.consumeNavigation()",
                "android-consume-navigation.js", EVALUATION_BUDGET_MS);
        if (address == null || address.isEmpty() || "null".equals(address)) return false;
        Object navigation;
        try {navigation = address.startsWith("{") ? new JSONObject(address) : address;}
        catch (org.json.JSONException invalid) {callback.onError("Malformed browser navigation");return true;}
        if (navigation instanceof JSONObject && !nativeInput) {
            callback.onError("POST form was not admitted by native input");
            return true;
        }
        return dispatchNavigation(navigation, callback, generation);
    }

    private boolean dispatchNavigation(Object navigation, Callback callback, long generation) {
        if (navigation instanceof String && !((String) navigation).isEmpty()) {
            if (!closed.get() && generation == pageGeneration.get()) callback.onNavigationRequested((String) navigation);
            return true;
        }
        if (!(navigation instanceof JSONObject)) return false;
        JSONObject request = (JSONObject) navigation;
        String address = request.optString("url", ""), initiator = request.optString("initiator", "");
        Object body = request.opt("body");
        if (!"POST".equals(request.optString("method")) || request.length() != 4 ||
                !(body instanceof String) || ((String)body).length() > 65536 ||
                !isSafeHttpAddress(address) || !isSafeHttpAddress(initiator)) {
            callback.onError("Invalid structured browser form navigation");
            return true;
        }
        if (!isCurrentPage(generation) || admittedPostGeneration == generation) return true;
        admittedPostGeneration = generation;
        callback.onFormPostRequested(address, (String)body, initiator, generation);
        return true;
    }

    void setFrameSchedulingEnabled(boolean enabled) {
        runOnMainThread(() -> {
            if (frameSchedulingEnabled == enabled) return;
            frameSchedulingEnabled = enabled;
            pageVisible = enabled;
            if(!enabled&&nativeMediaLab!=null)nativeMediaLab.invalidate("tab-hidden");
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
                try { if(!pageVisible&&nativeMediaLab!=null)nativeMediaLab.cleanup();applyPageVisibility();maybeActivateMediaLab(); }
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

    private void postNativeFrame(int id) {
        postNativeFrame(id, pageGeneration.get());
    }

    private void postNativeFrame(int id, long generation) {
        if (closed.get()) return;
        runOnMainThread(() -> {
            if (closed.get() || generation != pageGeneration.get() || pendingFrameCallbacks.containsKey(id)) return;
            Choreographer.FrameCallback callback = new Choreographer.FrameCallback() {
                @Override
                public void doFrame(long frameTimeNanos) {
                    if (pendingFrameCallbacks.get(id) != this) return;
                    if (!frameSchedulingEnabled) return;
                    pendingFrameCallbacks.remove(id);
                    if (closed.get()) return;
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
        if (closed.get() || generation != pageGeneration.get() || !pageLoaded || runtime == null) return;
        Callback callback = currentPageCallback;
        if (callback == null) return;
        try {
            String result = runtime.evaluate("AuroraAndroid.runScheduledFrame(" + id + "," + timestamp + ")",
                    "android-animation-frame.js", EVALUATION_BUDGET_MS);
            if (dispatchPendingNavigation(callback)) return;
            if (result != null && result.trim().startsWith("[")) {
                callback.onDisplayList(DisplayList.parse(result));
                reportRootScroll(false,0);
            }
        } catch (Exception | LinkageError error) {
            callback.onError(withMemoryDiagnostic("android-animation-frame.js", error));
        }
    }

    private void postNativeTimer(int id, long delayMs, boolean repeat) {
        if (closed.get()) return;
        long generation = pageGeneration.get();
        runOnMainThread(() -> {
            if (closed.get() || generation != pageGeneration.get()) return;
            cancelTimerOnMain(id);
            ScheduledTimer timer = new ScheduledTimer(id, delayMs, repeat, generation);
            pendingTimers.put(id, timer);
            postTimerOnMain(timer);
        });
    }

    private void postTimerOnMain(ScheduledTimer timer) {
        if (timer.cancelled || closed.get() || pendingTimers.get(timer.id) != timer) return;
        timer.runnable = () -> {
            if (timer.cancelled || closed.get() || pendingTimers.get(timer.id) != timer) return;
            if (!timer.repeat) pendingTimers.remove(timer.id);
            try {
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
        if (closed.get() || timer.cancelled || timer.generation != pageGeneration.get() || runtime == null || runtimeNeedsReplacement) return;
        try {
            String result = runtime.evaluate("AuroraAndroid.runScheduledTimer(" + timer.id + ")",
                    "android-page-timer.js", EVALUATION_BUDGET_MS);
            Callback callback = currentPageCallback;
            if (callback != null && dispatchPendingNavigation(callback)) return;
            if (callback != null && result != null && result.trim().startsWith("[")) {
                callback.onDisplayList(DisplayList.parse(result));
                reportRootScroll(false,0);
            }
        } catch (Exception | LinkageError error) {
            if (currentPageCallback != null) currentPageCallback.onError(withMemoryDiagnostic("android-page-timer.js", error));
        } finally {
            if (timer.repeat && !timer.cancelled && !closed.get() && !runtimeNeedsReplacement) {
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
        if(nativeMediaLab!=null)nativeMediaLab.invalidate("tab-close");
        pageLoaded = false;
        currentPageCallback = null;
        inspectorLifecycle = null;
        rootScrollListener=null;
        synchronized(rootScrollLock){pendingRootScroll=null;rootDrainGeneration=-1;rootDrainEpoch=-1;}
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
            if(nativeMediaLab!=null)nativeMediaLab.cleanup();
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