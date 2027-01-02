package com.aurora.runtime.smoketest;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Bundle;
import android.os.SystemClock;
import android.os.ParcelFileDescriptor;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.text.InputType;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;

import com.aurora.runtime.NativeQuickJsRuntime;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.ConcurrentSkipListMap;

public final class QuickJsInstrumentation extends Instrumentation {
    private static final String TAG = "AuroraSmoke";
    private Bundle instrumentationArguments;

    private static String js1dSchedulerDiagnostics(Activity activity) {
        try {
            return String.valueOf(activity.getClass().getMethod("js1dSchedulerDiagnostics").invoke(activity));
        } catch (ReflectiveOperationException | SecurityException unavailable) {
            return "{\"schemaVersion\":1,\"unavailable\":true,\"reason\":\"diagnostic method unavailable\"}";
        }
    }

    private static String compactSchedulerDiagnostics(Activity activity) {
        String diagnostics = js1dSchedulerDiagnostics(activity);
        try {
            JSONObject source = new JSONObject(diagnostics);
            JSONObject compact = new JSONObject();
            for (String key : new String[] { "pageGeneration", "closed", "pageLoaded",
                    "pendingTimerCount", "pendingFrameCount", "currentGenerationTimerCount",
                    "generationScoped" }) {
                if (source.has(key)) compact.put(key, source.get(key));
            }
            return compact.toString();
        } catch (Exception unavailable) {
            return "{\"summaryUnavailable\":true,\"reason\":" + JSONObject.quote(unavailable.toString()) + "}";
        }
    }

    private static String js1dRuntimeDiagnostics(Activity activity) {
        try {
            return String.valueOf(activity.getClass().getMethod("js1dRuntimeDiagnostics").invoke(activity));
        } catch (ReflectiveOperationException | SecurityException unavailable) {
            return "{\"unavailable\":true,\"reason\":\"runtime diagnostics method unavailable\"}";
        }
    }

    private static final class ScheduledTimer {
        final long delayMs;
        final boolean repeat;
        final long dueAtMs;

        ScheduledTimer(long delayMs, boolean repeat) {
            this.delayMs = Math.max(0, delayMs);
            this.repeat = repeat;
            this.dueAtMs = SystemClock.uptimeMillis() + this.delayMs;
        }
    }

    @Override
    public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        instrumentationArguments = arguments == null ? new Bundle() : new Bundle(arguments);
        phase("create");
        start();
    }

    @Override
    public void onStart() {
        super.onStart();
        phase("start");
        // `am instrument -e` stores shell-provided arguments as strings. Reading
        // this trusted qualification switch only with getBoolean silently
        // selected the aggregate suite for every paired block.
        boolean pairedBenchmarkOnly = instrumentationArguments.getBoolean("js1dBenchmarkOnly", false)
                || Boolean.parseBoolean(instrumentationArguments.getString("js1dBenchmarkOnly", "false"));
        if (pairedBenchmarkOnly) {
            phase("js1d-paired-route-" + instrumentationArguments.getString("js1dRoute", "missing"));
            runJs1dPairedNativeBenchmark();
            return;
        }
        Bundle result = new Bundle();
        List<String> deferredFailures = new ArrayList<>();
        NativeQuickJsRuntime.setLocalStorageContext(getTargetContext());
        result.putString("platformMemoryBeforeStandalone", NativeQuickJsRuntime.platformCacheDiagnostics()
                + "; dalvik=" + dalvikHeapDiagnostics());
        try (NativeQuickJsRuntime runtime = new NativeQuickJsRuntime()) {
            phase("native-storage-bridge-start");
            String nativeStorageProbe = runtime.evaluate(
                    "(()=>{const origin='http://127.0.0.1:4174',key='aurora-native-storage-probe',value='native-ok';"
                            + "const call=(operation,extra={})=>__auroraNativeResourceRequest(JSON.stringify({operation,origin,...extra}),'storage','GET');"
                            + "const write=call('set',{key,value}),loaded=call('load',{offset:0}),entries=JSON.parse(loaded.body).entries;"
                            + "const remove=call('remove',{key});return write.status===200&&loaded.status===200"
                            + "&&entries.some(entry=>entry[0]===key&&entry[1]===value)&&remove.status===200"
                            + "?'AURORA_NATIVE_STORAGE_OK':'AURORA_NATIVE_STORAGE_FAIL'})()",
                    "native-storage-bridge.js", 2_000);
            if (!"AURORA_NATIVE_STORAGE_OK".equals(nativeStorageProbe)) {
                throw new AssertionError("Native localStorage bridge failed: " + nativeStorageProbe);
            }
            result.putString("nativeStorage", nativeStorageProbe);
            phase("native-storage-bridge-complete");
            ConcurrentMap<Integer, ScheduledTimer> scheduledTimers = new ConcurrentSkipListMap<>();
            ConcurrentMap<Integer, Boolean> scheduledFrames = new ConcurrentSkipListMap<>();
            runtime.setHostScheduler(new NativeQuickJsRuntime.HostScheduler() {
                @Override public void requestFrame(int id) { scheduledFrames.put(id, Boolean.FALSE); }
                @Override public void cancelFrame(int id) { scheduledFrames.remove(id); }
                @Override public void scheduleTimer(int id, long delayMs, boolean repeat) {
                    scheduledTimers.put(id, new ScheduledTimer(delayMs, repeat));
                }
                @Override public void cancelTimer(int id) { scheduledTimers.remove(id); }
            });
            phase("quickjs-primitives");
            assertEquals("42", runtime.evaluate("6 * 7", "arithmetic.js", 250));
            assertEquals("Aurora 🌌", runtime.evaluate("'Aurora 🌌'", "unicode.js", 250));
            assertEquals("resolved", runtime.evaluateAwaitingPromise(
                    "Promise.resolve('resolved')", "promise.js", 250));

            phase("guest-runtime-start");
            String guestProgram = "if (typeof hostSecret !== 'undefined' || typeof AuroraAndroid !== 'undefined' "
                    + "|| typeof __auroraNativeResourceRequest !== 'undefined') "
                    + "throw new Error('privileged-global-leak'); "
                    + "globalThis.guestOnly='guest-only';";
            String guestRpcProgram = "if (!JSON.parse(__auroraGuestRpc(JSON.stringify({kind:'probe'}))).accepted) "
                    + "throw new Error('guest-rpc-failed');";
            String guestHostBootstrap = "globalThis.hostSecret='host-only';globalThis.rpcCapture='';"
                    + "globalThis.AuroraAndroid={dispatchGuestRpc:function(request){"
                    + "globalThis.rpcCapture=request;return " + JSONObject.quote("{\"accepted\":true}") + ";}};";
            phase("guest-isolation-start");
            String guestSuccess = runtime.evaluate(guestHostBootstrap
                            + "__auroraNativeGuestEval(" + JSONObject.quote(guestProgram)
                            + ",'guest-success.js');rpcCapture+'|'+typeof guestOnly",
                    "guest-success-host.js", 2_000);
            assertEquals("|undefined", guestSuccess);

            phase("guest-isolation-complete");
            phase("guest-rpc-start");
            String guestRpc = runtime.evaluate("__auroraNativeGuestEval("
                            + JSONObject.quote(guestRpcProgram) + ",'guest-rpc.js');rpcCapture",
                    "guest-rpc-host.js", 2_000);
            assertEquals("{\"kind\":\"probe\"}", guestRpc);
            phase("guest-rpc-complete");
            phase("guest-exception-mask-start");
            String guestException = runtime.evaluate(
                    "(()=>{const outcome=__auroraNativeGuestEval("
                            + JSONObject.quote("throw new Error('guest-private-marker')")
                            + ",'guest-error.js');return outcome&&outcome.__auroraGuestError"
                            + "||'missing-error'})()",
                    "guest-error-host.js", 2_000);
            if (!guestException.contains("Android guest script threw an exception")
                    || guestException.contains("guest-private-marker")) {
                throw new AssertionError("Guest exception result was not masked at the host boundary: " + guestException);
            }
            String guestJobsAfterThrow = runtime.evaluate(
                    "globalThis.rpcCapture='';const outcome=__auroraNativeGuestEval("
                            + JSONObject.quote("Promise.resolve().then(()=>__auroraGuestRpc(JSON.stringify({kind:'after-throw'})));throw new Error('expected')")
                            + ",'guest-throw-with-jobs.js');"
                            + "globalThis.rpcCapture+'|' +(outcome&&outcome.__auroraGuestError||'missing-error')",
                    "guest-throw-with-jobs-host.js", 2_000);
            if (!guestJobsAfterThrow.contains("{\"kind\":\"after-throw\"}|Android guest script threw an exception (Error)")) {
                throw new AssertionError("Pending guest Promise job did not run after a throwing guest script: "
                        + guestJobsAfterThrow);
            }
            String guestTypeException = runtime.evaluate(
                    "(()=>{const outcome=__auroraNativeGuestEval("
                            + JSONObject.quote("throw new TypeError('guest-private-type-marker')")
                            + ",'guest-type-error.js');return outcome&&outcome.__auroraGuestError"
                            + "||'missing-error'})()",
                    "guest-type-error-host.js", 2_000);
            if (!guestTypeException.contains("Android guest script threw an exception (TypeError)")
                    || guestTypeException.contains("guest-private-type-marker")) {
                throw new AssertionError("Guest error category was not safely reported: " + guestTypeException);
            }
            String guestMissingGlobalException = runtime.evaluate(
                    "(()=>{const outcome=__auroraNativeGuestEval("
                            + JSONObject.quote("throw new ReferenceError('fetch is not defined')")
                            + ",'guest-missing-global.js');return outcome&&outcome.__auroraGuestError"
                            + "||'missing-error'})()",
                    "guest-missing-global-host.js", 2_000);
            if (!guestMissingGlobalException.contains(
                    "Android guest script threw an exception (ReferenceError: fetch is not defined)")
                    || guestMissingGlobalException.contains("guest-private")) {
                throw new AssertionError("Allowlisted missing global was not safely reported: "
                        + guestMissingGlobalException);
            }
            String guestPrivateReferenceException = runtime.evaluate(
                    "(()=>{const outcome=__auroraNativeGuestEval("
                            + JSONObject.quote("throw new ReferenceError('guest-private-reference-marker')")
                            + ",'guest-private-reference.js');return outcome&&outcome.__auroraGuestError"
                            + "||'missing-error'})()",
                    "guest-private-reference-host.js", 2_000);
            if (!guestPrivateReferenceException.contains(
                    "Android guest script threw an exception (ReferenceError)")
                    || guestPrivateReferenceException.contains("guest-private-reference-marker")) {
                throw new AssertionError("Unrecognized guest ReferenceError text crossed the host boundary: "
                        + guestPrivateReferenceException);
            }
            String spoofedGuestException = runtime.evaluate(
                    "(()=>{const outcome=__auroraNativeGuestEval("
                            + JSONObject.quote("throw {name:'TypeError',message:'guest-private-spoof'}")
                            + ",'guest-spoof-error.js');return outcome&&outcome.__auroraGuestError"
                            + "||'missing-error'})()",
                    "guest-spoof-error-host.js", 2_000);
            if (!spoofedGuestException.equals("Android guest script threw an exception")
                    || spoofedGuestException.contains("guest-private-spoof")) {
                throw new AssertionError("Non-Error guest values bypassed error masking: " + spoofedGuestException);
            }
            String oversizedPageScript = runtime.evaluate(
                    "(()=>{try{__auroraNativeGuestEval(' '.repeat(256*1024+1),'guest-too-large.js');"
                            + "return 'accepted'}catch(error){return error.name+':'+error.message}})()",
                    "guest-page-source-limit-host.js", 2_000);
            assertEquals("RangeError:Android guest script exceeds its source or filename limit", oversizedPageScript);
            String oversizedBootstrapScript = runtime.evaluate(
                    "(()=>{try{__auroraNativeGuestEval(' '.repeat(270*1024)"
                            + "+'globalThis.__auroraBootstrapSourceProbe=1;','<aurora-android-bootstrap>');"
                            + "return 'accepted'}catch(error){return error.name+':'+error.message}})()",
                    "guest-bootstrap-source-limit-host.js", 2_000);
            assertEquals("accepted", oversizedBootstrapScript);

            phase("guest-exception-mask-complete");
            phase("guest-context-reset-start");
            runtime.evaluate("__auroraNativeGuestDispose()", "guest-dispose.js", 2_000);
            String recreatedGuest = "if (typeof guestOnly !== 'undefined' || typeof AuroraAndroid !== 'undefined') "
                    + "throw new Error('guest-context-was-not-reset'); "
                    + "__auroraGuestRpc(JSON.stringify({kind:'recreated'}));";
            String recreatedRequest = runtime.evaluate("globalThis.rpcCapture='';"
                            + "__auroraNativeGuestEval(" + JSONObject.quote(recreatedGuest)
                            + ",'guest-recreated.js');rpcCapture",
                    "guest-recreate-host.js", 2_000);
            assertEquals("{\"kind\":\"recreated\"}", recreatedRequest);

            phase("guest-context-reset-complete");
            phase("guest-interrupt-start");
            String guestTimeout = runtime.evaluate(
                    "(()=>{const outcome=__auroraNativeGuestEval('while(true){}','guest-loop.js');"
                            + "return outcome&&outcome.__auroraGuestError||'not-interrupted'})()",
                    "guest-loop-host.js", 2_000);
            if (!guestTimeout.contains("Android guest script exceeded its execution budget")) {
                throw new AssertionError("Guest deadline did not stop its infinite loop: " + guestTimeout);
            }
            phase("guest-interrupt-complete");
            phase("guest-runtime-complete");

            phase("text-measure-limit-start");
            int textCallsBeforeLimit = runtime.textMeasurementBridgeCallsForTesting();
            assertEquals("bounded", runtime.evaluate(
                    "(()=>{for(let i=0;i<9000;i++)__auroraNativeTextMeasure('{}');return 'bounded'})()",
                    "text-measure-limit.js", 20_000));
            int textCallsForLimit = runtime.textMeasurementBridgeCallsForTesting() - textCallsBeforeLimit;
            if (textCallsForLimit != 8192) {
                throw new AssertionError("JNI text measurement cap allowed " + textCallsForLimit
                        + " Java Paint calls; expected exactly 8192 per evaluation");
            }
            phase("text-measure-limit-complete calls=" + textCallsForLimit);

            phase("interrupt-start");
            boolean interrupted = false;
            try {
                runtime.evaluate("while (true) {}", "busy-loop.js", 30);
            } catch (IllegalStateException expected) {
                interrupted = true;
            }
            if (!interrupted) throw new AssertionError("interrupt budget did not stop an infinite loop");
            assertEquals("43", runtime.evaluate("6 * 7 + 1", "after-interrupt.js", 250));
            phase("interrupt-complete");

            phase("result-size-limit-start");
            boolean resultSizeLimited = false;
            try {
                runtime.evaluate("'x'.repeat(1048577)", "oversized-result.js", 2_000);
            } catch (IllegalStateException expected) {
                resultSizeLimited = expected.getMessage() != null
                        && expected.getMessage().contains("1 MiB Android bridge limit");
            }
            if (!resultSizeLimited) throw new AssertionError("JNI did not reject a result above 1 MiB");
            assertEquals("44", runtime.evaluate("6 * 7 + 2", "after-size-limit.js", 250));
            phase("result-size-limit-complete");

            phase("engine-bundle-start");
            Context browser = getTargetContext();
            NativeQuickJsRuntime.setWebFontCacheDirectory(new File(browser.getCacheDir(), "aurora-web-fonts-smoke"));
            String bundle = readAsset(browser, "aurora-engine.js");
            String html = readAsset(browser, "fixtures/hello.html");
            runtime.evaluate(bundle, "aurora-engine.js", 20_000);
            phase("engine-bundle-complete");
            assertEquals("ready", runtime.evaluate(
                    "typeof AuroraAndroid === 'object' && typeof AuroraAndroid.load === 'function' "
                            + "&& typeof AuroraAndroid.scrollAt === 'function' "
                            + "&& typeof AuroraAndroid.tapAt === 'function' "
                            + "&& typeof AuroraAndroid.setViewport === 'function' "
                            + "&& typeof AuroraAndroid.setVisibilityState === 'function' ? 'ready' : 'missing'",
                    "aurora-bridge-check.js", 250));
            int paintMeasurementsBeforePage = runtime.successfulPaintMeasurementsForTesting();
            String displayListJson = runtime.evaluateAwaitingPromise(
                    "AuroraAndroid.load(" + JSONObject.quote(html) + ",320,600,'https://aurora.local/')",
                    "load.html.js", 20_000);
            int paintCallsForPage = runtime.successfulPaintMeasurementsForTesting() - paintMeasurementsBeforePage;
            if (paintCallsForPage <= 0) {
                throw new AssertionError("Aurora layout did not reach Android Paint through the JNI text bridge");
            }
            result.putString("text", "AURORA_NATIVE_TEXT_METRICS_OK Paint calls=" + paintCallsForPage);
            phase("bundled-fixture-complete");
            JSONArray displayList = new JSONArray(displayListJson);
            if (displayList.length() == 0) throw new AssertionError("Aurora returned an empty display list");
            boolean renderedFixtureText = false;
            for (int index = 0; index < displayList.length(); index++) {
                JSONObject command = displayList.getJSONObject(index);
                if ("text".equals(command.optString("op"))
                        && command.optString("text").contains("Aurora")) {
                    renderedFixtureText = true;
                    break;
                }
            }
            if (!renderedFixtureText) {
                throw new AssertionError("Aurora display list did not contain the fixture heading");
            }

            phase("current-script-start");
            String currentScriptHtml = "<!doctype html><html><body><p id=current-script-result>pending</p>"
                    + "<script id=current-script-probe>document.getElementById('current-script-result').textContent="
                    + "document.currentScript===document.getElementById('current-script-probe')?"
                    + "'AURORA_CURRENT_SCRIPT_OK':'AURORA_CURRENT_SCRIPT_FAIL';</script>"
                    + "</body></html>";
            String currentScriptPage = runtime.evaluateAwaitingPromise(
                    "AuroraAndroid.load(" + JSONObject.quote(currentScriptHtml)
                            + ",320,600,'https://aurora.local/current-script')",
                    "load-current-script-fixture.js", 20_000);
            String currentScriptText = displayListText(currentScriptPage);
            if (!currentScriptText.contains("AURORA_CURRENT_SCRIPT_OK")) {
                throw new AssertionError("Android document.currentScript failed: " + currentScriptText);
            }
            result.putString("currentScript", "AURORA_CURRENT_SCRIPT_OK classic inline element identity");
            phase("current-script-complete");

            phase("visibility-state-start");
            String visibilityHtml = "<!doctype html><html><body><p id=visibility-result>pending</p><script>"
                    + "const changes=[];document.getElementById('visibility-result').textContent="
                    + "document.visibilityState+':'+document.hidden;document.addEventListener('visibilitychange',event=>{"
                    + "changes.push(document.visibilityState+':'+document.hidden+':'+(event.target===document));"
                    + "document.getElementById('visibility-result').textContent='AURORA_VISIBILITY_CHANGE_OK|'+"
                    + "changes.length+'|'+changes.join(',')})</script></body></html>";
            String visibilityInitialPage = runtime.evaluateAwaitingPromise(
                    "AuroraAndroid.load(" + JSONObject.quote(visibilityHtml)
                            + ",320,600,'https://aurora.local/visibility')",
                    "load-visibility-fixture.js", 20_000);
            if (!displayListText(visibilityInitialPage).contains("visible:false")) {
                throw new AssertionError("Android page did not start visible: " + displayListText(visibilityInitialPage));
            }
            assertEquals("hidden", runtime.evaluate("AuroraAndroid.setVisibilityState('hidden')",
                    "set-hidden-visibility.js", 2_000));
            assertEquals("visible", runtime.evaluate("AuroraAndroid.setVisibilityState('visible')",
                    "set-visible-visibility.js", 2_000));
            String visibilityResult = runtime.evaluate("AuroraAndroid.setViewport(320,600)",
                    "paint-visibility-fixture.js", 2_000);
            String visibilityText = displayListText(visibilityResult);
            if (!visibilityText.contains("AURORA_VISIBILITY_CHANGE_OK")
                    || !visibilityText.contains("hidden:true:true")
                    || !visibilityText.contains("visible:false:true")) {
                throw new AssertionError("Android document.visibilitychange failed: " + visibilityText);
            }
            result.putString("visibilityState", "AURORA_VISIBILITY_CHANGE_OK hidden/visible state and event target");
            phase("visibility-state-complete");

            phase("viewport-resize-start");
            String responsiveHtml = "<!doctype html><html><head><style>"
                    + "@media (max-width:200px){#probe{font-size:12px}}"
                    + "</style></head><body><div id=probe>Viewport probe</div></body></html>";
            String wideJson = runtime.evaluateAwaitingPromise(
                    "AuroraAndroid.load(" + JSONObject.quote(responsiveHtml)
                            + ",320,600,'https://aurora.local/resize')",
                    "load-resize-fixture.js", 20_000);
            assertEquals("16.0", Double.toString(findTextCommand(new JSONArray(wideJson), "Viewport").optDouble("fontSize")));
            String narrowJson = runtime.evaluate(
                    "AuroraAndroid.setViewport(180,240)", "resize-viewport.js", 20_000);
            assertEquals("12.0", Double.toString(findTextCommand(new JSONArray(narrowJson), "Viewport").optDouble("fontSize")));
            phase("viewport-resize-complete");

            phase("http-fixture-start");
            String networkPage = runtime.evaluateAwaitingPromise(
                    "AuroraAndroid.load(null,320,600,'http://127.0.0.1:4174/network.html')",
                    "load-local-network.html.js", 20_000);
            phase("http-fixture-loaded");
            JSONArray networkDisplayList = new JSONArray(networkPage);
            boolean renderedNetworkDocument = false;
            boolean renderedLinkedStylesheet = false;
            for (int index = 0; index < networkDisplayList.length(); index++) {
                JSONObject command = networkDisplayList.getJSONObject(index);
                if (!"text".equals(command.optString("op"))) continue;
                String text = command.optString("text");
                if (text.contains("LOCAL_NETWORK_RENDER_OK")) renderedNetworkDocument = true;
                if (text.contains("CSS_RESOURCE_APPLIED")
                        && "rgb(0,0,255)".equals(command.optString("color").replace(" ", ""))) {
                    renderedLinkedStylesheet = true;
                }
            }
            if (!renderedNetworkDocument || !renderedLinkedStylesheet) {
                throw new AssertionError("HTTP document or linked CSS did not reach Aurora's display list");
            }
            result.putString("network", "AURORA_HTTP_NAVIGATION_OK document and linked stylesheet");

            phase("local-storage-start");
            String storageWriteHtml = "<!doctype html><html><body><p id=storage-write-result>pending</p><script>"
                    + "let storageProbeStage='local-storage';try{let localWrite='',sessionWrite='';"
                    + "try{localStorage.setItem('aurora-api35-storage-probe','persisted');localWrite='OK'}"
                    + "catch(error){localWrite=error.name+':'+error.message}"
                    + "storageProbeStage='session-storage';"
                    + "try{sessionStorage.setItem('aurora-api35-session-probe','same-tab');sessionWrite='OK'}"
                    + "catch(error){sessionWrite=error.name+':'+error.message}"
                    + "storageProbeStage='dom-update';"
                    + "document.getElementById('storage-write-result').textContent='local='+localWrite+'|session='+sessionWrite;"
                    + "}catch(error){console.error('AURORA_STORAGE_PROBE_EXCEPTION stage='+storageProbeStage+' name='+(error&&error.name||'Error'))}</script></body></html>";
            runtime.evaluateAwaitingPromise("AuroraAndroid.load(" + JSONObject.quote(storageWriteHtml)
                            + ",320,600,'http://127.0.0.1:4174/storage-write.html')",
                    "load-storage-write-fixture.js", 20_000);
            String storageWritePage = runtime.evaluate("AuroraAndroid.setViewport(320,600)",
                    "paint-storage-write-fixture.js", 20_000);
            String storageWriteText = displayListText(storageWritePage);
            String storageWriteDiagnostics = runtime.evaluate("JSON.stringify(AuroraAndroid.getModuleDiagnostics())",
                    "read-storage-write-diagnostics.js", 2_000);
            String storageWriteErrors = runtime.evaluate("JSON.stringify(AuroraAndroid.getPageErrors())",
                    "read-storage-write-errors.js", 2_000);
            if (!storageWriteText.contains("local=OK|session=OK")) {
                String failure = "Android storage write failed: " + storageWriteText
                        + "; diagnostics=" + storageWriteDiagnostics + "; page errors=" + storageWriteErrors;
                deferredFailures.add(failure);
                result.putString("storageWrite", "AURORA_STORAGE_WRITE_FAIL " + failure);
            } else {
                result.putString("storageWrite", "AURORA_STORAGE_WRITE_OK localStorage and sessionStorage");
            }
            String storageReadHtml = "<!doctype html><html><body><p id=storage-result>pending</p><script>"
                    + "let storageProbeStage='local-storage';try{let localRead='',sessionRead='';"
                    + "try{localRead=localStorage.getItem('aurora-api35-storage-probe')==='persisted'?'OK':'missing';localStorage.removeItem('aurora-api35-storage-probe')}"
                    + "catch(error){localRead=error.name+':'+error.message}"
                    + "storageProbeStage='session-storage';"
                    + "try{sessionRead=sessionStorage.getItem('aurora-api35-session-probe')==='same-tab'?'OK':'missing';sessionStorage.removeItem('aurora-api35-session-probe')}"
                    + "catch(error){sessionRead=error.name+':'+error.message}"
                    + "storageProbeStage='dom-update';"
                    + "document.getElementById('storage-result').textContent=localRead==='OK'&&sessionRead==='OK'?"
                    + "'AURORA_LOCAL_STORAGE_PERSISTENCE_OK':'AURORA_LOCAL_STORAGE_PERSISTENCE_FAIL local='+localRead+'|session='+sessionRead;"
                    + "}catch(error){console.error('AURORA_STORAGE_PROBE_EXCEPTION stage='+storageProbeStage+' name='+(error&&error.name||'Error'))}</script></body></html>";
            runtime.evaluateAwaitingPromise("AuroraAndroid.load(" + JSONObject.quote(storageReadHtml)
                            + ",320,600,'http://127.0.0.1:4174/storage-read.html')",
                    "load-storage-read-fixture.js", 20_000);
            String storageReadPage = runtime.evaluate("AuroraAndroid.setViewport(320,600)",
                    "paint-storage-read-fixture.js", 20_000);
            String storageReadText = displayListText(storageReadPage);
            if (!storageReadText.contains("AURORA_LOCAL_STORAGE_PERSISTENCE_OK")) {
                String storageReadDiagnostics = runtime.evaluate("JSON.stringify(AuroraAndroid.getModuleDiagnostics())",
                        "read-storage-persistence-diagnostics.js", 2_000);
                String storageReadErrors = runtime.evaluate("JSON.stringify(AuroraAndroid.getPageErrors())",
                        "read-storage-persistence-errors.js", 2_000);
                String failure = "Origin localStorage persistence failed: " + storageReadText
                        + "; diagnostics=" + storageReadDiagnostics + "; page errors=" + storageReadErrors;
                deferredFailures.add(failure);
                result.putString("storage", "AURORA_LOCAL_STORAGE_PERSISTENCE_FAIL " + failure);
            } else {
                result.putString("storage", "AURORA_LOCAL_STORAGE_PERSISTENCE_OK and sessionStorage retained across page recreation");
            }
            phase("local-storage-complete");

            String renderCompletionHtml = "<!doctype html><html><body><p id=render-result>pending</p><script>"
                    + "const target=document.createElement('div');target.style.cssText='position:absolute;left:0;top:0;width:10px;height:10px';"
                    + "document.body.appendChild(target);let stage=0;const deliveries=[];let observer;"
                    + "observer=new IntersectionObserver(entries=>{const entry=entries[0];deliveries.push(entry.isIntersecting+':'+entry.intersectionRatio);"
                    + "if(stage===0){stage=1;requestAnimationFrame(()=>{target.style.top='1000px'})}"
                    + "else if(stage===1&&!entry.isIntersecting){stage=2;setTimeout(()=>{target.style.top='0px'},0)}"
                    + "else if(stage===2&&entry.isIntersecting){stage=3;observer.disconnect();"
                    + "document.getElementById('render-result').textContent=deliveries.length===3&&deliveries[0]==='true:1'"
                    + "&&deliveries[1]==='false:0'&&deliveries[2]==='true:1'"
                    + "?'JS1D_RENDER_COMPLETION_OK scheduled=frame+timer direct=timer entries='+deliveries.join(',')"
                    + ":'JS1D_RENDER_COMPLETION_FAIL entries='+deliveries.join(',')}});observer.observe(target);"
                    + "</script></body></html>";
            String renderCompletionInitialPage = runtime.evaluateAwaitingPromise(
                    "AuroraAndroid.load(" + JSONObject.quote(renderCompletionHtml)
                            + ",320,600,'http://127.0.0.1:4174/render-completion.html')",
                    "load-render-completion-fixture.js", 20_000);
            boolean renderCompletionScheduled = driveScheduledCallbacksUntilText(runtime, scheduledFrames,
                    scheduledTimers, "JS1D_RENDER_COMPLETION_OK", renderCompletionInitialPage);
            String renderCompletionResult = lastScheduledPageText;
            if (!renderCompletionScheduled || !renderCompletionResult.contains("JS1D_RENDER_COMPLETION_OK")) {
                String failure = "Native render completion contract failed: completed=" + renderCompletionScheduled
                        + "; output=" + renderCompletionResult + "; registrations="
                        + scheduledCallbackDiagnostics(scheduledFrames, scheduledTimers)
                        + "; trace=" + scheduledCallbackTrace();
                deferredFailures.add(failure);
                result.putString("renderCompletion", "JS1D_RENDER_COMPLETION_FAIL " + failure);
            } else {
                result.putString("renderCompletion", renderCompletionResult);
            }
            phase("render-completion-contract-complete");

            phase("file-reader-start");
            String fileReaderHtml = "<!doctype html><html><body><p id=reader-result>pending</p><script>"
                    + "let apiProbeStage='constructors';try{const reader=new FileReader(),encodedReader=new FileReader(),fallbackReader=new FileReader(),events=[],file=new File(['Aurora 🚀'],'aurora.txt',{type:'text/plain'});"
                    + "apiProbeStage='intersection-observer';let intersectionDone=false,intersectionOk=false,rootIntersectionDone=false,rootIntersectionOk=false,clipIntersectionDone=false,clipIntersectionOk=false,complete=()=>{};const intersectionTarget=document.createElement('div');"
                    + "intersectionTarget.style.cssText='position:absolute;left:0;top:0;width:10px;height:10px';document.body.appendChild(intersectionTarget);"
                    + "const intersectionObserver=new IntersectionObserver(entries=>{const entry=entries[0];intersectionDone=true;"
                    + "intersectionOk=entry instanceof IntersectionObserverEntry&&entry.target===intersectionTarget&&entry.isIntersecting"
                    + "&&entry.intersectionRatio===1&&entry.boundingClientRect.width===10&&entry.rootBounds.right===innerWidth;intersectionObserver.disconnect();"
                    + "const intersectionRoot=document.createElement('div'),rootTarget=document.createElement('div');"
                    + "intersectionRoot.style.cssText='position:absolute;left:20px;top:20px;width:30px;height:30px';rootTarget.style.cssText='width:10px;height:10px';"
                    + "intersectionRoot.appendChild(rootTarget);document.body.appendChild(intersectionRoot);"
                    + "const rootObserver=new IntersectionObserver(rootEntries=>{const rootEntry=rootEntries[0];rootIntersectionDone=true;"
                    + "rootIntersectionOk=rootEntry instanceof IntersectionObserverEntry&&rootEntry.target===rootTarget&&rootEntry.isIntersecting"
                    + "&&rootEntry.intersectionRatio===1&&rootEntry.rootBounds.right===intersectionRoot.getBoundingClientRect().right;rootObserver.disconnect();complete()},{root:intersectionRoot,threshold:1});"
                    + "rootObserver.observe(rootTarget);complete()});intersectionObserver.observe(intersectionTarget);"
                    + "const clipContainer=document.createElement('div'),clipTarget=document.createElement('div');"
                    + "clipContainer.style.cssText='position:absolute;left:40px;top:40px;width:20px;height:20px;overflow:hidden';"
                    + "clipTarget.style.cssText='position:absolute;left:15px;top:0;width:10px;height:10px';clipContainer.appendChild(clipTarget);document.body.appendChild(clipContainer);"
                    + "const clipObserver=new IntersectionObserver(entries=>{const entry=entries[0];clipIntersectionDone=true;"
                    + "clipIntersectionOk=entry.isIntersecting&&entry.intersectionRatio===0.5&&entry.intersectionRect.width===5;clipObserver.disconnect();complete()},{rootMargin:'50px'});clipObserver.observe(clipTarget);"
                    + "apiProbeStage='dom-parser';"
                    + "let domParserOk=false;try{const parsed=new DOMParser().parseFromString('<!doctype html><title>Detached</title><p id=parsed-node>DOMParser</p>','text/html');"
                    + "domParserOk=parsed instanceof Document&&parsed instanceof HTMLDocument&&parsed.contentType==='text/html'"
                    + "&&parsed.title==='Detached'&&parsed.getElementById('parsed-node').textContent==='DOMParser'}catch(error){}"
                    + "apiProbeStage='abort-and-timeout';const controller=new AbortController(),reason=new DOMException('cancelled','AbortError');let abortEvents=0,abortTarget=false;"
                    + "controller.signal.addEventListener('abort',event=>{abortEvents++;abortTarget=event instanceof Event&&event.target===controller.signal});"
                    + "controller.abort(reason);controller.abort();const left=new AbortController(),right=new AbortController();"
                    + "const combined=AbortSignal.any([left.signal,right.signal]);let combinedEvents=0;"
                    + "combined.addEventListener('abort',()=>combinedEvents++);right.abort(reason);left.abort();"
                    + "const timeout=AbortSignal.timeout(5);let readDone=false,readOk=false,decoderDone=false,decoderOk=false,fallbackDone=false,fallbackOk=false,streamDone=false,streamOk=false,timeoutDone=false,timeoutOk=false,offscreenOk=false,offscreenBlobDone=false,offscreenBlobOk=false,htmlCanvasBlobDone=false,htmlCanvasBlobOk=false,imageDecodeDone=false,imageDecodeOk=false,imageBitmapBlobDone=false,imageBitmapBlobOk=false,blobImageDone=false,idleDone=false,idleOk=false,offscreen;try{offscreen=new OffscreenCanvas(8,6);const offscreenContext=offscreen.getContext('2d');offscreenContext.fillRect(0,0,8,6);offscreen.width=10;offscreenContext.fillRect(1,1,2,2);const bitmap=offscreen.transferToImageBitmap(),bitmapOk=bitmap instanceof ImageBitmap&&Object.prototype.toString.call(bitmap)==='[object ImageBitmap]'&&bitmap.width===10&&bitmap.height===6;offscreenContext.fillRect(3,3,1,1);const target=document.createElement('canvas'),targetContext=target.getContext('2d');targetContext.drawImage(bitmap,4,5);targetContext.drawImage(offscreen,14,15);bitmap.close();offscreenOk=bitmapOk&&offscreen instanceof OffscreenCanvas&&Object.prototype.toString.call(offscreen)==='[object OffscreenCanvas]'&&offscreenContext instanceof OffscreenCanvasRenderingContext2D&&Object.prototype.toString.call(offscreenContext)==='[object OffscreenCanvasRenderingContext2D]'&&offscreenContext.canvas===offscreen&&offscreen.width===10&&offscreen.height===6&&offscreen.getContext('webgl')===null}catch(error){}complete=()=>{document.getElementById('reader-result').textContent='AURORA_FILE_API_PROGRESS:'+JSON.stringify({readDone,decoderDone,fallbackDone,streamDone,timeoutDone,offscreenBlobDone,htmlCanvasBlobDone,imageDecodeDone,imageBitmapBlobDone,blobImageDone,idleDone,intersectionDone,rootIntersectionDone,clipIntersectionDone,readOk,decoderOk,fallbackOk,streamOk,timeoutOk,offscreenBlobOk,htmlCanvasBlobOk,imageDecodeOk,imageBitmapBlobOk,blobImageOk,idleOk,intersectionOk,rootIntersectionOk,clipIntersectionOk});if(!readDone||!decoderDone||!fallbackDone||!streamDone||!timeoutDone||!offscreenBlobDone||!htmlCanvasBlobDone||!imageDecodeDone||!imageBitmapBlobDone||!blobImageDone||!idleDone||!intersectionDone||!rootIntersectionDone||!clipIntersectionDone)return;"
                    + "const query=new URLSearchParams('bad=%ZZ&utf8=%FF&space=one+two');"
                    + "const queryOk=query.size===3&&query.get('bad')==='%ZZ'&&query.get('utf8')==='�'&&query.get('space')==='one two';"
                    + "const abortOk=controller.signal instanceof EventTarget&&controller.signal.reason===reason&&abortEvents===1&&abortTarget"
                    + "&&combined.aborted&&combined.reason===reason&&combinedEvents===1;"
                    + "const readerMarker=readOk&&fallbackOk?'AURORA_FILE_READER_OK':'AURORA_FILE_READER_FAIL:read';"
                    + "const signalMarker=abortOk&&timeoutOk?'AURORA_ABORT_SIGNAL_OK':'AURORA_ABORT_SIGNAL_FAIL';"
                    + "const queryMarker=queryOk?'AURORA_URLSEARCHPARAMS_OK':'AURORA_URLSEARCHPARAMS_FAIL';"
                    + "const parserMarker=domParserOk?'AURORA_DOM_PARSER_OK':'AURORA_DOM_PARSER_FAIL';"
                    + "const decoderMarker=decoderOk?'AURORA_TEXT_DECODER_OK':'AURORA_TEXT_DECODER_FAIL';"
                    + "const idleMarker=idleOk?'AURORA_IDLE_CALLBACK_OK':'AURORA_IDLE_CALLBACK_FAIL';"
                    + "const beaconMarker=sendBeaconOk?'AURORA_SEND_BEACON_OK':'AURORA_SEND_BEACON_FAIL';"
                    + "const streamMarker=streamOk?'AURORA_READABLE_STREAM_OK':'AURORA_READABLE_STREAM_FAIL';"
                    + "document.getElementById('reader-result').textContent=readerMarker+'|'+decoderMarker+'|'+idleMarker+'|'+beaconMarker+'|'+signalMarker+'|'+queryMarker+'|'+parserMarker+'|'+streamMarker+'|'+(intersectionOk&&rootIntersectionOk?'AURORA_INTERSECTION_OBSERVER_OK':'AURORA_INTERSECTION_OBSERVER_FAIL')+'|'+(clipIntersectionOk?'AURORA_INTERSECTION_CLIP_OK':'AURORA_INTERSECTION_CLIP_FAIL')+'|'+(offscreenOk?'AURORA_OFFSCREEN_CANVAS_OK':'AURORA_OFFSCREEN_CANVAS_FAIL')+'|'+(offscreenBlobOk?'AURORA_OFFSCREEN_CANVAS_BLOB_OK':'AURORA_OFFSCREEN_CANVAS_BLOB_FAIL')+'|'+(htmlCanvasBlobOk?'AURORA_HTML_CANVAS_EXPORT_OK':'AURORA_HTML_CANVAS_EXPORT_FAIL')+'|'+(imageDecodeOk?'AURORA_IMAGE_DECODE_OK':'AURORA_IMAGE_DECODE_FAIL')+'|'+(imageBitmapOk&&imageBitmapBlobOk&&blobImageOk?'AURORA_IMAGE_BITMAP_OK':'AURORA_IMAGE_BITMAP_FAIL')+'|'+(blobUrlOk?'AURORA_BLOB_URL_OK':'AURORA_BLOB_URL_FAIL')+'|blob-image='+blobImageDiagnostic+'|bitmap-components='+imageBitmapOk+'/'+imageBitmapBlobOk+'/'+blobImageOk};"
                    + "let imageBitmapOk=false,blobImageOk=false,blobImageDiagnostic='pending',blobUrlOk=false,sendBeaconOk=false;offscreen.convertToBlob().then(async blob=>{try{const signature=[...new Uint8Array(await blob.slice(0,8).arrayBuffer())].join(',');const encoded=await createImageBitmap(blob);offscreenBlobOk=blob instanceof Blob&&blob.type==='image/png'&&blob.size>0&&signature==='137,80,78,71,13,10,26,10'&&encoded.width===10&&encoded.height===6;encoded.close()}catch(error){}offscreenBlobDone=true;complete()},()=>{offscreenBlobDone=true;complete()});const htmlBlobCanvas=document.createElement('canvas');htmlBlobCanvas.width=1;htmlBlobCanvas.height=1;htmlBlobCanvas.getContext('2d').fillRect(0,0,1,1);htmlBlobCanvas.toBlob(blob=>{if(!blob){htmlCanvasBlobDone=true;complete();return}blob.slice(0,8).arrayBuffer().then(buffer=>{try{htmlCanvasBlobOk=blob instanceof Blob&&blob.type==='image/png'&&[...new Uint8Array(buffer)].join(',')==='137,80,78,71,13,10,26,10'&&htmlBlobCanvas.toDataURL('image/jpeg').startsWith('data:image/png;base64,iVBORw0KGgo')}catch(error){}htmlCanvasBlobDone=true;complete()},()=>{htmlCanvasBlobDone=true;complete()})},'image/jpeg');requestIdleCallback(deadline=>{idleDone=true;idleOk=deadline instanceof IdleDeadline&&Object.prototype.toString.call(deadline)==='[object IdleDeadline]'&&!deadline.didTimeout&&deadline.timeRemaining()>=0;complete()});"
                    + "sendBeaconOk=navigator.sendBeacon('/api','api35-beacon')&&!navigator.sendBeacon('/api','x'.repeat(65537));"
                    + "timeout.addEventListener('abort',event=>{timeoutDone=true;timeoutOk=event.target===timeout&&timeout.reason.name==='TimeoutError';complete()});"
                    + "reader.addEventListener('loadstart',event=>events.push(event instanceof ProgressEvent&&event.target===reader&&reader.readyState===FileReader.LOADING?'start':'bad-start'));"
                    + "reader.addEventListener('progress',event=>events.push(event.loaded===11&&event.total===11?'progress':'bad-progress'));"
                    + "reader.addEventListener('load',event=>events.push(reader.result==='Aurora 🚀'&&event.target===reader?'load':'bad-load'));"
                    + "reader.addEventListener('loadend',event=>{const ok=reader instanceof EventTarget&&reader.readyState===FileReader.DONE"
                    + "&&reader.error===null&&event instanceof ProgressEvent&&events.join('|')==='start|progress|load';readDone=true;readOk=ok;complete()});"
                    + "encodedReader.addEventListener('loadend',()=>{decoderDone=true;let invalidLabel=false,replacementLabel=false;try{new TextDecoder('no-such-encoding')}catch(error){invalidLabel=error.name==='RangeError'}"
                    + "try{new TextDecoder('replacement')}catch(error){replacementLabel=error.name==='RangeError'}"
                    + "decoderOk=encodedReader.result==='€'&&new TextDecoder('iso-8859-1').encoding==='windows-1252'"
                    + "&&new TextDecoder('utf-16le').decode(new Uint8Array([65,0]))==='A'&&invalidLabel&&replacementLabel;complete()});"
                    + "fallbackReader.addEventListener('loadend',()=>{fallbackDone=true;fallbackOk=fallbackReader.result==='€';complete()});"
                    + "(async()=>{const blobReader=new Blob([new Uint8Array([1,2,3])]).stream().getReader();"
                    + "const blobChunk=await blobReader.read(),blobEnd=await blobReader.read();blobReader.releaseLock();"
                    + "const response=new Response(new Uint8Array([65,66])),responseReader=response.body.getReader();"
                    + "const responseChunk=await responseReader.read(),responseEnd=await responseReader.read();responseReader.releaseLock();"
                    + "const blobBytes=await new Blob([new Uint8Array([4,5])]).bytes(),bytesResponse=new Response(new Uint8Array([67,68]));"
                    + "const responseBytes=await bytesResponse.bytes();"
                    + "const request=new Request('/request-body',{method:'POST',body:'request body'}),requestClone=request.clone();"
                    + "const requestReader=request.body.getReader(),requestChunk=await requestReader.read(),requestEnd=await requestReader.read();"
                    + "requestReader.releaseLock();const requestText=await requestClone.text();"
                    + "const formInput=new FormData();formInput.append('repeat','one');formInput.append('repeat','two');"
                    + "formInput.append('upload',new File([new Uint8Array([0,255,65])],'pixel.bin',{type:'application/octet-stream'}));"
                    + "const formRequest=new Request('/form-data',{method:'POST',body:formInput}),parsedRequestForm=await formRequest.formData();"
                    + "const parsedUpload=parsedRequestForm.get('upload'),parsedUploadBytes=[...new Uint8Array(await parsedUpload.arrayBuffer())].join(',');"
                    + "const formBoundary='aurora-api35-form',crlf=String.fromCharCode(13,10);"
                    + "const multipart='--'+formBoundary+crlf+'Content-Disposition: form-data; name=\"field\"'+crlf+crlf+'hello'+crlf+'--'+formBoundary+'--'+crlf;"
                    + "const formResponse=new Response(multipart,{headers:{'content-type':'multipart/form-data; boundary='+formBoundary}}),parsedResponseForm=await formResponse.formData();"
                    + "const urlFormResponse=new Response('q=one+two&q=three',{headers:{'content-type':'application/x-www-form-urlencoded'}}),parsedUrlForm=await urlFormResponse.formData();"
                    + "const teeSource=ReadableStream.from([new Uint8Array([49])]),[teeLeft,teeRight]=teeSource.tee();"
                    + "const teeLeftReader=teeLeft.getReader(),teeRightReader=teeRight.getReader();"
                    + "const teeLeftChunk=await teeLeftReader.read(),teeRightChunk=await teeRightReader.read();"
                    + "const teeLeftEnd=await teeLeftReader.read(),teeRightEnd=await teeRightReader.read();"
                    + "teeLeftReader.releaseLock();teeRightReader.releaseLock();"
                    + "const sinkWrites=[],writable=new WritableStream({write(chunk){sinkWrites.push([...chunk].join(','))},close(){sinkWrites.push('close')}}),writer=writable.getWriter();"
                    + "await writer.write(new Uint8Array([5,6]));await writer.close();const writerClosed=await writer.closed.then(()=>true);writer.releaseLock();"
                    + "const pipeValues=[],pipeSource=ReadableStream.from([new Uint8Array([7])]),pipeDestination=new WritableStream({write(chunk){pipeValues.push(chunk[0])},close(){pipeValues.push('closed')}});"
                    + "await pipeSource.pipeTo(pipeDestination);let transformedController;"
                    + "const transformed=ReadableStream.from([41]).pipeThrough(new TransformStream({transform(value,controller){controller.enqueue(value+1)}})),transformedReader=transformed.getReader();"
                    + "const transformedValue=await transformedReader.read(),transformedEnd=await transformedReader.read();transformedReader.releaseLock();"
                    + "const encoderStream=new TextEncoderStream(),encodedStreamChunks=[],encodedStreamDone=encoderStream.readable.pipeTo(new WritableStream({write(chunk){encodedStreamChunks.push([...chunk].join(','))}})),encoderWriter=encoderStream.writable.getWriter();"
                    + "await encoderWriter.write('A');await encoderWriter.write('😀');await encoderWriter.close();encoderWriter.releaseLock();await encodedStreamDone;"
                    + "const decoderStream=new TextDecoderStream('utf-8',{fatal:true}),decodedStreamChunks=[],decodedStreamDone=decoderStream.readable.pipeTo(new WritableStream({write(value){decodedStreamChunks.push(value)}})),decoderWriter=decoderStream.writable.getWriter();"
                    + "await decoderWriter.write(new Uint8Array([240,159]));await decoderWriter.write(new Uint8Array([152,128]));await decoderWriter.close();decoderWriter.releaseLock();await decodedStreamDone;"
                    + "const textEncodingStreamsOk=encoderStream instanceof TextEncoderStream&&encoderStream.encoding==='utf-8'&&encodedStreamChunks.join('|')==='65|240,159,152,128'"
                    + "&&decoderStream instanceof TextDecoderStream&&decoderStream.encoding==='utf-8'&&decoderStream.fatal&&decodedStreamChunks.join('|')==='😀';"
                    + "const objectBlob=new Blob([new Uint8Array([65,0,255])],{type:'application/octet-stream'}),objectUrl=URL.createObjectURL(objectBlob),parsedObjectUrl=new URL(objectUrl);"
                    + "const objectResponse=await fetch(objectUrl),objectBytes=[...new Uint8Array(await objectResponse.arrayBuffer())].join(','),headResponse=await fetch(objectUrl,{method:'HEAD'});"
                    + "const objectHeadOk=headResponse.body===null&&headResponse.headers.get('content-length')==='3';URL.revokeObjectURL(objectUrl);"
                    + "const revokedObjectUrlRejected=await fetch(objectUrl).then(()=>false,error=>error instanceof TypeError);"
                    + "blobUrlOk=parsedObjectUrl.protocol==='blob:'&&parsedObjectUrl.origin==='null'&&objectResponse.status===200"
                    + "&&objectResponse.headers.get('content-type')==='application/octet-stream'&&objectBytes==='65,0,255'"
                    + "&&headResponse.status===200&&objectHeadOk&&revokedObjectUrlRejected;"
                    + "streamOk=blobChunk.value.join(',')==='1,2,3'&&blobEnd.done&&response.body instanceof ReadableStream"
                    + "&&responseChunk.value.join(',')==='65,66'&&responseEnd.done&&response.bodyUsed"
                    + "&&blobBytes.join(',')==='4,5'&&responseBytes.join(',')==='67,68'&&bytesResponse.bodyUsed"
                    + "&&request.body instanceof ReadableStream&&requestChunk.value.length===12&&requestEnd.done"
                    + "&&request.bodyUsed&&requestText==='request body'&&requestClone.bodyUsed"
                    + "&&parsedRequestForm.getAll('repeat').join(',')==='one,two'&&parsedUpload instanceof File"
                    + "&&parsedUpload.name==='pixel.bin'&&parsedUpload.type==='application/octet-stream'&&parsedUploadBytes==='0,255,65'"
                    + "&&formRequest.bodyUsed&&parsedResponseForm.get('field')==='hello'&&formResponse.bodyUsed"
                    + "&&parsedUrlForm.getAll('q').join(',')==='one two,three'&&urlFormResponse.bodyUsed"
                    + "&&teeLeftChunk.value.join(',')==='49'&&teeRightChunk.value.join(',')==='49'"
                    + "&&teeLeftEnd.done&&teeRightEnd.done&&!teeSource.locked"
                    + "&&sinkWrites.join('|')==='5,6|close'&&writerClosed&&!writable.locked"
                    + "&&pipeValues.join('|')==='7|closed'&&!pipeSource.locked&&!pipeDestination.locked"
                    + "&&transformedValue.value===42&&transformedEnd.done&&textEncodingStreamsOk;streamDone=true;complete()})()"
                    + ".catch(()=>{streamDone=true;streamOk=false;complete()});"
                    + "const decodedImage=new Image();decodedImage.src='/pixel.png';decodedImage.decode().then(()=>{imageDecodeDone=true;imageDecodeOk=decodedImage instanceof HTMLImageElement&&decodedImage.complete&&decodedImage.naturalWidth>0&&decodedImage.naturalHeight>0;complete()},()=>{imageDecodeDone=true;complete()});"
                    + "decodedImage.decode().then(()=>createImageBitmap(decodedImage)).then(imageBitmap=>{const bitmapCanvas=document.createElement('canvas');bitmapCanvas.getContext('2d').drawImage(imageBitmap,0,0);imageBitmapOk=imageBitmap instanceof ImageBitmap&&Object.prototype.toString.call(imageBitmap)==='[object ImageBitmap]'&&imageBitmap.width===decodedImage.naturalWidth&&imageBitmap.height===decodedImage.naturalHeight;imageBitmap.close();complete()},()=>{imageBitmapOk=false;complete()});"
                    + "fetch('/pixel.png').then(response=>response.blob()).then(blob=>createImageBitmap(blob)).then(bitmap=>{const bitmapCanvas=document.createElement('canvas');bitmapCanvas.getContext('2d').drawImage(bitmap,0,0);imageBitmapBlobOk=bitmap instanceof ImageBitmap&&bitmap.width>0&&bitmap.height>0;bitmap.close();imageBitmapBlobDone=true;complete()},()=>{imageBitmapBlobDone=true;complete()});"
                    + "fetch('/pixel.png').then(response=>response.blob()).then(async blob=>{const imageUrl=URL.createObjectURL(blob),image=new Image();const propertyImageOk=await new Promise(resolve=>{image.onload=()=>{let ok=false;try{const imageCanvas=document.createElement('canvas');imageCanvas.getContext('2d').drawImage(image,0,0);ok=image instanceof HTMLImageElement&&image.complete&&image.naturalWidth>0&&image.currentSrc===imageUrl;blobImageDiagnostic='property:'+image.complete+':'+image.naturalWidth+'x'+image.naturalHeight+':'+(image.currentSrc===imageUrl?'src-ok':'src-mismatch')}catch(error){blobImageDiagnostic='property:'+error.name}URL.revokeObjectURL(imageUrl);resolve(ok)};image.onerror=()=>{blobImageDiagnostic='property:load-error';URL.revokeObjectURL(imageUrl);resolve(false)};image.src=imageUrl});const markupUrl=URL.createObjectURL(blob),container=document.createElement('div');container.innerHTML='<img src=\"'+markupUrl+'\">';const markupImage=container.querySelector('img');const markupImageOk=await new Promise(resolve=>{markupImage.onload=()=>{let ok=false;try{const imageCanvas=document.createElement('canvas');imageCanvas.getContext('2d').drawImage(markupImage,0,0);ok=markupImage.complete&&markupImage.naturalWidth>0&&markupImage.currentSrc===markupUrl;blobImageDiagnostic+='|markup:'+markupImage.complete+':'+markupImage.naturalWidth+'x'+markupImage.naturalHeight+':'+(markupImage.currentSrc===markupUrl?'src-ok':'src-mismatch')}catch(error){blobImageDiagnostic+='|markup:'+error.name}URL.revokeObjectURL(markupUrl);resolve(ok)};markupImage.onerror=()=>{blobImageDiagnostic+='|markup:load-error';URL.revokeObjectURL(markupUrl);resolve(false)}});blobImageOk=propertyImageOk&&markupImageOk}).then(()=>{blobImageDone=true;complete()},()=>{blobImageDone=true;blobImageDiagnostic+='|probe-error';blobImageOk=false;complete()});"
                    + "encodedReader.readAsText(new Blob([new Uint8Array([128])]),'iso-8859-1');"
                    + "fallbackReader.readAsText(new Blob([new Uint8Array([226,130,172])]),'no-such-encoding');"
                    + "reader.readAsText(file);"
                    + "}catch(error){console.error('AURORA_FILE_PROBE_EXCEPTION stage='+apiProbeStage+' name='+(error&&error.name||'Error')+' message='+String(error&&error.message||''))}</script></body></html>";
            String fileReaderInitialPage = runtime.evaluateAwaitingPromise("AuroraAndroid.load(" + JSONObject.quote(fileReaderHtml)
                            + ",320,600,'http://127.0.0.1:4174/file-reader.html')",
                    "load-file-reader-fixture.js", 20_000);
            boolean fileProbeScheduled = driveScheduledCallbacksUntilText(runtime, scheduledFrames, scheduledTimers,
                    "AURORA_IMAGE_BITMAP_OK", fileReaderInitialPage);
            String fileReaderApiResultText = lastScheduledPageText;
            String[] fileApiMarkers = {
                "AURORA_FILE_READER_OK", "AURORA_TEXT_DECODER_OK", "AURORA_ABORT_SIGNAL_OK",
                "AURORA_URLSEARCHPARAMS_OK", "AURORA_DOM_PARSER_OK", "AURORA_READABLE_STREAM_OK",
                "AURORA_OFFSCREEN_CANVAS_OK", "AURORA_OFFSCREEN_CANVAS_BLOB_OK",
                "AURORA_HTML_CANVAS_EXPORT_OK", "AURORA_IMAGE_DECODE_OK", "AURORA_IMAGE_BITMAP_OK",
                "AURORA_INTERSECTION_OBSERVER_OK", "AURORA_INTERSECTION_CLIP_OK",
                "AURORA_BLOB_URL_OK", "AURORA_IDLE_CALLBACK_OK", "AURORA_SEND_BEACON_OK",
            };
            List<String> missingFileApiMarkers = new ArrayList<>();
            for (String marker : fileApiMarkers) {
                if (!fileReaderApiResultText.contains(marker)) missingFileApiMarkers.add(marker);
            }
            if (!fileProbeScheduled) {
                missingFileApiMarkers.add("scheduler completion (timers=" + scheduledTimers.size()
                        + ", frames=" + scheduledFrames.size() + ")");
            }
            if (!missingFileApiMarkers.isEmpty()) {
                String fileProbeErrors = runtime.evaluate("JSON.stringify(AuroraAndroid.getPageErrors())",
                        "read-file-api-probe-errors.js", 2_000);
                String fileProbeDiagnostics = runtime.evaluate("JSON.stringify(AuroraAndroid.getModuleDiagnostics())",
                        "read-file-api-probe-diagnostics.js", 2_000);
                String imageDecodeDiagnostics = runtime.evaluate("JSON.stringify(AuroraAndroid.getImageDecodeDiagnostics())",
                        "read-image-decode-diagnostics.js", 2_000);
                String failure = "Android page API probe missing " + String.join(", ", missingFileApiMarkers)
                        + "; output=" + fileReaderApiResultText + "; diagnostics=" + fileProbeDiagnostics
                        + "; page errors=" + fileProbeErrors + "; image decode=" + imageDecodeDiagnostics
                        + "; standalone registrations=" + scheduledCallbackDiagnostics(scheduledFrames, scheduledTimers)
                        + "; delivered callback trace=" + scheduledCallbackTrace();
                deferredFailures.add(failure);
                result.putString("fileApiProbes", "AURORA_FILE_API_PROBE_FAIL " + failure);
            } else {
                result.putString("fileApiProbes", "AURORA_FILE_API_PROBES_OK FileReader, streams, image, canvas, observer and URL APIs");
            }
            result.putString("fileReader", markerStatus(fileReaderApiResultText, "AURORA_FILE_READER_OK", "UTF-8 text and unknown-label fallback"));
            result.putString("textDecoder", markerStatus(fileReaderApiResultText, "AURORA_TEXT_DECODER_OK", "windows-1252 and UTF-16 encoding labels"));
            result.putString("abortSignal", markerStatus(fileReaderApiResultText, "AURORA_ABORT_SIGNAL_OK", "EventTarget, any(), timeout() and reasons"));
            result.putString("urlSearchParams", markerStatus(fileReaderApiResultText, "AURORA_URLSEARCHPARAMS_OK", "size and forgiving percent/UTF-8 decoding"));
            result.putString("domParser", markerStatus(fileReaderApiResultText, "AURORA_DOM_PARSER_OK", "detached HTMLDocument and node queries"));
            result.putString("readableStream", markerStatus(fileReaderApiResultText, "AURORA_READABLE_STREAM_OK", "Request/Blob/Response body streams and bytes()"));
            result.putString("offscreenCanvas", markerStatus(fileReaderApiResultText, "AURORA_OFFSCREEN_CANVAS_OK", "detached 2D context and drawImage transfer"));
            result.putString("htmlCanvasExport", markerStatus(fileReaderApiResultText, "AURORA_HTML_CANVAS_EXPORT_OK", "bounded toBlob and toDataURL PNG output"));
            result.putString("imageDecode", markerStatus(fileReaderApiResultText, "AURORA_IMAGE_DECODE_OK", "asynchronous image completion and natural dimensions"));
            result.putString("imageBitmap", markerStatus(fileReaderApiResultText, "AURORA_IMAGE_BITMAP_OK", "image snapshots, drawImage and close"));
            String canvasReadbackDebugHtml = "<!doctype html><html><body><p id=canvas-readback>pending</p><script>"
                    + "const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;"
                    + "canvas.getContext('2d').fillRect(0,0,1,1);let detail='';"
                    + "try{const url=canvas.toDataURL('image/jpeg');detail='url='+url.slice(0,40)+':'+url.length;"
                    + "document.getElementById('canvas-readback').textContent="
                    + "'AURORA_CANVAS_EXPORT_DIAGNOSTIC:'+detail+'|blob=PENDING';"
                    + "canvas.toBlob(blob=>{if(!blob){document.getElementById('canvas-readback').textContent="
                    + "'AURORA_CANVAS_EXPORT_DIAGNOSTIC:'+detail+'|blob=NULL';return}blob.slice(0,8).arrayBuffer()"
                    + ".then(buffer=>{document.getElementById('canvas-readback').textContent="
                    + "'AURORA_CANVAS_EXPORT_DIAGNOSTIC:'+detail+'|blob='+blob.type+':'+blob.size+':'+"
                    + "[...new Uint8Array(buffer)].join(',')})},'image/jpeg')}"
                    + "catch(error){document.getElementById('canvas-readback').textContent="
                    + "'AURORA_CANVAS_EXPORT_DIAGNOSTIC:ERROR:'+error.name+':'+error.message}"
                    + "</script></body></html>";
            String canvasReadbackDebugPage = runtime.evaluateAwaitingPromise(
                    "AuroraAndroid.load(" + JSONObject.quote(canvasReadbackDebugHtml)
                            + ",320,600,'http://127.0.0.1:4174/canvas-readback-debug.html')",
                    "load-canvas-readback-debug.js", 20_000);
            boolean canvasExportDiagnosticCompleted = driveScheduledCallbacksUntilText(runtime,
                    scheduledFrames, scheduledTimers, "AURORA_CANVAS_EXPORT_DIAGNOSTIC", canvasReadbackDebugPage);
            result.putString("canvasReadbackDebug", canvasExportDiagnosticCompleted
                    ? lastScheduledPageText : displayListText(canvasReadbackDebugPage));
            String imageBitmapDebugHtml = "<!doctype html><html><body><p id=image-bitmap-debug>pending</p><script>"
                    + "const bitmapResults=[],sourceCanvas=document.createElement('canvas');sourceCanvas.width=1;"
                    + "sourceCanvas.height=1;sourceCanvas.getContext('2d').fillRect(0,0,1,1);"
                    + "function reportBitmap(name,bitmap){try{const target=document.createElement('canvas');"
                    + "target.getContext('2d').drawImage(bitmap,0,0);return name+'='+(bitmap instanceof ImageBitmap"
                    + "&&bitmap.width>0&&bitmap.height>0?'OK':'INVALID')}catch(error){return name+'=draw:'+error.name}"
                    + "finally{if(bitmap&&typeof bitmap.close==='function')bitmap.close()}}"
                    + "const probes=[createImageBitmap(sourceCanvas).then(bitmap=>reportBitmap('canvas',bitmap),"
                    + "error=>'canvas='+error.name),fetch('/pixel.png').then(response=>response.blob())"
                    + ".then(blob=>createImageBitmap(blob)).then(bitmap=>reportBitmap('blob',bitmap),"
                    + "error=>'blob='+error.name),new Promise(resolve=>{const image=new Image();image.onload=()=>"
                    + "createImageBitmap(image).then(bitmap=>resolve(reportBitmap('image',bitmap)),"
                    + "error=>resolve('image='+error.name));image.onerror=()=>resolve('image=load-error');"
                    + "image.src='/pixel.png'})];Promise.all(probes).then(values=>{document.getElementById('image-bitmap-debug')"
                    + ".textContent='AURORA_IMAGE_BITMAP_DIAGNOSTIC:'+values.join('|')})</script></body></html>";
            String imageBitmapDebugPage = runtime.evaluateAwaitingPromise(
                    "AuroraAndroid.load(" + JSONObject.quote(imageBitmapDebugHtml)
                            + ",320,600,'http://127.0.0.1:4174/image-bitmap-debug.html')",
                    "load-image-bitmap-debug.js", 20_000);
            boolean imageBitmapDiagnosticCompleted = driveScheduledCallbacksUntilText(runtime,
                    scheduledFrames, scheduledTimers, "AURORA_IMAGE_BITMAP_DIAGNOSTIC", imageBitmapDebugPage);
            result.putString("imageBitmapDiagnostics", imageBitmapDiagnosticCompleted
                    ? lastScheduledPageText : displayListText(imageBitmapDebugPage));
            result.putString("intersectionObserver", markerStatus(fileReaderApiResultText, "AURORA_INTERSECTION_OBSERVER_OK", "viewport ratio and branded entry"));
            result.putString("intersectionObserverClip", markerStatus(fileReaderApiResultText, "AURORA_INTERSECTION_CLIP_OK", "overflow ancestor scrollport clipping"));
            result.putString("blobUrl", markerStatus(fileReaderApiResultText, "AURORA_BLOB_URL_OK", "bounded object URLs, Fetch, HEAD and revoke"));
            result.putString("idleCallback", markerStatus(fileReaderApiResultText, "AURORA_IDLE_CALLBACK_OK", "frame deadline and timeRemaining"));
            result.putString("sendBeacon", markerStatus(fileReaderApiResultText, "AURORA_SEND_BEACON_OK", "bounded POST queuing"));
            phase("file-reader-complete");

            boolean textEncodingPassed = false;
            boolean fileApiPassed = false;
            String guestApiResultText = "";
            phase("text-file-api-start");
            String textFileApiHtml = "<!doctype html><html><body><p id=text-file-api-result>pending</p><script>"
                    + "let textEncodingMarker='FAIL',fileApiMarker='FAIL';try{const encoder=new TextEncoder(),"
                    + "decoder=new TextDecoder('UTF8'),bytes=encoder.encode('Aurora 🚀'),stream=new TextDecoder();"
                    + "let fatalError='';try{new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array([255]))}"
                    + "catch(error){fatalError=error.name}const textChecks=[encoder.encoding==='utf-8',"
                    + "decoder.decode(bytes)==='Aurora 🚀',encoder.encodeInto('A😀B',new Uint8Array(4)).read===1,"
                    + "stream.decode(new Uint8Array([240,159]),{stream:true})==='',"
                    + "stream.decode(new Uint8Array([152,128]))==='😀',"
                    + "new TextDecoder().decode(new Uint8Array([239,187,191,65]))==='A',fatalError==='TypeError'];"
                    + "textEncodingMarker=textChecks.every(Boolean)?'AURORA_TEXT_ENCODING_OK':"
                    + "'AURORA_TEXT_ENCODING_FAIL:'+textChecks.join(',');}catch(error){textEncodingMarker="
                    + "'AURORA_TEXT_ENCODING_ERROR:'+error.name}try{const file=new File(['Aurora'],'aurora.txt',"
                    + "{type:'text/plain',lastModified:123}),form=new FormData();form.append('asset',file);"
                    + "const fileChecks=[file instanceof File,file instanceof Blob,"
                    + "Object.prototype.toString.call(file)==='[object File]',file.name==='aurora.txt',"
                    + "file.size===6,file.lastModified===123,form.get('asset')===file];"
                    + "fileApiMarker=fileChecks.every(Boolean)?'AURORA_FILE_API_OK':"
                    + "'AURORA_FILE_API_FAIL:'+fileChecks.join(',');}catch(error){fileApiMarker="
                    + "'AURORA_FILE_API_ERROR:'+error.name}document.getElementById('text-file-api-result').textContent="
                    + "textEncodingMarker+'|'+fileApiMarker;</script></body></html>";
            String textFileApiPage = runtime.evaluateAwaitingPromise(
                    "AuroraAndroid.load(" + JSONObject.quote(textFileApiHtml)
                            + ",320,600,'http://127.0.0.1:4174/text-file-api.html')",
                    "load-text-file-api-fixture.js", 20_000);
            String textFileApiResultText = displayListText(textFileApiPage);
            textEncodingPassed = textFileApiResultText.contains("AURORA_TEXT_ENCODING_OK");
            fileApiPassed = textFileApiResultText.contains("AURORA_FILE_API_OK");
            result.putString("textEncoding", markerStatus(textFileApiResultText,
                    "AURORA_TEXT_ENCODING_OK", "TextEncoder/TextDecoder UTF-8 support"));
            result.putString("fileApi", markerStatus(textFileApiResultText,
                    "AURORA_FILE_API_OK", "File and FormData metadata"));
            phase("text-file-api-complete");
            phase("web-font-start");
            String fontHtml = "<!doctype html><html><head><style title='Aurora CSSOM source'>"
                    + "@font-face{font-family:'Aurora CSS Font';src:url('/test-font.ttf');font-weight:400}"
                    + "#css-font{font:400 20px 'Aurora CSS Font'}#guest-font{font:400 20px 'Aurora Guest Font'}"
                    + "</style></head><body><p id=css-font>AURORA_CSS_FONT_OK</p>"
                    + "<p id=guest-font-status>pending</p><script>const guestStage=stage=>{const output=document.getElementById('guest-font-status');output.textContent+=(output.textContent?'|':'')+stage};guestStage('GUEST_SCRIPT_STARTED');"
                    + "let textEncodingOk=false,textEncodingError='';try{"
                    + "const textEncoder=new TextEncoder(),textDecoder=new TextDecoder('UTF8');"
                    + "const textBytes=textEncoder.encode('Aurora 🚀'),textStream=new TextDecoder();"
                    + "let textFatalError='';try{new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array([255]))}catch(error){textFatalError=error.name}"
                    + "textEncodingOk=textEncoder.encoding==='utf-8'&&textDecoder.decode(textBytes)==='Aurora 🚀'"
                    + "&&textEncoder.encodeInto('A😀B',new Uint8Array(4)).read===1"
                    + "&&textStream.decode(new Uint8Array([240,159]),{stream:true})===''"
                    + "&&textStream.decode(new Uint8Array([152,128]))==='😀'"
                    + "&&new TextDecoder().decode(new Uint8Array([239,187,191,65]))==='A'&&textFatalError==='TypeError';"
                    + "}catch(error){textEncodingError=error.name+':'+error.message}"
                    + "let fileApiOk=false,fileApiError='';try{const guestFile=new File(['Aurora'],'aurora.txt',{type:'text/plain',lastModified:123});"
                    + "const fileFields=new FormData();fileFields.append('asset',guestFile);"
                    + "fileApiOk=guestFile instanceof File&&guestFile instanceof Blob"
                    + "&&Object.prototype.toString.call(guestFile)==='[object File]'&&guestFile.name==='aurora.txt'"
                    + "&&guestFile.size===6&&guestFile.lastModified===123&&fileFields.get('asset')===guestFile;"
                    + "}catch(error){fileApiError=error.name+':'+error.message}"
                    + "const cryptoView=new Uint8Array(24).subarray(4,20);const cryptoResult=crypto.getRandomValues(cryptoView);"
                    + "const cryptoAgain=crypto.getRandomValues(new Uint8Array(16));const cryptoUuid=crypto.randomUUID();"
                    + "let cryptoDataViewError='',cryptoFloatError='',cryptoQuotaError='';"
                    + "try{crypto.getRandomValues(new DataView(new ArrayBuffer(4)))}catch(error){cryptoDataViewError=error.name}"
                    + "try{crypto.getRandomValues(new Float32Array(1))}catch(error){cryptoFloatError=error.name}"
                    + "try{crypto.getRandomValues(new Uint8Array(65537))}catch(error){cryptoQuotaError=error.name}"
                    + "const cryptoOk=isSecureContext&&cryptoResult===cryptoView&&cryptoView.some(value=>value!==0)"
                    + "&&cryptoView.some((value,index)=>value!==cryptoAgain[index])"
                    + "&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(cryptoUuid)"
                    + "&&cryptoDataViewError==='TypeError'&&cryptoFloatError==='TypeError'&&cryptoQuotaError==='QuotaExceededError';"
                    + "const face=new FontFace('Aurora Guest Font','url(/test-font.ttf)',{weight:'400'});"
                    + "const localFace=new FontFace('Aurora Local Alias','local(\\\"sans-serif\\\")',{weight:'400'});"
                    + "const fontEvents=[];let readySettled=false;"
                    + "document.fonts.addEventListener('loading',event=>{fontEvents.push(event.type+':'+(event instanceof FontFaceSetLoadEvent)+':'+event.fontfaces.length);document.getElementById('guest-font-status').textContent='GUEST_FONT_LOADING';document.fonts.ready.then(()=>{readySettled=true})},{once:true});"
                    + "document.fonts.addEventListener('loadingdone',event=>{fontEvents.push(event.type+':'+(event instanceof FontFaceSetLoadEvent)+':'+event.fontfaces.length);document.getElementById('guest-font-status').textContent='GUEST_FONT_LOADING_DONE'});"
                    + "document.fonts.add(face);document.fonts.add(localFace);"
                    + "guestStage('GUEST_FONT_REQUESTS_STARTED');"
                    + "Promise.all([Promise.resolve().then(()=>document.fonts.load(\"20px 'Aurora Guest Font'\")).catch(error=>{throw new Error('guest-font-load:'+error.message+':'+String(error.stack||'').slice(0,1024))}),Promise.resolve().then(()=>document.fonts.load(\"20px 'Aurora Local Alias'\")).catch(error=>{throw new Error('local-font-load:'+error.message+':'+String(error.stack||'').slice(0,1024))}),Promise.resolve().then(()=>crypto.subtle.digest('SHA-256',new Uint8Array([97,98,99]))).catch(error=>{throw new Error('crypto-digest:'+error.message+':'+String(error.stack||'').slice(0,1024))})]).then(async ([guest,aliases,digestBytes])=>{"
                    + "guestStage('GUEST_STAGE_PROMISES_RESOLVED');"
                    + "const cryptoDigestHex=Array.from(new Uint8Array(digestBytes),value=>value.toString(16).padStart(2,'0')).join('');"
                    + "const cryptoDigestOk=cryptoDigestHex==='ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';"
                    + "const loaded=guest[0],local=aliases[0];"
                    + "const sheet=document.styleSheets.item(0);const cssomIndex=sheet.insertRule('#guest-font-status { color: purple; }',0);"
                    + "const cssomRule=sheet.cssRules.item(cssomIndex);cssomRule.style.setProperty('background-color','red','important');"
                    + "const removedColor=cssomRule.style.removeProperty('color');cssomRule.style.borderTopWidth='2px';"
                    + "const cssomOwnerOk=sheet.ownerNode===document.querySelector('style')"
                    + "&&sheet.ownerNode.sheet===sheet&&'sheet' in sheet.ownerNode&&sheet.title==='Aurora CSSOM source';"
                    + "const cssomOk=cssomOwnerOk&&cssomRule.selectorText==='#guest-font-status'&&removedColor==='purple'"
                    + "&&cssomRule.style.getPropertyValue('background-color')==='red'"
                    + "&&cssomRule.style.getPropertyPriority('background-color')==='important'"
                    + "&&cssomRule.style.borderTopWidth==='2px'&&cssomRule.style.length===2;"
                    + "guestStage('GUEST_STAGE_CSSOM_RULE_OK');"
                    + "await new Promise(resolve=>setTimeout(resolve,0));"
                    + "cssomRule.style.cssText='color: green; font-weight: 700;';"
                    + "const cssomTextOk=cssomRule.style.cssText==='color: green; font-weight: 700;'"
                    + "&&cssomRule.style.length===2&&cssomRule.style.color==='green';sheet.deleteRule(cssomIndex);"
                    + "guestStage('GUEST_STAGE_CSSOM_TEXT_OK');"
                    + "await new Promise(resolve=>setTimeout(resolve,0));"
                    + "const disabledStyleIndex=sheet.insertRule('.cssom-disabled-probe { color: rgb(12, 34, 56); }',0);"
                    + "const disabledProbe=document.createElement('p');disabledProbe.className='cssom-disabled-probe';document.body.appendChild(disabledProbe);"
                    + "const enabledProbeColor=getComputedStyle(disabledProbe).color;await new Promise(resolve=>setTimeout(resolve,0));"
                    + "sheet.disabled=true;"
                    + "const disabledProbeColor=getComputedStyle(disabledProbe).color;await new Promise(resolve=>setTimeout(resolve,0));"
                    + "sheet.disabled=false;"
                    + "const restoredProbeColor=getComputedStyle(disabledProbe).color;"
                    + "const cssSheetDisabledOk=sheet.disabled===false&&enabledProbeColor==='rgb(12, 34, 56)'"
                    + "&&disabledProbeColor!==enabledProbeColor&&restoredProbeColor===enabledProbeColor;"
                    + "guestStage('GUEST_STAGE_CSSOM_DISABLED_OK');"
                    + "await new Promise(resolve=>setTimeout(resolve,0));"
                    + "sheet.deleteRule(disabledStyleIndex);disabledProbe.remove();"
                    + "const selectorIndex=sheet.insertRule('#guest-font-status { color: black; }',0);"
                    + "const selectorRule=sheet.cssRules.item(selectorIndex);selectorRule.selectorText='#guest-font-status.changed';"
                    + "const cssSelectorOk=selectorRule.selectorText==='#guest-font-status.changed';"
                    + "selectorRule.selectorText='#guest-font-status';sheet.deleteRule(selectorIndex);"
                    + "const keyframesIndex=sheet.insertRule('@keyframes android-smoke { from { opacity: 0; } to { opacity: 1; } }',0);"
                    + "const keyframes=sheet.cssRules.item(keyframesIndex);keyframes.appendRule('50% { opacity: 0.5; }');"
                    + "const keyframe=keyframes.findRule('50%');keyframe.keyText='60%';"
                    + "const cssKeyframesOk=keyframe===keyframes.cssRules.item(2)&&keyframe.keyText==='60%'"
                    + "&&keyframe.style.opacity==='0.5'&&keyframe.parentRule===keyframes;keyframe.keyText='50%';"
                    + "keyframes.deleteRule('50%');const cssKeyframesRemoved=keyframes.cssRules.length===2"
                    + "&&keyframes.findRule('50%')===null;sheet.deleteRule(keyframesIndex);"
                    + "guestStage('GUEST_STAGE_CSSOM_KEYFRAMES_OK');"
                    + "await new Promise(resolve=>setTimeout(resolve,0));"
                    + "const mediaProbe=document.createElement('p');mediaProbe.id='cssom-media-probe';document.body.appendChild(mediaProbe);"
                    + "await new Promise(resolve=>setTimeout(resolve,0));"
                    + "const mediaIndex=sheet.insertRule('#cssom-media-probe { color: rgb(12, 34, 56); }',0);"
                    + "await new Promise(resolve=>setTimeout(resolve,0));"
                    + "const media=sheet.media;media.mediaText='(min-width: 400px)';"
                    + "await new Promise(resolve=>setTimeout(resolve,0));"
                    + "const mediaInactiveColor=getComputedStyle(mediaProbe).color;await new Promise(resolve=>setTimeout(resolve,0));"
                    + "media.mediaText='all';await new Promise(resolve=>setTimeout(resolve,0));"
                    + "const mediaActiveColor=getComputedStyle(mediaProbe).color;"
                    + "await new Promise(resolve=>setTimeout(resolve,0));media.appendMedium('screen');"
                    + "const mediaListOk=media instanceof MediaList&&sheet.media===media&&media.length===2"
                    + "&&media[0]==='all'&&media[1]==='screen'&&sheet.ownerNode.media==='all, screen';"
                    + "media.deleteMedium('all');let missingMediumError='';"
                    + "try{media.deleteMedium('print')}catch(error){missingMediumError=error.name}"
                    + "media.mediaText='';const cssSheetMediaOk=mediaInactiveColor!==mediaActiveColor"
                    + "&&mediaActiveColor==='rgb(12, 34, 56)'&&mediaListOk&&missingMediumError==='NotFoundError'"
                    + "&&media.length===0&&sheet.ownerNode.media==='';sheet.deleteRule(mediaIndex);mediaProbe.remove();"
                    + "guestStage('GUEST_STAGE_CSSOM_MEDIA_OK');"
                    + "await new Promise(resolve=>setTimeout(resolve,0));"
                    + "const replaceProbe=document.createElement('p');replaceProbe.id='cssom-replace-probe';document.body.appendChild(replaceProbe);"
                    + "let replaceSyncImportOk=false;try{sheet.replaceSync('@import url(\\\"/replacement.css\\\");')}catch(error){replaceSyncImportOk=error.name==='NotSupportedError'}"
                    + "sheet.replaceSync('#cssom-replace-probe { color: rgb(12, 34, 56); }');"
                    + "const replaceSyncOk=getComputedStyle(replaceProbe).color==='rgb(12, 34, 56)';"
                    + "guestStage('GUEST_STAGE_CSSOM_REPLACE_SYNC_OK');"
                    + "await new Promise(resolve=>setTimeout(resolve,0));"
                    + "guestStage('GUEST_STAGE_CSSOM_REPLACE_AFTER_ZERO_TIMER');"
                    + "let replaceTimerBeforeResponse=false;const replaceStartedAt=performance.now();"
                    + "setTimeout(()=>{replaceTimerBeforeResponse=performance.now()-replaceStartedAt<500;guestStage('GUEST_STAGE_CSSOM_REPLACE_50MS_TIMER')},50);"
                    + "guestStage('GUEST_STAGE_CSSOM_REPLACE_ASYNC_START');"
                    + "sheet.replace('@import url(\\\"/replacement-delayed.css\\\");.cssom-replace-local{color:rgb(56,34,12)}').then(replacedSheet=>{"
                    + "guestStage('GUEST_STAGE_CSSOM_REPLACE_ASYNC_RESOLVED');"
                    + "const replaceRuleCount=sheet.cssRules.length;const replaceSelectors=Array.from(sheet.cssRules,rule=>rule.selectorText||rule.cssText);"
                    + "const replaceImportedBackground=getComputedStyle(replaceProbe).backgroundColor;"
                    + "const replaceAsyncOk=replacedSheet===sheet&&replaceRuleCount===2"
                    + "&&replaceSelectors[0]==='#cssom-replace-probe'&&replaceSelectors[1]==='.cssom-replace-local'"
                    + "&&replaceImportedBackground==='rgb(1, 2, 3)'&&replaceTimerBeforeResponse;replaceProbe.className='cssom-replace-local';"
                    + "guestStage('GUEST_STAGE_CSSOM_REPLACE_RULES_CHECKED');let replaceLocalColor=false;"
                    + "setTimeout(()=>{replaceLocalColor=getComputedStyle(replaceProbe).color==='rgb(56, 34, 12)';replaceProbe.remove();"
                    + "guestStage('GUEST_STAGE_CSSOM_REPLACE_LOCAL_CHECKED');setTimeout(()=>{"
                    + "document.getElementById('guest-font-status').textContent=loaded.status==='loaded'"
                    + "&&local.status==='loaded'&&document.fonts.has(loaded)&&document.fonts.has(local)"
                    + "&&document.fonts.check(\"20px 'Aurora Guest Font'\")"
                    + "&&document.fonts.status==='loaded'&&readySettled"
                    + "&&fontEvents.join('|')==='loading:true:0|loadingdone:true:2'"
                    + "&&cssomOk&&cssomTextOk&&cssSheetDisabledOk&&cssSelectorOk&&cssKeyframesOk&&cssKeyframesRemoved&&cssSheetMediaOk"
                    + "&&replaceSyncOk&&replaceSyncImportOk&&replaceAsyncOk&&replaceLocalColor&&cryptoOk&&cryptoDigestOk?"
                    + "'AURORA_GUEST_FONT_OK|AURORA_LOCAL_FONT_OK|AURORA_FONT_EVENTS_OK|AURORA_CSSOM_MUTATION_OK|AURORA_CSSOM_SHEET_DISABLED_OK|AURORA_CSSOM_RULE_SET_OK|AURORA_CSS_KEYFRAMES_OK|AURORA_CSSOM_SHEET_MEDIA_OK|AURORA_CSSOM_SHEET_REPLACE_OK|AURORA_CRYPTO_OK|AURORA_CRYPTO_DIGEST_OK'"
                    + "+(textEncodingOk?'|AURORA_TEXT_ENCODING_OK':'|AURORA_TEXT_ENCODING_FAIL:'+textEncodingError)"
                    + "+(fileApiOk?'|AURORA_FILE_API_OK':'|AURORA_FILE_API_FAIL:'+fileApiError)"
                    + ":'GUEST_FONT_API_FAIL:events='+fontEvents.join('|')+':ready='+readySettled+':status='+document.fonts.status"
                    + "+':cssom='+cssomOk+'/'+cssomTextOk+':disabled='+cssSheetDisabledOk+':selector='+cssSelectorOk"
                    + "+':keyframes='+cssKeyframesOk+'/'+cssKeyframesRemoved+':media='+cssSheetMediaOk"
                    + "+':replace='+replaceSyncOk+'/'+replaceSyncImportOk+'/'+replaceAsyncOk+'/'+replaceTimerBeforeResponse"
                    + "+':replaceDetail='+JSON.stringify({ruleCount:replaceRuleCount,selectors:replaceSelectors,importedBackground:replaceImportedBackground,localColor:replaceLocalColor})"
                    + "+':fontsDetail='+JSON.stringify({guestStatus:loaded.status,localStatus:local.status,hasGuest:document.fonts.has(loaded),hasLocal:document.fonts.has(local),checkGuest:document.fonts.check(\"20px 'Aurora Guest Font'\")})"
                    + "+':crypto='+cryptoOk+':digest='+cryptoDigestOk"
                    + "+':textEncoding='+textEncodingOk+':textError='+textEncodingError+':file='+fileApiOk+':fileError='+fileApiError"
                    + "},0)},0)}).catch(error=>{document.getElementById('guest-font-status').textContent='CSSOM_REPLACE_ERROR:'+error.name+':'+error.message})}).catch(error=>{"
                    + "const output=document.getElementById('guest-font-status');output.textContent='GUEST_FONT_ERROR:'+error.message+':stage='+output.textContent+':'+String(error.stack||'').slice(0,1024)})"
                    + "</script></body></html>";
            String fontPage = runtime.evaluateAwaitingPromise("AuroraAndroid.load(" + JSONObject.quote(fontHtml)
                            + ",320,600,'http://127.0.0.1:4174/font.html')",
                    "load-web-font-fixture.js", 20_000);
            boolean cssFontLoadedBeforeCssomMutation = NativeQuickJsRuntime.typefaceFor("Aurora CSS Font", 400, false) != null;
            boolean fontCallbacksCompleted = driveScheduledCallbacksUntilText(runtime, scheduledFrames,
                    scheduledTimers, "AURORA_GUEST_FONT_OK", fontPage);
            guestApiResultText = lastScheduledPageText;
            boolean cssFontPassed = fontPage.contains("AURORA_CSS_FONT_OK") && cssFontLoadedBeforeCssomMutation;
            boolean guestFontPassed = NativeQuickJsRuntime.typefaceFor("Aurora Guest Font", 400, false) != null
                    && NativeQuickJsRuntime.typefaceFor("Aurora Local Alias", 400, false) != null
                    && guestApiResultText.contains("AURORA_GUEST_FONT_OK")
                    && guestApiResultText.contains("AURORA_LOCAL_FONT_OK");
            boolean fontEventsPassed = guestApiResultText.contains("AURORA_FONT_EVENTS_OK");
            String engineFontWarnings = runtime.evaluate("JSON.stringify(AuroraAndroid.getEngineWarnings())",
                    "read-web-font-engine-warnings.js", 2_000);
            String engineFontState = runtime.evaluate("JSON.stringify(AuroraAndroid.getEngineFontDiagnostics())",
                    "read-web-font-engine-state.js", 2_000);
            boolean cssomPassed = guestApiResultText.contains("AURORA_CSSOM_MUTATION_OK")
                    && guestApiResultText.contains("AURORA_CSS_KEYFRAMES_OK")
                    && guestApiResultText.contains("AURORA_CSSOM_RULE_SET_OK")
                    && guestApiResultText.contains("AURORA_CSSOM_SHEET_DISABLED_OK")
                    && guestApiResultText.contains("AURORA_CSSOM_SHEET_REPLACE_OK")
                    && guestApiResultText.contains("AURORA_CSSOM_SHEET_MEDIA_OK");
            boolean cryptoPassed = guestApiResultText.contains("AURORA_CRYPTO_OK")
                    && guestApiResultText.contains("AURORA_CRYPTO_DIGEST_OK");
            result.putString("webFont", (cssFontPassed && guestFontPassed && fontEventsPassed)
                    ? "AURORA_WEB_FONT_OK CSS and guest/local FontFace, FontFaceSet events"
                    : "AURORA_WEB_FONT_FAIL CSS=" + cssFontPassed + " guest=" + guestFontPassed
                            + " events=" + fontEventsPassed);
            result.putString("cssom", cssomPassed ? "AURORA_CSSOM_OK sheet/rule mutation, media and replace"
                    : "AURORA_CSSOM_FAIL " + markerSummary(guestApiResultText,
                            "AURORA_CSSOM_MUTATION_OK", "AURORA_CSS_KEYFRAMES_OK",
                            "AURORA_CSSOM_RULE_SET_OK", "AURORA_CSSOM_SHEET_DISABLED_OK",
                            "AURORA_CSSOM_SHEET_REPLACE_OK", "AURORA_CSSOM_SHEET_MEDIA_OK"));
            result.putString("crypto", cryptoPassed
                    ? "AURORA_CRYPTO_OK SecureRandom, getRandomValues, randomUUID and subtle.digest"
                    : markerSummary(guestApiResultText, "AURORA_CRYPTO_OK", "AURORA_CRYPTO_DIGEST_OK"));
            if (!fontCallbacksCompleted || !cssFontPassed || !guestFontPassed || !fontEventsPassed
                    || !cssomPassed || !cryptoPassed || !textEncodingPassed || !fileApiPassed) {
                String fontErrors = runtime.evaluate("JSON.stringify(AuroraAndroid.getPageErrors())",
                        "read-web-font-errors.js", 2_000);
                String fontDiagnostics = runtime.evaluate("JSON.stringify(AuroraAndroid.getModuleDiagnostics())",
                        "read-web-font-diagnostics.js", 2_000);
                String stylesheetDiagnostics = runtime.evaluate("JSON.stringify(AuroraAndroid.getStylesheetDiagnostics())",
                        "read-web-font-stylesheet-diagnostics.js", 2_000);
                String failure = "Web Font/CSSOM/crypto fixture failed: callbacks=" + fontCallbacksCompleted
                        + "; page text=" + guestApiResultText + "; page errors=" + fontErrors
                        + "; engine warnings=" + engineFontWarnings + "; engine font state=" + engineFontState
                        + "; diagnostics=" + fontDiagnostics + "; stylesheet queue=" + stylesheetDiagnostics
                        + "; scheduled callbacks=" + scheduledCallbackDiagnostics(scheduledFrames, scheduledTimers)
                        + "; callback trace=" + scheduledCallbackTrace()
                        + "; native page resources=" + runtime.pageResourceDiagnostics();
                deferredFailures.add(failure);
                result.putString("webFontDiagnostics", failure);
                phase("web-font-failed");
            } else {
                phase("web-font-complete");
            }

            phase("page-fetch-start");
            String fetchHtml = "<!doctype html><html><body><p id=fetch-result>pending</p><script>"
                    + "Promise.all([fetch('/fetch.json').then(response=>response.text()),"
                    + "fetch('/echo',{method:'POST',headers:{'X-Aurora-Post':'guest'},body:'fetch-body'}).then(response=>response.text()),"
                    + "fetch('/redirect.json',{redirect:'manual'}).then(response=>response.status+':'+response.type+':'+response.url),"
                    + "fetch('/binary.bin').then(async response=>{const clone=response.clone();"
                    + "const textClone=response.clone();"
                    + "const bytes=[...new Uint8Array(await response.arrayBuffer())].join(',');"
                    + "const blob=await clone.blob();const blobBytes=[...new Uint8Array(await blob.arrayBuffer())].join(',');"
                    + "const text=[...await blob.text()].map(character=>character.codePointAt(0)).join(',');"
                    + "const responseText=[...await textClone.text()].map(character=>character.codePointAt(0)).join(',');"
                    + "return bytes==='0,255,65,195,169'&&blobBytes===bytes&&blob.size===5&&blob.type==='application/octet-stream'&&text==='0,65533,65,233'&&responseText===text?'AURORA_BINARY_FETCH_OK':'BINARY_FETCH_FAIL'})])"
                    + ".then(async values=>{const formData=new FormData();formData.append('aurora','multipart-ok');"
                    + "formData.append('file',new Blob([new Uint8Array([0,255,65])],{type:'application/octet-stream'}),'pixel.bin');"
                    + "const responses=await Promise.all([fetch('/binary-echo',{method:'POST',body:new Uint8Array([0,255,65,195,169]).buffer}),"
                    + "fetch('/binary-echo',{method:'POST',body:new Uint8Array([9,0,255,65,195,169,9]).subarray(1,6)}),"
                    + "fetch('/binary-echo',{method:'POST',body:new Blob([new Uint8Array([0,255,65,195,169])],{type:'application/octet-stream'})}),"
                    + "fetch('/echo',{method:'POST',body:formData})]);"
                    + "const buffers=await Promise.all(responses.slice(0,3).map(response=>response.arrayBuffer()));const formText=await responses[3].text();"
                    + "values.push(buffers.every(buffer=>[...new Uint8Array(buffer)].join(',')==='0,255,65,195,169')?'AURORA_BINARY_REQUEST_OK':'BINARY_REQUEST_FAIL');"
                    + "values.push(formText.includes('Content-Disposition: form-data; name=\"aurora\"')&&formText.includes('multipart-ok')"
                    + "&&formText.includes('filename=\"pixel.bin\"')&&formText.includes('Content-Type: application/octet-stream')?'AURORA_FORMDATA_OK':'FORMDATA_FAIL');"
                    + "document.getElementById('fetch-result').textContent=values.join('|')+(values[2]==='0:opaqueredirect:'?'|AURORA_MANUAL_REDIRECT_OK':'|MANUAL_REDIRECT_FAIL')})"
                    + ".catch(error=>{document.getElementById('fetch-result').textContent='FETCH_ERROR:'+error.message})"
                    + "</script></body></html>";
            String fetchPage = runtime.evaluateAwaitingPromise("AuroraAndroid.load(" + JSONObject.quote(fetchHtml)
                            + ",320,600,'http://127.0.0.1:4174/network.html')",
                    "load-page-fetch.js", 20_000);
            boolean pageFetchPassed = driveScheduledCallbacksUntilText(runtime, scheduledFrames, scheduledTimers,
                    "AURORA_FORMDATA_OK", fetchPage);
            if (!pageFetchPassed) {
                String failure = guestPageFailureDetails(runtime,
                        "Page Fetch, multipart FormData, same-origin POST, manual redirect or binary request/response failed",
                        "read-page-fetch", lastScheduledPageText);
                deferredFailures.add(failure);
                result.putString("pageFetch", "AURORA_PAGE_FETCH_FAIL " + failure);
                phase("page-fetch-failed");
            } else {
                result.putString("pageFetch", "AURORA_PAGE_FETCH_OK, POST_OK:fetch-body, AURORA_BINARY_FETCH_OK, AURORA_BINARY_REQUEST_OK, AURORA_FORMDATA_OK, and AURORA_MANUAL_REDIRECT_OK");
            }

            phase("page-xhr-start");
            String xhrHtml = "<!doctype html><html><body><p id=xhr-result>pending</p><script>"
                    + "const request=new XMLHttpRequest();request.open('POST','/echo');request.setRequestHeader('X-Aurora-Xhr','guest');"
                    + "request.onload=()=>{document.getElementById('xhr-result').textContent=request.responseText.trim()};"
                    + "request.onerror=()=>{document.getElementById('xhr-result').textContent='XHR_ERROR'};request.send('xhr-body')"
                    + "</script></body></html>";
            String xhrPage = runtime.evaluateAwaitingPromise("AuroraAndroid.load(" + JSONObject.quote(xhrHtml)
                            + ",320,600,'http://127.0.0.1:4174/network.html')",
                    "load-page-xhr.js", 20_000);
            boolean xhrPassed = driveScheduledCallbacksUntilText(runtime, scheduledFrames, scheduledTimers,
                    "POST_OK:xhr-body", xhrPage);
            if (!xhrPassed) {
                String failure = guestPageFailureDetails(runtime, "XMLHttpRequest POST failed",
                        "read-page-xhr", lastScheduledPageText);
                deferredFailures.add(failure);
                result.putString("pageXhr", "AURORA_XHR_FAIL " + failure);
                phase("page-xhr-failed");
            } else {
                result.putString("pageXhr", "AURORA_XHR_OK");
            }

            phase("page-xhr-arraybuffer-start");
            String xhrBinaryHtml = "<!doctype html><html><body><p id=xhr-result>pending</p><script>"
                    + "const request=new XMLHttpRequest();request.responseType='arraybuffer';request.open('POST','/binary-echo');"
                    + "request.onload=()=>{document.getElementById('xhr-result').textContent=[...new Uint8Array(request.response)].join(',')==='0,255,65,195,169'?'AURORA_XHR_ARRAYBUFFER_OK':'XHR_BINARY_FAIL'};"
                    + "request.onerror=()=>{document.getElementById('xhr-result').textContent='XHR_BINARY_ERROR'};"
                    + "request.send(new Uint8Array([9,0,255,65,195,169,9]).subarray(1,6))"
                    + "</script></body></html>";
            String xhrBinaryPage = runtime.evaluateAwaitingPromise("AuroraAndroid.load(" + JSONObject.quote(xhrBinaryHtml)
                            + ",320,600,'http://127.0.0.1:4174/network.html')",
                    "load-page-xhr-arraybuffer.js", 20_000);
            boolean xhrArrayBufferPassed = driveScheduledCallbacksUntilText(runtime, scheduledFrames,
                    scheduledTimers, "AURORA_XHR_ARRAYBUFFER_OK", xhrBinaryPage);
            if (!xhrArrayBufferPassed) {
                String failure = guestPageFailureDetails(runtime,
                        "XMLHttpRequest arraybuffer responseType failed", "read-page-xhr-arraybuffer",
                        lastScheduledPageText);
                deferredFailures.add(failure);
                result.putString("pageXhrArrayBuffer", "AURORA_XHR_ARRAYBUFFER_FAIL " + failure);
                phase("page-xhr-arraybuffer-failed");
            } else {
                result.putString("pageXhrArrayBuffer", "AURORA_XHR_ARRAYBUFFER_OK");
            }

            phase("page-xhr-blob-start");
            String xhrBlobHtml = "<!doctype html><html><body><p id=xhr-result>pending</p><script>"
                    + "const request=new XMLHttpRequest();request.responseType='blob';request.open('POST','/binary-echo');"
                    + "request.onload=()=>{const blob=request.response;let textThrows=false;try{request.responseText}catch(error){textThrows=error.name==='InvalidStateError'};"
                    + "blob.arrayBuffer().then(buffer=>{document.getElementById('xhr-result').textContent=[...new Uint8Array(buffer)].join(',')==='0,255,65,195,169'"
                    + "&&blob.size===5&&blob.type==='application/octet-stream'&&textThrows?'AURORA_XHR_BLOB_OK':'XHR_BLOB_FAIL'})};"
                    + "request.onerror=()=>{document.getElementById('xhr-result').textContent='XHR_BLOB_ERROR'};"
                    + "request.send(new Uint8Array([9,0,255,65,195,169,9]).subarray(1,6))"
                    + "</script></body></html>";
            String xhrBlobPage = runtime.evaluateAwaitingPromise("AuroraAndroid.load(" + JSONObject.quote(xhrBlobHtml)
                            + ",320,600,'http://127.0.0.1:4174/network.html')",
                    "load-page-xhr-blob.js", 20_000);
            boolean xhrBlobPassed = driveScheduledCallbacksUntilText(runtime, scheduledFrames, scheduledTimers,
                    "AURORA_XHR_BLOB_OK", xhrBlobPage);
            if (!xhrBlobPassed) {
                String failure = guestPageFailureDetails(runtime,
                        "XMLHttpRequest blob responseType failed", "read-page-xhr-blob", lastScheduledPageText);
                deferredFailures.add(failure);
                result.putString("pageXhrBlob", "AURORA_XHR_BLOB_FAIL " + failure);
                phase("page-xhr-blob-failed");
            } else {
                result.putString("pageXhrBlob", "AURORA_XHR_BLOB_OK");
            }

            phase("page-xhr-formdata-start");
            String xhrFormDataHtml = "<!doctype html><html><body><p id=xhr-result>pending</p><script>"
                    + "const fields=new FormData();fields.append('aurora','xhr-multipart');"
                    + "fields.append('file',new Blob([new Uint8Array([0,255,65])],{type:'application/octet-stream'}),'pixel.bin');"
                    + "const request=new XMLHttpRequest();request.open('POST','/echo');"
                    + "request.onload=()=>{const body=request.responseText;document.getElementById('xhr-result').textContent=body.includes('name=\\\"aurora\\\"')"
                    + "&&body.includes('xhr-multipart')&&body.includes('filename=\\\"pixel.bin\\\"')?'AURORA_XHR_FORMDATA_OK':'XHR_FORMDATA_FAIL'};"
                    + "request.onerror=()=>{document.getElementById('xhr-result').textContent='XHR_FORMDATA_ERROR'};request.send(fields)"
                    + "</script></body></html>";
            String xhrFormDataPage = runtime.evaluateAwaitingPromise("AuroraAndroid.load(" + JSONObject.quote(xhrFormDataHtml)
                            + ",320,600,'http://127.0.0.1:4174/network.html')",
                    "load-page-xhr-formdata.js", 20_000);
            boolean xhrFormDataPassed = driveScheduledCallbacksUntilText(runtime, scheduledFrames,
                    scheduledTimers, "AURORA_XHR_FORMDATA_OK", xhrFormDataPage);
            if (!xhrFormDataPassed) {
                String failure = guestPageFailureDetails(runtime,
                        "XMLHttpRequest FormData failed", "read-page-xhr-formdata", lastScheduledPageText);
                deferredFailures.add(failure);
                result.putString("pageXhrFormData", "AURORA_XHR_FORMDATA_FAIL " + failure);
                phase("page-xhr-formdata-failed");
            } else {
                result.putString("pageXhrFormData", "AURORA_XHR_FORMDATA_OK");
            }

            phase("page-cors-start");
            String corsHtml = "<!doctype html><html><body><p id=cors-result>pending</p><script>"
                    + "fetch('http://127.0.0.1:4174/cors.json').then(response=>response.json())"
                    + ".then(value=>fetch('http://127.0.0.1:4174/cors-echo',{method:'POST',headers:{'X-Aurora-Cors':'guest'},body:'cors-body'})"
                    + ".then(response=>Promise.all([response.text(),response.headers.get('x-aurora-server'),response.headers.get('server')]))"
                    + ".then(post=>fetch('http://127.0.0.1:4174/fetch.json').then(()=>false,()=>true)"
                    + ".then(denied=>{document.getElementById('cors-result').textContent=value.cors==='allowed'&&post[0]==='POST_OK:cors-body'&&post[1]==='fixture'&&post[2]===null&&denied?'AURORA_CORS_OK':'CORS_FAIL'})))"
                    + ".catch(error=>{document.getElementById('cors-result').textContent='CORS_ERROR:'+error.message})"
                    + "</script></body></html>";
            String corsPage = runtime.evaluateAwaitingPromise("AuroraAndroid.load(" + JSONObject.quote(corsHtml)
                            + ",320,600,'http://127.0.0.1:4175/network.html')",
                    "load-page-cors.js", 20_000);
            boolean corsPassed = driveScheduledCallbacksUntilText(runtime, scheduledFrames, scheduledTimers,
                    "AURORA_CORS_OK", corsPage);
            if (!corsPassed) {
                String failure = guestPageFailureDetails(runtime, "Cross-origin CORS allow/deny checks failed",
                        "read-page-cors", lastScheduledPageText);
                deferredFailures.add(failure);
                result.putString("pageCors", "AURORA_CORS_FAIL " + failure);
                phase("page-cors-failed");
            } else {
                result.putString("pageCors", "AURORA_CORS_OK");
            }
            phase("page-network-complete");
            runtime.evaluate("AuroraAndroid.close()", "close-network-page.js", 2_000);

            // Run the module probe on the standalone host runtime before measuring the
            // browser Activity. Keeping two Aurora runtimes alive would inflate the
            // browser process PSS with test-harness memory.
            phase("module-graph-start");
            runtime.evaluateAwaitingPromise(
                    "AuroraAndroid.load(null,320,600,'http://127.0.0.1:4174/modules.html')",
                    "load-static-module-fixture.js", 20_000);
            String modulePage = runtime.evaluate("AuroraAndroid.setViewport(320,600)",
                    "paint-static-module-fixture.js", 20_000);
            String moduleText = displayListText(modulePage);
            String moduleErrors = runtime.evaluate("JSON.stringify(AuroraAndroid.getPageErrors())",
                    "read-module-errors.js", 2_000);
            String moduleDiagnostics = runtime.evaluate("JSON.stringify(AuroraAndroid.getModuleDiagnostics())",
                    "read-module-diagnostics.js", 2_000);
            boolean modulesPassed = moduleText.contains("dependency>entry") &&
                    moduleText.contains("AURORA_MODULE_GRAPH_OK") && moduleText.contains("Aurora") &&
                    moduleText.contains("42") &&
                    moduleText.contains("http://127.0.0.1:4174/module-helper.js|http://127.0.0.1:4174/module-api.js|http://127.0.0.1:4174/module-entry.js") &&
                    moduleText.contains("AURORA_DYNAMIC_IMPORT_OK") && moduleText.contains("84") &&
                    moduleText.contains("http://127.0.0.1:4174/module-lazy.js") &&
                    moduleText.contains("AURORA_MODULE_TLA_OK") &&
                    moduleText.contains("AURORA_MODULE_SIMPLE_OK") &&
                    moduleText.contains("AURORA_MODULE_INLINE_OK");
            if (!modulesPassed) {
                String failure = "Module fixture failed: " + moduleText + "; page errors=" + moduleErrors
                        + "; diagnostics=" + moduleDiagnostics;
                deferredFailures.add(failure);
                result.putString("modules", "AURORA_MODULE_GRAPH_FAIL " + failure);
                phase("module-graph-failed");
            } else {
                result.putString("modules", "AURORA_MODULE_GRAPH_OK static imports, re-exports, dynamic import namespace, top-level await, standalone and inline modules");
                phase("module-graph-complete");
            }
            runtime.evaluate("AuroraAndroid.close()", "close-module-page.js", 2_000);
            runtime.close();
            result.putString("platformMemoryAfterStandalone", NativeQuickJsRuntime.platformCacheDiagnostics()
                    + "; dalvik=" + dalvikHeapDiagnostics());
            phase("standalone-runtime-closed-before-memory-profile");

            phase("activity-launch-start");
            Intent launch = new Intent().setClassName(
                    "dev.aurora.browser", "dev.aurora.browser.MainActivity")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            android.app.Activity browserActivity = startActivitySync(launch);
            phase("activity-launch-complete");
            if (browserActivity == null) throw new AssertionError("Aurora Activity did not start");
            EditText address = findView(browserActivity.getWindow().getDecorView(), "Web address", EditText.class);
            Button load = findView(browserActivity.getWindow().getDecorView(),
                    "Load the HTTP or HTTPS address with Aurora", Button.class);
            TextView status = findView(browserActivity.getWindow().getDecorView(), "Aurora status", TextView.class);
            if (address == null || load == null || status == null) {
                throw new AssertionError("Aurora address field, Load button, or status view is missing");
            }
            final String activityUrl = "http://127.0.0.1:4174/network.html";
            phase("activity-navigation-start");
            runOnMainSync(() -> {
                address.setText(activityUrl);
                load.performClick();
            });
            phase("activity-navigation-clicked");
            String activityStatus = "";
            for (int attempt = 0; attempt < 120; attempt++) {
                final String[] currentStatus = new String[1];
                runOnMainSync(() -> currentStatus[0] = status.getText().toString());
                activityStatus = currentStatus[0];
                if (activityStatus.equals("Aurora rendered " + activityUrl)
                        || activityStatus.startsWith("Navigation failed:")) break;
                try {
                    Thread.sleep(250);
                } catch (InterruptedException sleepInterrupted) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError("Interrupted while waiting for Aurora navigation", sleepInterrupted);
                }
            }
            assertEquals("Aurora rendered " + activityUrl, activityStatus);
            phase("activity-navigation-complete");
            result.putString("activity", "AURORA_ACTIVITY_HTTP_NAVIGATION_OK " + activityUrl);
            result.putString("memoryBoundaryAfterNetworkNavigation",
                    memoryBoundary("network-navigation", browserActivity));

            View surface = findView(browserActivity.getWindow().getDecorView(),
                    "Native Android Canvas surface", View.class);
            if (surface == null) throw new AssertionError("Aurora Canvas surface is missing");
            String domTokenListUrl = "http://127.0.0.1:4174/js1d-dom-token-list.html";
            runOnMainSync(() -> { address.setText(domTokenListUrl); load.performClick(); });
            activityStatus = waitForStatus(status, "Aurora rendered " + domTokenListUrl, 120);
            assertEquals("Aurora rendered " + domTokenListUrl, activityStatus);
            if (!waitForSurfaceText(surface, "CLASSLIST_READY", 20)) {
                throw new AssertionError("JS-1D DOMTokenList native input fixture did not become ready: " + surfaceTextSummary(surface));
            }
            if (!surfaceTextSummary(surface).contains("CLASSLIST_READY | JS1D_CLASSLIST_IDENTITY_OK")) {
                throw new AssertionError("JS-1D negative input control fired before MotionEvent: " + surfaceTextSummary(surface));
            }
            float domTokenDensity = surface.getResources().getDisplayMetrics().density;
            long domTokenInputTime = android.os.SystemClock.uptimeMillis();
            runOnMainSync(() -> {
                dispatchTouch(surface, domTokenInputTime, domTokenInputTime,
                        MotionEvent.ACTION_DOWN, 40 * domTokenDensity, 25 * domTokenDensity);
                dispatchTouch(surface, domTokenInputTime, domTokenInputTime + 1,
                        MotionEvent.ACTION_UP, 40 * domTokenDensity, 25 * domTokenDensity);
            });
            if (!waitForSurfaceText(surface, "JS1D_UNINSTRUMENTED_CLASSLIST:", 20)) {
                throw new AssertionError("JS-1D uninstrumented trusted-input control did not complete: progress="
                        + surfaceTextSummary(surface) + " | runtime=" + js1dRuntimeDiagnostics(browserActivity));
            }
            String uninstrumentedClassList = surfaceTextSummary(surface);
            if (!uninstrumentedClassList.contains(":WARMUP=3:GEOMETRY_OK=true:FINAL_STATE=")
                    || !uninstrumentedClassList.contains("js1d-bench")) {
                throw new AssertionError("JS-1D uninstrumented workload state, warm-up or geometry assertion failed: " + uninstrumentedClassList);
            }
            long measuredInputTime = android.os.SystemClock.uptimeMillis();
            runOnMainSync(() -> {
                dispatchTouch(surface, measuredInputTime, measuredInputTime,
                        MotionEvent.ACTION_DOWN, 40 * domTokenDensity, 25 * domTokenDensity);
                dispatchTouch(surface, measuredInputTime, measuredInputTime + 1,
                        MotionEvent.ACTION_UP, 40 * domTokenDensity, 25 * domTokenDensity);
            });
            String domTokenResult = "JS1D_NATIVE_CLASSLIST:";
            if (!waitForSurfaceText(surface, domTokenResult, 20)) {
                String scheduler = js1dSchedulerDiagnostics(browserActivity);
                throw new AssertionError("JS-1D native trusted input, shared DOMTokenList, callback exception and job/timer delivery failed: "
                        + surfaceTextSummary(surface) + " | status=" + status.getText() + " | scheduler=" + scheduler);
            }
            String domTokenSummary = surfaceTextSummary(surface);
            if (!domTokenSummary.contains("JS1D_NATIVE_CLASSLIST:hit")
                    || !domTokenSummary.contains("promise,microtask:")
                    || !domTokenSummary.contains("js1d-bench")
                    || !domTokenSummary.contains("REACQUIRED_CLASSLIST_OK=true")
                    || !domTokenSummary.contains("CANCELLED_TIMER_RAN=false")) {
                throw new AssertionError("JS-1D native classList mutation, Promise/queueMicrotask order or benchmark evidence was missing: " + domTokenSummary);
            }
            java.util.regex.Matcher uninstrumentedFinal = java.util.regex.Pattern
                    .compile("FINAL_STATE=([^:|]+)").matcher(uninstrumentedClassList);
            java.util.regex.Matcher instrumentedFinal = java.util.regex.Pattern
                    .compile("JS1D_NATIVE_CLASSLIST:[^:]+:[^:]*:\\[[^\\]]*\\]:COLD_MS=[^:]+:REACQUIRED_CLASSLIST_OK=[^:]+:CANCELLED_TIMER_RAN=[^:]+:WARMUP=[^:]+:GEOMETRY_OK=[^:]+:FINAL_STATE=([^:|]+)")
                    .matcher(domTokenSummary);
            if (!uninstrumentedFinal.find() || !instrumentedFinal.find()
                    || !uninstrumentedFinal.group(1).equals(instrumentedFinal.group(1))) {
                throw new AssertionError("JS-1D measurement modes ended in different classList state: uninstrumented="
                        + uninstrumentedClassList + " instrumented=" + domTokenSummary);
            }
            if (!waitForSurfaceText(surface, "POST_DUE_CANCELLED_TIMER_RAN=false", 5)) {
                throw new AssertionError("Cancelled timer was not observed beyond its due time: " + surfaceTextSummary(surface));
            }
            result.putString("js1dDomTokenList", "JS1D_NATIVE_DOM_TOKEN_LIST_OK trusted-input class-mutation callback-exception promise-microtask timer");
            result.putString("js1dClassListIdentity", "JS1D_CLASSLIST_IDENTITY_OK");
            result.putString("js1dAndroidBenchmark", domTokenSummary);
            result.putString("js1dAndroidUninstrumentedBenchmark", uninstrumentedClassList);
            result.putString("js1dSchedulerDiagnostics", js1dSchedulerDiagnostics(browserActivity));
            phase("js1d-dom-token-list-complete");
            String staleSourceUrl = "http://127.0.0.1:4174/js1d-stale-source.html";
            String replacementUrl = "http://127.0.0.1:4174/js1d-replacement.html";
            runOnMainSync(() -> { address.setText(staleSourceUrl); load.performClick(); });
            activityStatus = waitForStatus(status, "Aurora rendered " + staleSourceUrl, 120);
            assertEquals("Aurora rendered " + staleSourceUrl, activityStatus);
            if (!waitForSurfaceText(surface, "JS1D_STALE_SOURCE_READY", 20)) {
                throw new AssertionError("JS-1D stale-source lifecycle fixture did not become ready: " + surfaceTextSummary(surface));
            }
            runOnMainSync(() -> { address.setText(replacementUrl); load.performClick(); });
            activityStatus = waitForStatus(status, "Aurora rendered " + replacementUrl, 120);
            assertEquals("Aurora rendered " + replacementUrl, activityStatus);
            if (!waitForSurfaceText(surface, "JS1D_NEW_CALLBACK_OK", 20)) {
                throw new AssertionError("JS-1D replacement guest callback did not run: " + surfaceTextSummary(surface));
            }
            SystemClock.sleep(1_650);
            String replacementSummary = surfaceTextSummary(surface);
            if (!replacementSummary.contains("JS1D_NEW_CALLBACK_OK") || replacementSummary.contains("JS1D_STALE_CALLBACK_RAN")) {
                throw new AssertionError("A stale document callback crossed into the replacement page: " + replacementSummary);
            }
            result.putString("js1dAndroidLifecycle", "JS1D_DOCUMENT_REPLACEMENT_OK new-guest-callback-ran stale-timeout-suppressed");
            result.putString("js1dAndroidReplacementEvidence", replacementSummary);
            phase("js1d-document-replacement-complete");
            // The replacement fixture owns the active guest at this point. Activity
            // visibility assertions intentionally exercise the original network page,
            // so navigate back before delivering pause/resume to its document.
            runOnMainSync(() -> { address.setText(activityUrl); load.performClick(); });
            activityStatus = waitForStatus(status, "Aurora rendered " + activityUrl, 120);
            assertEquals("Aurora rendered " + activityUrl, activityStatus);
            if (!waitForSurfaceText(surface, "VISIBILITY_START:visible:false", 20)) {
                throw new AssertionError("Activity visibility fixture did not become ready after restoring network page: "
                        + surfaceTextSummary(surface));
            }
            phase("activity-visibility-start");
            runOnMainSync(() -> callActivityOnPause(browserActivity));
            boolean activityHidden = waitForSurfaceText(surface,
                    "AURORA_ACTIVITY_VISIBILITY_OK:hidden:true:true", 20);
            runOnMainSync(() -> callActivityOnResume(browserActivity));
            boolean activityVisible = waitForSurfaceText(surface,
                    "AURORA_ACTIVITY_VISIBILITY_OK:visible:false:true", 20);
            if (!activityHidden || !activityVisible) {
                String failure = "Activity lifecycle visibility did not reach the page; hidden=" + activityHidden
                        + "; visible=" + activityVisible + "; surface=" + surfaceTextSummary(surface);
                deferredFailures.add(failure);
                result.putString("visibilityLifecycle", "AURORA_ACTIVITY_VISIBILITY_FAIL " + failure);
                phase("activity-visibility-failed");
            } else {
                result.putString("visibilityLifecycle",
                        "AURORA_ACTIVITY_VISIBILITY_OK pause/resume state, event and repaint");
                phase("activity-visibility-complete");
            }

            String scriptedTarget = "http://127.0.0.1:4174/script-navigation-destination.html";
            phase("script-navigation-start");
            runOnMainSync(() -> {
                address.setText("http://127.0.0.1:4174/script-navigation.html");
                load.performClick();
            });
            activityStatus = waitForStatus(status, "Aurora rendered " + scriptedTarget, 120);
            if (!activityStatus.equals("Aurora rendered " + scriptedTarget)) {
                String failure = "expected Aurora rendered " + scriptedTarget + " but was " + activityStatus;
                deferredFailures.add(failure);
                result.putString("scriptNavigation", "AURORA_SCRIPT_NAVIGATION_FAIL " + failure);
                phase("script-navigation-failed");
            } else {
                phase("script-navigation-complete");
                result.putString("scriptNavigation", "AURORA_SCRIPT_NAVIGATION_OK");
            }
            result.putString("memoryBoundaryAfterScriptNavigation",
                    memoryBoundary("script-navigation", browserActivity));

            String animationUrl = "http://127.0.0.1:4174/animation.html";
            runOnMainSync(() -> {
                address.setText(animationUrl);
                load.performClick();
            });
            activityStatus = waitForStatus(status, "Aurora rendered " + animationUrl, 120);
            assertEquals("Aurora rendered " + animationUrl, activityStatus);
            float intermediateOpacity = -1f;
            float previousOpacity = -1f;
            float finalOpacity = -1f;
            boolean advancedAcrossFrames = false;
            for (int attempt = 0; attempt < 60; attempt++) {
                float opacity = animatedRedOpacity(surface);
                if (opacity > 0.05f && opacity < 0.95f) {
                    if (intermediateOpacity < 0) intermediateOpacity = opacity;
                    else if (opacity > intermediateOpacity + 0.05f) advancedAcrossFrames = true;
                    previousOpacity = opacity;
                }
                if (opacity >= 0.95f) {
                    finalOpacity = opacity;
                    break;
                }
                SystemClock.sleep(35);
            }
            if (intermediateOpacity < 0.05f || !advancedAcrossFrames || finalOpacity < 0.95f) {
                String failure = "Android Choreographer did not advance Aurora CSS animation: start-to-end="
                        + intermediateOpacity + " -> " + previousOpacity + " -> " + finalOpacity;
                deferredFailures.add(failure);
                result.putString("animation", "AURORA_CSS_ANIMATION_FAIL " + failure);
                phase("animation-failed");
            } else {
                result.putString("animation", "AURORA_CSS_ANIMATION_OK intermediate=" + intermediateOpacity
                        + " later=" + previousOpacity + " final=" + finalOpacity);
            }
            result.putString("memoryBoundaryAfterAnimation",
                    memoryBoundary("animation", browserActivity));

            phase("multi-touch-navigation-start");
            String multiTouchUrl = "http://127.0.0.1:4174/multi-touch.html";
            runOnMainSync(() -> {
                address.setText(multiTouchUrl);
                load.performClick();
            });
            activityStatus = waitForStatus(status, "Aurora rendered " + multiTouchUrl, 120);
            assertEquals("Aurora rendered " + multiTouchUrl, activityStatus);
            phase("multi-touch-page-loaded");
            result.putString("memoryBoundaryAfterMultiTouchNavigation",
                    memoryBoundary("multi-touch-navigation", browserActivity));
            result.putString("multiTouchSurfaceBefore",
                    "width=" + surface.getWidth() + ",height=" + surface.getHeight()
                            + ",density=" + surface.getResources().getDisplayMetrics().density);
            result.putString("multiTouchGenerationBefore", js1dSchedulerDiagnostics(browserActivity));
            List<String> multiTouchAttempts = new ArrayList<>();
            boolean multiTouchPassed = true;
            final int multiTouchTrialCount = 5;
            for (int trial = 1; trial <= multiTouchTrialCount; trial++) {
                if (trial > 1) {
                    String trialUrl = multiTouchUrl + "?js1dTrial=" + trial;
                    phase("multi-touch-trial-" + trial + "-navigation-start");
                    runOnMainSync(() -> {
                        address.setText(trialUrl);
                        load.performClick();
                    });
                    activityStatus = waitForStatus(status, "Aurora rendered " + trialUrl, 120);
                    if (!("Aurora rendered " + trialUrl).equals(activityStatus)) {
                        String failure = "trial=" + trial + " navigationStatus=" + activityStatus;
                        multiTouchAttempts.add(failure);
                        multiTouchPassed = false;
                        continue;
                    }
                }
                String generationBefore = compactSchedulerDiagnostics(browserActivity);
                boolean listenerReady = waitForSurfaceText(surface, "AURORA_MULTI_TOUCH_READY", 20);
                if (!listenerReady) {
                    String failedTrial = "trial=" + trial + " listenerReady=false generation="
                            + generationBefore + " surface=" + surfaceTextSummary(surface);
                    multiTouchAttempts.add(failedTrial);
                    result.putString("multiTouchTrial" + trial, failedTrial);
                    Log.i(TAG, "MULTITOUCH_TRIAL " + failedTrial);
                    multiTouchPassed = false;
                    phase("multi-touch-trial-" + trial + "-not-ready");
                    continue;
                }
                phase("multi-touch-trial-" + trial + "-listeners-ready generation=" + generationBefore);
                List<String> hostTrace = dispatchMultiTouchSequence(surface);
                String outcome = waitForSurfaceTextAny(surface,
                        new String[] { "AURORA_MULTI_TOUCH_OK", "AURORA_MULTI_TOUCH_FAIL|" }, 5);
                String guestTrace = surfaceTextSummary(surface);
                boolean trialPassed = outcome.contains("AURORA_MULTI_TOUCH_OK");
                String trialRecord = "trial=" + trial + " generationBefore=" + generationBefore
                        + " generationAfter=" + compactSchedulerDiagnostics(browserActivity)
                        + " host=" + String.join(";", hostTrace)
                        + " guest=" + guestTrace;
                String boundedTrialRecord = trialRecord.length() > 3500
                        ? trialRecord.substring(0, 3500) : trialRecord;
                multiTouchAttempts.add(boundedTrialRecord);
                result.putString("multiTouchTrial" + trial, boundedTrialRecord);
                Log.i(TAG, "MULTITOUCH_TRIAL " + boundedTrialRecord);
                if (!trialPassed) multiTouchPassed = false;
                phase("multi-touch-trial-" + trial + (trialPassed ? "-complete" : "-failed"));
            }
            String multiTouchTrace = String.join("\n", multiTouchAttempts);
            result.putString("multiTouchAttempts", multiTouchTrace.length() > 24_000
                    ? multiTouchTrace.substring(0, 24_000) : multiTouchTrace);
            result.putString("multiTouchGenerationAfter", js1dSchedulerDiagnostics(browserActivity));
            if (!multiTouchPassed) {
                String failure = "one or more of " + multiTouchTrialCount
                        + " controlled Android MotionEvent trials failed; see bounded multiTouchAttempts records";
                deferredFailures.add(failure);
                result.putString("multiTouch", "AURORA_MULTI_TOUCH_FAIL " + failure);
                phase("multi-touch-failed");
            } else {
                result.putString("multiTouch", "AURORA_MULTI_TOUCH_OK " + multiTouchTrialCount
                        + " controlled trials; two contacts, pointer identifiers and TouchLists");
                phase("multi-touch-complete");
            }

            phase("touch-stress-navigation-start");
            String stressUrl = "http://127.0.0.1:4174/touch-stress.html";
            runOnMainSync(() -> {
                address.setText(stressUrl);
                load.performClick();
            });
            activityStatus = waitForStatus(status, "Aurora rendered " + stressUrl, 120);
            assertEquals("Aurora rendered " + stressUrl, activityStatus);
            phase("touch-stress-page-loaded");
            result.putString("memoryBoundaryBeforeTouchInput",
                    memoryBoundary("touch-stress-loaded-before-input", browserActivity));
            boolean pointerScriptReady = waitForSurfaceText(surface, "POINTER_SCRIPT_READY", 20);
            boolean touchScriptReady = waitForSurfaceText(surface, "TOUCH_SCRIPT_READY", 20);
            if (!pointerScriptReady || !touchScriptReady) {
                String failure = "Android touch fixture page scripts did not register listeners: "
                        + surfaceTextSummary(surface);
                deferredFailures.add(failure);
                result.putString("touchScript", "AURORA_TOUCH_SCRIPT_FAIL pointer=" + pointerScriptReady
                        + " touch=" + touchScriptReady + "; " + failure);
                phase("touch-script-failed");
            } else {
                result.putString("touchScript", "AURORA_TOUCH_SCRIPT_OK PointerEvent and TouchEvent listeners");
            }
            phase("pointer-capture-input-start");
            dispatchPointerCaptureSequence(surface);
            boolean pointerCapturePassed = waitForSurfaceText(surface, "AURORA_POINTER_CAPTURE_OK", 20);
            if (!pointerCapturePassed) {
                String failure = "Android touch did not retain capture targeting through move/up and release: "
                        + surfaceTextSummary(surface);
                deferredFailures.add(failure);
                result.putString("pointerCapture", "AURORA_POINTER_CAPTURE_FAIL " + failure);
                phase("pointer-capture-failed");
            } else {
                result.putString("pointerCapture", "AURORA_POINTER_CAPTURE_OK set/has/got/lost and move/up retargeting");
            }
            java.lang.reflect.Field lastInputNavigation = browserActivity.getClass()
                    .getDeclaredField("lastInputNavigationRequest");
            lastInputNavigation.setAccessible(true);
            java.lang.reflect.Field inputTapCount = browserActivity.getClass().getDeclaredField("inputTapCount");
            inputTapCount.setAccessible(true);
            runOnMainSync(() -> {
                try {
                    lastInputNavigation.set(browserActivity, "");
                    inputTapCount.setInt(browserActivity, 0);
                } catch (IllegalAccessException reflectionFailure) {
                    throw new AssertionError("Could not reset touch diagnostics", reflectionFailure);
                }
            });
            long scrollFramesBefore = scrollFrameCount(browserActivity);
            phase("touch-stress-input-start");
            dispatchScrollBurst(surface, 400);
            activityStatus = waitForStatus(status, "Aurora page updated from touch input", 120);
            if (!"Aurora page updated from touch input".equals(activityStatus)) {
                final String[] currentAddress = new String[1];
                runOnMainSync(() -> currentAddress[0] = address.getText().toString());
                String requestedAddress = (String) lastInputNavigation.get(browserActivity);
                int taps = inputTapCount.getInt(browserActivity);
                String failure = "Touch stress did not finish updating the page; status="
                        + activityStatus + "; address=" + currentAddress[0]
                        + "; inputNavigation=" + requestedAddress + "; tapCallbacks=" + taps;
                deferredFailures.add(failure);
                result.putString("touchStressInput", "AURORA_TOUCH_STRESS_INPUT_FAIL " + failure);
                phase("touch-stress-input-failed");
            } else {
                result.putString("touchStressInput", "AURORA_TOUCH_STRESS_INPUT_OK");
                phase("touch-stress-input-complete");
            }
            boolean pointerEventsPassed = waitForSurfaceText(surface, "AURORA_POINTER_EVENTS_OK", 20);
            if (!pointerEventsPassed) {
                String failure = "Android touch did not deliver validated PointerEvent down/move/up fields; page text: "
                        + surfaceTextSummary(surface);
                deferredFailures.add(failure);
                result.putString("pointerEvents", "AURORA_POINTER_EVENTS_FAIL " + failure);
            } else {
                result.putString("pointerEvents", "AURORA_POINTER_EVENTS_OK touch PointerEvent fields reached page script");
            }
            boolean touchEventsPassed = waitForSurfaceText(surface, "AURORA_TOUCH_EVENTS_OK", 20);
            if (!touchEventsPassed) {
                String failure = "Android touch did not deliver validated single-contact TouchEvents and TouchLists: "
                        + surfaceTextSummary(surface);
                deferredFailures.add(failure);
                result.putString("touchEvents", "AURORA_TOUCH_EVENTS_FAIL " + failure);
            } else {
                result.putString("touchEvents", "AURORA_TOUCH_EVENTS_OK single-contact TouchEvent fields reached page script");
            }
            long scrollFrames = scrollFrameCount(browserActivity) - scrollFramesBefore;
            if (scrollFrames > 4) {
                String failure = "400 touch moves caused " + scrollFrames
                        + " full-page Aurora repaints; expected at most 4 coalesced frames";
                deferredFailures.add(failure);
                result.putString("touchRepaints", "AURORA_TOUCH_REPAINTS_FAIL " + failure);
            } else {
                result.putString("touchRepaints", "AURORA_TOUCH_REPAINTS_OK frames=" + scrollFrames);
            }
            String processMeminfo = browserProcessMeminfo();
            result.putString("platformMemoryAfterTouchStress", NativeQuickJsRuntime.platformCacheDiagnostics()
                    + "; dalvik=" + dalvikHeapDiagnostics());
            int pssKb = browserProcessPssKb(processMeminfo);
            String quickJsMemory = quickJsMemoryUsage(browserActivity);
            result.putString("memory", "AURORA_MEMORY_STRESS PSS=" + pssKb
                    + " KiB QuickJS=" + quickJsMemory + "\n" + memorySummary(processMeminfo));
            if (pssKb > 96 * 1024) {
                String failure = "Android browser exceeded the 96 MiB touch-stress PSS ceiling: "
                        + pssKb + " KiB; QuickJS=" + quickJsMemory + "; " + memorySummary(processMeminfo);
                deferredFailures.add(failure);
                result.putString("memoryLimit", "AURORA_MEMORY_LIMIT_FAIL " + failure);
            } else {
                result.putString("memoryLimit", "AURORA_MEMORY_LIMIT_OK PSS=" + pssKb + " KiB");
            }
            phase("touch-stress-complete frames=" + scrollFrames + " pss-kb=" + pssKb
                    + " quickjs=" + quickJsMemory);
            result.putString("touch", "AURORA_TOUCH_STRESS_MEASURED frames=" + scrollFrames
                    + " pss-kb=" + pssKb + " quickjs=" + quickJsMemory);

            phase("ime-input-navigation-start");
            String inputUrl = "http://127.0.0.1:4174/input.html";
            runOnMainSync(() -> {
                address.setText(inputUrl);
                load.performClick();
            });
            activityStatus = waitForStatus(status, "Aurora rendered " + inputUrl, 120);
            boolean inputPageLoaded = ("Aurora rendered " + inputUrl).equals(activityStatus);
            boolean imePassed = inputPageLoaded;
            String imeFailure = inputPageLoaded ? "" : "Android input page navigation failed: " + activityStatus;
            int imeTapCountBefore = inputTapCount.getInt(browserActivity);
            if (inputPageLoaded) {
                phase("ime-input-page-loaded");
                float inputDensity = surface.getResources().getDisplayMetrics().density;
                long inputTapTime = SystemClock.uptimeMillis();
                runOnMainSync(() -> {
                    dispatchTouch(surface, inputTapTime, inputTapTime, MotionEvent.ACTION_DOWN,
                            32 * inputDensity, 28 * inputDensity);
                    dispatchTouch(surface, inputTapTime, inputTapTime + 1, MotionEvent.ACTION_UP,
                            32 * inputDensity, 28 * inputDensity);
                });
            }
            boolean editorReady = false;
            for (int attempt = 0; inputPageLoaded && attempt < 80; attempt++) {
                final boolean[] current = new boolean[1];
                runOnMainSync(() -> current[0] = surface.onCheckIsTextEditor());
                if (current[0]) {
                    editorReady = true;
                    break;
                }
                SystemClock.sleep(100);
            }
            int imeTapCountAfter = inputTapCount.getInt(browserActivity);
            boolean imeTextInputActive = surfaceTextInputActive(surface);
            java.lang.reflect.Field lastInputTapX = browserActivity.getClass().getDeclaredField("lastInputTapX");
            java.lang.reflect.Field lastInputTapY = browserActivity.getClass().getDeclaredField("lastInputTapY");
            java.lang.reflect.Field lastTextInputState = browserActivity.getClass().getDeclaredField("lastTextInputState");
            lastInputTapX.setAccessible(true);
            lastInputTapY.setAccessible(true);
            lastTextInputState.setAccessible(true);
            String inputState = String.valueOf(lastTextInputState.get(browserActivity));
            InputConnection connection = null;
            EditorInfo editorInfo = new EditorInfo();
            if (editorReady) {
                final InputConnection[] inputConnection = new InputConnection[1];
                runOnMainSync(() -> inputConnection[0] = surface.onCreateInputConnection(editorInfo));
                connection = inputConnection[0];
            }
            if (!editorReady) {
                imePassed = false;
                imeFailure = "Aurora text input did not activate Android's text editor";
            } else if (connection == null) {
                imePassed = false;
                imeFailure = "Aurora did not provide an Android InputConnection";
            } else if ((editorInfo.inputType & InputType.TYPE_MASK_CLASS) != InputType.TYPE_CLASS_TEXT) {
                imePassed = false;
                imeFailure = "Aurora text field exposed the wrong Android IME input type: " + editorInfo.inputType;
            } else {
                connection.setComposingText("Au", 1);
                connection.setComposingText("Aur", 1);
                connection.commitText("Aurora 🌌", 1);
                boolean typedTextReachedAurora = false;
                for (int attempt = 0; attempt < 80; attempt++) {
                    if ("Aurora 🌌".equals(surfaceInputValue(surface))) {
                        typedTextReachedAurora = true;
                        break;
                    }
                    SystemClock.sleep(100);
                }
                if (!typedTextReachedAurora) {
                    imePassed = false;
                    imeFailure = "Android IME text did not reach Aurora's focused control: "
                            + surfaceInputValue(surface);
                }
            }
            if (!imePassed) {
                imeFailure += " (tap-count=" + imeTapCountBefore + "->" + imeTapCountAfter
                        + ", text-input-active=" + imeTextInputActive
                        + ", tap-css=" + lastInputTapX.getFloat(browserActivity) + ","
                        + lastInputTapY.getFloat(browserActivity) + ", input-state=" + inputState
                        + ", status=" + status.getText() + ")";
                deferredFailures.add(imeFailure);
                result.putString("ime", "AURORA_ANDROID_IME_FAIL " + imeFailure);
                phase("ime-input-failed");
            } else {
                result.putString("ime", "AURORA_ANDROID_IME_OK composition and Unicode text reached the page control");
                phase("ime-input-complete");
            }

            phase("image-navigation-start");
            String imageUrl = "http://127.0.0.1:4174/image.html";
            runOnMainSync(() -> {
                address.setText(imageUrl);
                load.performClick();
            });
            activityStatus = waitForStatus(status, "Aurora rendered " + imageUrl, 120);
            String imageResult;
            try {
                if (!("Aurora rendered " + imageUrl).equals(activityStatus)) {
                    throw new AssertionError("Image page navigation failed: " + activityStatus);
                }
                imageResult = verifyRenderedRasterImage(surface);
                result.putString("image", imageResult);
                phase("image-complete");
            } catch (Throwable imageFailure) {
                String failure = imageFailure.toString();
                deferredFailures.add(failure);
                result.putString("image", "AURORA_ANDROID_IMAGE_FAIL " + failure);
                phase("image-failed");
            }

            if (!textEncodingPassed) {
                deferredFailures.add("TextEncoder/TextDecoder UTF-8 checks failed in Android QuickJS: "
                        + textFileApiResultText);
            }
            if (!fileApiPassed) {
                deferredFailures.add("File/FormData metadata checks failed in Android QuickJS: "
                        + textFileApiResultText);
            }
            if (!deferredFailures.isEmpty()) {
                String failures = String.join(" | ", deferredFailures);
                result.putString("deferredFailures", failures);
                throw new AssertionError("Completed remaining API probes with deferred failures: " + failures);
            }

            result.putString("result", "QUICKJS_INSTRUMENTATION_OK");
            result.putString("runtime", "QuickJS-NG JNI loaded Aurora and rendered the bundled HTML and HTTP fixtures");
            phase("complete");
            sendStatus(Activity.RESULT_OK, result);
            finish(Activity.RESULT_OK, result);
        } catch (Throwable failure) {
            phase("failed: " + failure);
            result.putString("result", "QUICKJS_INSTRUMENTATION_FAILED");
            result.putString("failure", failure.toString());
            sendStatus(Activity.RESULT_CANCELED, result);
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private void runJs1dPairedNativeBenchmark() {
        Bundle result = new Bundle();
        String requestedRoute = instrumentationArguments.getString("js1dRoute", "");
        String blockId = instrumentationArguments.getString("js1dBlock", "");
        Activity diagnosticActivity = null;
        View diagnosticSurface = null;
        try {
            if (!("legacy".equals(requestedRoute) || "shared".equals(requestedRoute)))
                throw new AssertionError("Missing trusted legacy/shared route argument");
            Intent launch = new Intent();
            launch.setComponent(new android.content.ComponentName("dev.aurora.browser", "dev.aurora.browser.MainActivity"));
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            Activity browserActivity = startActivitySync(launch);
            if (browserActivity == null) throw new AssertionError("Aurora Activity did not start");
            diagnosticActivity = browserActivity;
            JSONObject routeIdentity;
            try (InputStream input = getTargetContext().getAssets().open("js1d-qualification-route.json")) {
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                byte[] buffer = new byte[2048]; int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
                routeIdentity = new JSONObject(new String(output.toByteArray(), StandardCharsets.UTF_8));
            }
            if (!requestedRoute.equals(routeIdentity.optString("route")))
                throw new AssertionError("Installed engine route does not match requested route: " + routeIdentity);

            EditText address = findView(browserActivity.getWindow().getDecorView(), "Web address", EditText.class);
            Button load = findView(browserActivity.getWindow().getDecorView(), "Load the HTTP or HTTPS address with Aurora", Button.class);
            TextView status = findView(browserActivity.getWindow().getDecorView(), "Aurora status", TextView.class);
            View surface = findView(browserActivity.getWindow().getDecorView(), "Native Android Canvas surface", View.class);
            diagnosticSurface = surface;
            if (address == null || load == null || status == null || surface == null)
                throw new AssertionError("Qualification Activity controls are unavailable");

            callQualification(browserActivity, "js1dQualificationClearDocument");
            JSONObject beforeDocument = new JSONObject((String) callQualification(browserActivity,
                    "js1dQualificationSnapshot", "before-document"));
            if (beforeDocument.optBoolean("pageLoaded")
                    || beforeDocument.optJSONObject("engineOwnership") == null
                    || beforeDocument.getJSONObject("engineOwnership").optBoolean("pageActive"))
                throw new AssertionError("before-document snapshot still owns a page: " + beforeDocument);
            String fixtureUrl = "http://127.0.0.1:4174/js1d-dom-token-list.html";
            long pageLoadStartedNs = SystemClock.elapsedRealtimeNanos();
            runOnMainSync(() -> { address.setText(fixtureUrl); load.performClick(); });
            String pageStatus = waitForStatus(status, "Aurora rendered " + fixtureUrl, 120);
            if (!pageStatus.equals("Aurora rendered " + fixtureUrl)) throw new AssertionError("Fixture navigation failed: " + pageStatus);
            if (!waitForSurfaceText(surface, "JS1D_CLASSLIST_IDENTITY_OK", 20))
                throw new AssertionError("Route-specific DOMTokenList fixture failed its identity marker: " + surfaceTextSummary(surface));
            long pageInitializationNs = SystemClock.elapsedRealtimeNanos() - pageLoadStartedNs;
            JSONObject initialized = new JSONObject((String) callQualification(browserActivity,
                    "js1dQualificationSnapshot", "initialized"));
            String activeRoute = initialized.getJSONObject("engineOwnership")
                    .getJSONObject("guestOwnership").getString("route");
            if (!requestedRoute.equals(activeRoute)) throw new AssertionError("Executed guest route does not match installed route: " + activeRoute);
            JSONObject initializedEngine = initialized.getJSONObject("engineOwnership");
            JSONObject initializedGuest = initializedEngine.getJSONObject("guestOwnership");
            if (initializedGuest.optInt("mutationObserverActiveRegistrations", -1) != 1)
                throw new AssertionError("Initial fixture observer registration was not measured: " + initializedGuest);
            if (!initializedEngine.optBoolean("renderLoopRunning")
                    || !initializedEngine.optBoolean("renderLoopRegistrationPresent"))
                throw new AssertionError("Active RenderEngine loop ownership was not identified: " + initializedEngine);

            float density = surface.getResources().getDisplayMetrics().density;
            long firstDownTime = SystemClock.uptimeMillis();
            runOnMainSync(() -> {
                dispatchTouch(surface, firstDownTime, firstDownTime, MotionEvent.ACTION_DOWN, 40 * density, 25 * density);
                dispatchTouch(surface, firstDownTime, firstDownTime + 1, MotionEvent.ACTION_UP, 40 * density, 25 * density);
            });
            if (!waitForSurfaceText(surface, "JS1D_UNINSTRUMENTED_CLASSLIST:", 20))
                throw new AssertionError("Uninstrumented trusted-input control did not complete: progress="
                        + surfaceTextSummary(surface) + " | runtime=" + js1dRuntimeDiagnostics(browserActivity));
            String uninstrumentedSummary = surfaceTextSummary(surface);
            java.util.regex.Matcher uninstrumented = java.util.regex.Pattern.compile(
                    "JS1D_UNINSTRUMENTED_CLASSLIST:(\\[[^\\]]*\\]):COLD_MS=([0-9.eE+-]+):WARMUP=(\\d+):GEOMETRY_OK=(true|false):FINAL_STATE=([^:|]+)")
                    .matcher(uninstrumentedSummary);
            if (!uninstrumented.find()) throw new AssertionError("Uninstrumented samples did not match schema: " + uninstrumentedSummary);
            JSONArray rawUninstrumented = new JSONArray(uninstrumented.group(1));
            String uninstrumentedFinalState = android.net.Uri.decode(uninstrumented.group(5));
            if (rawUninstrumented.length() != 21 || !"3".equals(uninstrumented.group(3))
                    || !"true".equals(uninstrumented.group(4)) || !uninstrumentedFinalState.contains("js1d-bench"))
                throw new AssertionError("Uninstrumented warm-up/count/state/geometry assertions failed: " + uninstrumentedSummary);
            JSONObject afterUninstrumented = new JSONObject((String) callQualification(browserActivity,
                    "js1dQualificationSnapshot", "after-uninstrumented-workload"));
            if (afterUninstrumented.getJSONObject("engineOwnership").getJSONObject("guestOwnership")
                    .optInt("mutationObserverActiveRegistrations", -1) != 1)
                throw new AssertionError("Uninstrumented control unexpectedly disconnected its observer");

            JSONObject runtimeBeforeWorkloadDiagnostics = new JSONObject(js1dRuntimeDiagnostics(browserActivity));
            JSONArray pageErrorsBeforeWorkload = runtimeBeforeWorkloadDiagnostics.optJSONArray("pageErrors");
            if (pageErrorsBeforeWorkload == null)
                throw new AssertionError("Pre-workload page-error snapshot is unavailable: " + runtimeBeforeWorkloadDiagnostics);
            callQualification(browserActivity, "js1dQualificationBegin");
            long endToEndStartedNs = SystemClock.elapsedRealtimeNanos();
            long processCpuStartedMs = android.os.Process.getElapsedCpuTime();
            long downTime = SystemClock.uptimeMillis();
            runOnMainSync(() -> {
                dispatchTouch(surface, downTime, downTime, MotionEvent.ACTION_DOWN, 40 * density, 25 * density);
                dispatchTouch(surface, downTime, downTime + 1, MotionEvent.ACTION_UP, 40 * density, 25 * density);
            });
            if (!waitForSurfaceText(surface, "JS1D_NATIVE_CLASSLIST:", 20))
                throw new AssertionError("Trusted-input workload did not complete: progress="
                        + surfaceTextSummary(surface) + " | runtime=" + js1dRuntimeDiagnostics(browserActivity));
            long endToEndWallNs = SystemClock.elapsedRealtimeNanos() - endToEndStartedNs;
            long processCpuMs = android.os.Process.getElapsedCpuTime() - processCpuStartedMs;
            String workloadSummary = surfaceTextSummary(surface);
            JSONObject nativeCounters = new JSONObject((String) callQualification(browserActivity, "js1dQualificationEnd"));
            JSONObject afterWorkload = new JSONObject((String) callQualification(browserActivity,
                    "js1dQualificationSnapshot", "after-workload"));
            JSONObject runtimeAfterWorkloadDiagnostics = new JSONObject(js1dRuntimeDiagnostics(browserActivity));
            JSONObject pendingJobsAfterWorkload = runtimeAfterWorkloadDiagnostics.optJSONObject("pendingQuickJsJobs");
            JSONArray pageErrorsAfterWorkload = runtimeAfterWorkloadDiagnostics.optJSONArray("pageErrors");
            if (pendingJobsAfterWorkload == null || pageErrorsAfterWorkload == null)
                throw new AssertionError("Pending-job or page-error diagnostics are unavailable: " + runtimeAfterWorkloadDiagnostics);
            if (pendingJobsAfterWorkload.optBoolean("enginePending", true)
                    || pendingJobsAfterWorkload.optBoolean("pageGuestPending", true))
                throw new AssertionError("QuickJS jobs remained pending after workload completion: " + pendingJobsAfterWorkload);
            boolean expectedCallbackExceptionObserved = false;
            for (int index = pageErrorsBeforeWorkload.length(); index < pageErrorsAfterWorkload.length(); index++) {
                String pageError = pageErrorsAfterWorkload.optString(index);
                if (pageError.contains("Android guest script threw an exception (Error)")
                        && pageError.contains("<aurora-event>") && pageError.contains("deliverEvent"))
                    expectedCallbackExceptionObserved = true;
            }
            if (!expectedCallbackExceptionObserved)
                throw new AssertionError("New ordinary event-callback exception was not reported at the guest event boundary: before="
                        + pageErrorsBeforeWorkload + " after=" + pageErrorsAfterWorkload);
            JSONObject workloadGuest = afterWorkload.getJSONObject("engineOwnership").getJSONObject("guestOwnership");
            java.util.regex.Matcher marker = java.util.regex.Pattern.compile(
                    "JS1D_NATIVE_CLASSLIST:([^:]+):([^:]*):(\\[[^\\]]*\\]):COLD_MS=([0-9.eE+-]+):REACQUIRED_CLASSLIST_OK=(true|false):CANCELLED_TIMER_RAN=(true|false):WARMUP=(\\d+):GEOMETRY_OK=(true|false):FINAL_STATE=([^:]+):POST_DUE_TIMER_ID=(\\d+)(?::POST_DUE_CANCELLED_TIMER_RAN=(true|false))?")
                    .matcher(workloadSummary);
            if (!marker.find()) throw new AssertionError("Workload progress marker omitted qualification timer identity: " + workloadSummary);
            int expectedPostDueTimerId = Integer.parseInt(marker.group(10));
            String instrumentedFinalState = android.net.Uri.decode(marker.group(9));
            JSONObject workloadEngine = afterWorkload.getJSONObject("engineOwnership");
            JSONArray schedulerTimerIds = workloadEngine.getJSONObject("schedulerOwnership").getJSONArray("timerIds");
            boolean expectedTimerOwned = false;
            for (int index = 0; index < schedulerTimerIds.length(); index++)
                if (schedulerTimerIds.optInt(index, -1) == expectedPostDueTimerId) expectedTimerOwned = true;
            int pendingGuestTimers = workloadGuest.optInt("guestTimers", -1);
            if ((pendingGuestTimers == 1 && !expectedTimerOwned)
                    || (pendingGuestTimers == 0 && expectedTimerOwned)
                    || (pendingGuestTimers != 0 && pendingGuestTimers != 1)
                    || workloadGuest.optInt("mutationObserverActiveRegistrations", -1) != 0
                    || workloadGuest.optInt("mutationObserverQueuedRecords", -1) != 0
                    || workloadGuest.optInt("queuedGuestCallbacks", -1) != 0)
                throw new AssertionError("Workload left unintended registrations or failed to identify its expected post-due timer: guest="
                        + workloadGuest + " expectedPostDueTimerId=" + expectedPostDueTimerId
                        + " schedulerTimerIds=" + schedulerTimerIds);
            if (!waitForSurfaceText(surface, "POST_DUE_CANCELLED_TIMER_RAN=false", 5))
                throw new AssertionError("Cancelled timer ran or lacked a post-due negative observation: " + surfaceTextSummary(surface));
            JSONObject afterCancelDisconnect = new JSONObject((String) callQualification(browserActivity,
                    "js1dQualificationSnapshot", "after-cancel-disconnect"));
            JSONObject disconnectedGuest = afterCancelDisconnect.getJSONObject("engineOwnership").getJSONObject("guestOwnership");
            if (disconnectedGuest.optInt("guestTimers", -1) != 0 || disconnectedGuest.optInt("mutationObserverActiveRegistrations", -1) != 0
                    || disconnectedGuest.optInt("mutationObserverQueuedRecords", -1) != 0
                    || afterCancelDisconnect.getJSONObject("engineOwnership").getJSONObject("schedulerOwnership")
                            .getJSONArray("timerIds").length() != 0)
                throw new AssertionError("Cancellation/disconnect left guest registrations: " + disconnectedGuest);
            if (workloadSummary.contains("CANCELLED_TIMER_RAN=true")) throw new AssertionError("Cancelled timer fired before the batch completed");

            String staleSourceUrl = "http://127.0.0.1:4174/js1d-stale-source.html";
            runOnMainSync(() -> { address.setText(staleSourceUrl); load.performClick(); });
            String staleStatus = waitForStatus(status, "Aurora rendered " + staleSourceUrl, 120);
            if (!staleStatus.equals("Aurora rendered " + staleSourceUrl)
                    || !waitForSurfaceText(surface, "JS1D_STALE_SOURCE_READY", 20))
                throw new AssertionError("Stale callback precondition was not armed: " + surfaceTextSummary(surface));
            JSONObject armedStale = new JSONObject((String) callQualification(browserActivity,
                    "js1dQualificationSnapshot", "stale-callback-armed"));
            JSONObject armedGuest = armedStale.getJSONObject("engineOwnership").getJSONObject("guestOwnership");
            JSONArray armedTimerIds = armedStale.getJSONObject("engineOwnership").getJSONObject("schedulerOwnership")
                    .getJSONArray("timerIds");
            if (armedGuest.optInt("guestTimers", -1) != 1 || armedTimerIds.length() != 1
                    || armedGuest.optBoolean("disposed"))
                throw new AssertionError("Stale callback was not retained by the active old document: " + armedGuest);
            int staleTimerId = armedTimerIds.optInt(0, -1);
            String replacementUrl = "http://127.0.0.1:4174/js1d-replacement.html";
            runOnMainSync(() -> { address.setText(replacementUrl); load.performClick(); });
            String replacementStatus = waitForStatus(status, "Aurora rendered " + replacementUrl, 120);
            if (!replacementStatus.equals("Aurora rendered " + replacementUrl)
                    || !waitForSurfaceText(surface, "JS1D_NEW_CALLBACK_OK", 20))
                throw new AssertionError("Replacement document callback did not run: " + surfaceTextSummary(surface));
            SystemClock.sleep(1_650);
            String replacementSummary = surfaceTextSummary(surface);
            if (!replacementSummary.contains("JS1D_NEW_CALLBACK_OK") || replacementSummary.contains("JS1D_STALE_CALLBACK_RAN"))
                throw new AssertionError("Stale callback altered the replacement document: " + replacementSummary);
            JSONObject afterReplacement = new JSONObject((String) callQualification(browserActivity,
                    "js1dQualificationSnapshot", "after-replacement"));
            JSONArray replacementTimerIds = afterReplacement.getJSONObject("engineOwnership")
                    .getJSONObject("schedulerOwnership").getJSONArray("timerIds");
            for (int index = 0; index < replacementTimerIds.length(); index++)
                if (replacementTimerIds.optInt(index, -1) == staleTimerId)
                    throw new AssertionError("Old document timer remains owned after replacement: " + staleTimerId);
            JSONObject afterDisposal = new JSONObject((String) callQualification(browserActivity,
                    "js1dQualificationDisposeAndSnapshot"));
            if (!afterDisposal.optBoolean("closed") || afterDisposal.optInt("pendingTimerCount", -1) != 0
                    || afterDisposal.optInt("pendingFrameCount", -1) != 0)
                throw new AssertionError("Explicit runtime disposal retained scheduler registrations: " + afterDisposal);

            JSONArray rawSamples = new JSONArray(marker.group(3));
            if (rawSamples.length() != 21) throw new AssertionError("Expected 21 warm samples, received " + rawSamples.length());
            if (!"3".equals(marker.group(7)) || !"true".equals(marker.group(8))
                    || !"true".equals(marker.group(5)) || !"false".equals(marker.group(6)))
                throw new AssertionError("Warm-up, geometry, reacquisition, or cancellation assertion failed: " + workloadSummary);

            JSONArray snapshots = new JSONArray();
            for (JSONObject snapshot : new JSONObject[] {beforeDocument, initialized, afterUninstrumented,
                    afterWorkload, afterCancelDisconnect, armedStale, afterReplacement, afterDisposal}) snapshots.put(snapshot);
            JSONObject record = new JSONObject();
            record.put("route", requestedRoute);
            record.put("blockId", blockId);
            record.put("sourceSha", routeIdentity.getString("sourceSha"));
            record.put("engineBundleSha256", routeIdentity.getString("engineBundleSha256"));
            record.put("workloadName", "trusted MotionEvent; 3 warm-up batches; 21 measured batches; each batch is 80 toggles plus one geometry read");
            record.put("warmupCount", 3);
            record.put("operationsPerBatch", 81);
            record.put("rawUninstrumentedGuestMs", rawUninstrumented);
            record.put("rawGuestMs", rawSamples);
            record.put("coldClassListAcquisitionMs", Double.parseDouble(marker.group(4)));
            record.put("pageInitializationNs", pageInitializationNs);
            record.put("endToEndTrustedInputWallNs", endToEndWallNs);
            record.put("androidProcessCpuMs", processCpuMs);
            record.put("nativeCounters", nativeCounters);
            record.put("ownershipAfterUninstrumented", afterUninstrumented);
            record.put("ownershipSnapshots", snapshots);
            record.put("classListFinalState", instrumentedFinalState);
            record.put("uninstrumentedClassListFinalState", uninstrumentedFinalState);
            record.put("postDueQualificationTimerId", expectedPostDueTimerId);
            record.put("staleSourceGeneration", armedStale.getLong("documentGeneration"));
            record.put("replacementGeneration", afterReplacement.getLong("documentGeneration"));
            record.put("staleTimerId", staleTimerId);
            record.put("pendingQuickJsJobsAfterWorkload", pendingJobsAfterWorkload);
            record.put("pageErrorsBeforeWorkload", pageErrorsBeforeWorkload);
            record.put("pageErrorsAfterWorkload", pageErrorsAfterWorkload);
            record.put("expectedCallbackExceptionObserved", expectedCallbackExceptionObserved);
            record.put("geometryReadPassed", true);
            record.put("cancelledTimerStillSuppressedAfterDue", true);
            record.put("postDueObservationCompleted", true);
            record.put("trustedPointerDelivered", true);
            System.out.println("JS1D_PAIRED_NATIVE_RESULT " + record.toString());
            System.out.flush();
            result.putString("js1dPairedNative", record.toString());
            result.putString("result", "JS1D_PAIRED_NATIVE_OK");
            phase("js1d-paired-native-complete route=" + requestedRoute + " block=" + blockId);
            sendStatus(Activity.RESULT_OK, result);
            finish(Activity.RESULT_OK, result);
        } catch (Throwable failure) {
            String progress = "surface=unavailable";
            try {
                if (diagnosticSurface != null) progress = surfaceTextSummary(diagnosticSurface);
            } catch (Throwable diagnosticFailure) {
                progress = "surface-diagnostic-failed=" + diagnosticFailure;
            }
            String runtime = diagnosticActivity == null ? "runtime=unavailable" : js1dRuntimeDiagnostics(diagnosticActivity);
            result.putString("result", "JS1D_PAIRED_NATIVE_FAILED");
            result.putString("failure", failure + " | progress=" + progress + " | runtime=" + runtime);
            phase("js1d-paired-native-failed route=" + requestedRoute + " block=" + blockId
                    + " failure=" + failure + " | progress=" + progress + " | runtime=" + runtime);
            System.out.println("JS1D_PAIRED_NATIVE_FAILURE {\"route\":" + JSONObject.quote(requestedRoute)
                    + ",\"blockId\":" + JSONObject.quote(blockId) + ",\"failure\":"
                    + JSONObject.quote(failure.toString()) + ",\"progress\":" + JSONObject.quote(progress)
                    + ",\"runtime\":" + JSONObject.quote(runtime) + "}");
            System.out.flush();
            sendStatus(Activity.RESULT_CANCELED, result);
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private static Object callQualification(Activity activity, String name, Object... args) throws Exception {
        for (java.lang.reflect.Method method : activity.getClass().getMethods()) {
            if (!method.getName().equals(name) || method.getParameterTypes().length != args.length) continue;
            return method.invoke(activity, args);
        }
        throw new NoSuchMethodException(name);
    }

    private static void phase(String value) {
        String message = "AURORA_PHASE " + value;
        Log.i("AuroraInstrumentation", message);
        System.out.println(message);
        System.out.flush();
    }

    private static void assertEquals(String expected, String actual) {
        if (!expected.equals(actual)) {
            throw new AssertionError("expected <" + expected + "> but was <" + actual + ">");
        }
    }

    private static String markerStatus(String pageText, String marker, String description) {
        return marker.replace("_OK", pageText.contains(marker) ? "_OK" : "_FAIL") + " " + description;
    }

    private static String markerSummary(String pageText, String... markers) {
        StringBuilder summary = new StringBuilder();
        for (String marker : markers) {
            if (summary.length() > 0) summary.append(' ');
            summary.append(marker.replace("_OK", pageText.contains(marker) ? "_OK" : "_FAIL"));
        }
        return summary.toString();
    }

    private static String guestPageFailureDetails(NativeQuickJsRuntime runtime, String description,
            String filename, String pageText) throws Exception {
        String pageErrors = runtime.evaluate("JSON.stringify(AuroraAndroid.getPageErrors())",
                filename + "-errors.js", 2_000);
        if (pageErrors.length() > 1_500) {
            pageErrors = "..." + pageErrors.substring(pageErrors.length() - 1_500);
        }
        String diagnostics = runtime.evaluate("JSON.stringify(AuroraAndroid.getModuleDiagnostics())",
                filename + "-diagnostics.js", 2_000);
        String details = description + "; page text=" + pageText + "; page errors=" + pageErrors
                + "; diagnostics=" + diagnostics;
        phase("guest-probe-failure " + details);
        return details;
    }

    private static boolean driveScheduledCallbacksUntilText(NativeQuickJsRuntime runtime,
            ConcurrentMap<Integer, Boolean> frames, ConcurrentMap<Integer, ScheduledTimer> timers,
            String marker) throws Exception {
        return driveScheduledCallbacksUntilText(runtime, frames, timers, marker, null);
    }

    private static boolean driveScheduledCallbacksUntilText(NativeQuickJsRuntime runtime,
            ConcurrentMap<Integer, Boolean> frames, ConcurrentMap<Integer, ScheduledTimer> timers,
            String marker, String initialDisplayList) throws Exception {
        lastScheduledPageText = initialDisplayList == null ? "" : displayListText(initialDisplayList);
        int idleAttempts = 0;
        for (int attempt = 0; attempt < 1_200; attempt++) {
            boolean callbackProcessed = false;
            Integer timerId = timers.keySet().stream().findFirst().orElse(null);
            if (timerId != null) {
                ScheduledTimer scheduled = timers.get(timerId);
                if (scheduled == null) continue;
                long remainingMs = scheduled.dueAtMs - SystemClock.uptimeMillis();
                if (remainingMs > 0) {
                    SystemClock.sleep(Math.min(remainingMs, 25));
                    continue;
                }
                callbackProcessed = true;
                if (scheduled.repeat) {
                    timers.replace(timerId, scheduled, new ScheduledTimer(scheduled.delayMs, true));
                } else {
                    timers.remove(timerId, scheduled);
                }
                long callbackStartedAt = SystemClock.uptimeMillis();
                String displayList = runtime.evaluate("AuroraAndroid.runScheduledTimer(" + timerId + ")",
                        "page-fetch-timer.js", 2_000);
                String pageText = displayListText(displayList);
                appendScheduledCallbackTrace("timer", timerId, scheduled, callbackStartedAt,
                        SystemClock.uptimeMillis(), pageText);
                if (!pageText.isEmpty()) lastScheduledPageText = pageText;
                if (displayListContainsText(displayList, marker) ||
                        marker.endsWith("_OK") && displayListContainsText(displayList, marker.replace("_OK", "_FAIL"))) return true;
            }
            Integer frameId = frames.keySet().stream().findFirst().orElse(null);
            if (frameId != null) {
                callbackProcessed = true;
                frames.remove(frameId);
                long callbackStartedAt = SystemClock.uptimeMillis();
                String displayList = runtime.evaluate("AuroraAndroid.runScheduledFrame(" + frameId + ","
                                + System.currentTimeMillis() + ")",
                        "page-fetch-frame.js", 2_000);
                String pageText = displayListText(displayList);
                appendScheduledCallbackTrace("frame", frameId, null, callbackStartedAt,
                        SystemClock.uptimeMillis(), pageText);
                if (!pageText.isEmpty()) lastScheduledPageText = pageText;
                if (displayListContainsText(displayList, marker) ||
                        marker.endsWith("_OK") && displayListContainsText(displayList, marker.replace("_OK", "_FAIL"))) return true;
            }
            idleAttempts = callbackProcessed ? 0 : idleAttempts + 1;
            if (idleAttempts >= 120) return false;
            SystemClock.sleep(25);
        }
        return false;
    }

    private static boolean displayListContainsText(String json, String marker) throws Exception {
        if (json == null || !json.trim().startsWith("[")) return false;
        JSONArray commands = new JSONArray(json);
        for (int index = 0; index < commands.length(); index++) {
            JSONObject command = commands.getJSONObject(index);
            if ("text".equals(command.optString("op")) && command.optString("text").contains(marker)) return true;
        }
        return false;
    }

    private static String scheduledCallbackDiagnostics(ConcurrentMap<Integer, Boolean> frames,
            ConcurrentMap<Integer, ScheduledTimer> timers) {
        long now = SystemClock.uptimeMillis();
        StringBuilder summary = new StringBuilder("frames=").append(frames.size()).append("; timers=[");
        int shown = 0;
        for (java.util.Map.Entry<Integer, ScheduledTimer> entry : timers.entrySet()) {
            if (shown > 0) summary.append(',');
            if (shown++ >= 16) {
                summary.append("...");
                break;
            }
            ScheduledTimer timer = entry.getValue();
            summary.append(entry.getKey()).append(':').append(timer.delayMs)
                    .append(timer.repeat ? "r" : "o").append(':')
                    .append(timer.dueAtMs - now).append("ms");
        }
        return summary.append(']').toString();
    }

    private static volatile String lastScheduledPageText = "";
    private static final java.util.ArrayDeque<String> scheduledCallbackTrace = new java.util.ArrayDeque<>();

    private static synchronized void appendScheduledCallbackTrace(String kind, int id,
            ScheduledTimer timer, long startedAt, long finishedAt, String pageText) {
        String entry = kind + "#" + id + (timer == null ? "" : "/" + timer.delayMs + (timer.repeat ? "r" : "o"))
                + "/" + (finishedAt - startedAt) + "ms/" + (pageText.isEmpty() ? "<no text>" : pageText);
        if (scheduledCallbackTrace.size() >= 32) scheduledCallbackTrace.removeFirst();
        scheduledCallbackTrace.addLast(entry.substring(0, Math.min(entry.length(), 512)));
    }

    private static synchronized String scheduledCallbackTrace() {
        return scheduledCallbackTrace.toString();
    }

    private static String displayListText(String json) throws Exception {
        if (json == null || !json.trim().startsWith("[")) return "";
        JSONArray commands = new JSONArray(json);
        StringBuilder text = new StringBuilder();
        for (int index = 0; index < commands.length(); index++) {
            JSONObject command = commands.getJSONObject(index);
            if ("text".equals(command.optString("op"))) {
                if (text.length() > 0) text.append(" | ");
                text.append(command.optString("text"));
                if (text.length() >= 2048) return text.substring(0, 2048);
            }
        }
        return text.toString();
    }

    private boolean waitForSurfaceText(View surface, String marker, int timeoutSeconds) throws Exception {
        long deadline = SystemClock.uptimeMillis() + timeoutSeconds * 1000L;
        while (SystemClock.uptimeMillis() < deadline) {
            final boolean[] found = { false };
            runOnMainSync(() -> {
                try {
                    Object displayList = surface.getClass().getMethod("getDisplayList").invoke(surface);
                    Object rawCommands = displayList.getClass().getMethod("commands").invoke(displayList);
                    if (!(rawCommands instanceof Iterable)) return;
                    for (Object command : (Iterable<?>) rawCommands) {
                        String text = (String) command.getClass().getField("text").get(command);
                        if (text != null && text.contains(marker)) {
                            found[0] = true;
                            return;
                        }
                    }
                } catch (Exception error) {
                    throw new RuntimeException(error);
                }
            });
            if (found[0]) return true;
            SystemClock.sleep(50);
        }
        return false;
    }

    private String waitForSurfaceTextAny(View surface, String[] markers, int timeoutSeconds) throws Exception {
        long deadline = SystemClock.uptimeMillis() + timeoutSeconds * 1000L;
        String latest = "";
        while (SystemClock.uptimeMillis() < deadline) {
            latest = surfaceTextSummary(surface);
            for (String marker : markers) if (latest.contains(marker)) return latest;
            SystemClock.sleep(50);
        }
        return latest;
    }

    private String surfaceTextSummary(View surface) throws Exception {
        final String[] summary = { "" };
        runOnMainSync(() -> {
            try {
                Object displayList = surface.getClass().getMethod("getDisplayList").invoke(surface);
                Object rawCommands = displayList.getClass().getMethod("commands").invoke(displayList);
                if (!(rawCommands instanceof Iterable)) return;
                StringBuilder text = new StringBuilder();
                for (Object command : (Iterable<?>) rawCommands) {
                    String value = (String) command.getClass().getField("text").get(command);
                    if (value == null || value.isEmpty()) continue;
                    if (text.length() > 0) text.append(" | ");
                    text.append(value);
                    if (text.length() >= 2048) break;
                }
                summary[0] = text.length() > 2048 ? text.substring(0, 2048) : text.toString();
            } catch (Exception error) {
                throw new RuntimeException(error);
            }
        });
        return summary[0];
    }

    private static String readAsset(Context context, String name) throws IOException {
        try (InputStream input = context.getAssets().open(name);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static <T extends View> T findView(View root, String contentDescription, Class<T> type) {
        if (type.isInstance(root) && root.getContentDescription() != null
                && contentDescription.contentEquals(root.getContentDescription())) {
            return type.cast(root);
        }
        if (root instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) root;
            for (int index = 0; index < group.getChildCount(); index++) {
                T match = findView(group.getChildAt(index), contentDescription, type);
                if (match != null) return match;
            }
        }
        return null;
    }

    private String waitForStatus(TextView status, String expected, int attempts) {
        String current = "";
        for (int attempt = 0; attempt < attempts; attempt++) {
            final String[] value = new String[1];
            runOnMainSync(() -> value[0] = status.getText().toString());
            current = value[0];
            if (expected.equals(current) || current.startsWith("Navigation failed:")) return current;
            try {
                Thread.sleep(250);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new AssertionError("Interrupted while waiting for Aurora Activity status", interrupted);
            }
        }
        return current;
    }

    private static JSONObject findTextCommand(JSONArray commands, String text) throws Exception {
        for (int index = 0; index < commands.length(); index++) {
            JSONObject command = commands.getJSONObject(index);
            if ("text".equals(command.optString("op")) && command.optString("text").contains(text)) {
                return command;
            }
        }
        throw new AssertionError("Aurora display list is missing text: " + text);
    }

    private static String verifyRenderedRasterImage(View surface) throws Exception {
        Object displayList = surface.getClass().getMethod("getDisplayList").invoke(surface);
        java.util.List<?> commands = (java.util.List<?>) displayList.getClass()
                .getMethod("commands").invoke(displayList);
        String imageId = null;
        for (Object command : commands) {
            java.lang.reflect.Field operation = command.getClass().getField("operation");
            if (!"IMAGE".equals(operation.get(command).toString())) continue;
            imageId = (String) command.getClass().getField("imageId").get(command);
            break;
        }
        if (imageId == null || !imageId.matches("[0-9a-f]{64}")) {
            throw new AssertionError("Aurora display list did not contain a native raster image reference");
        }

        java.lang.reflect.Method render = surface.getClass().getDeclaredMethod(
                "renderForFixtureTest", displayList.getClass(), int.class, int.class);
        render.setAccessible(true);
        Bitmap bitmap = (Bitmap) render.invoke(null, displayList, 320, 100);
        try {
            int pixel = bitmap.getPixel(20, 20);
            if (pixel != Color.RED) {
                throw new AssertionError(String.format("Expected the decoded red image at (20,20), got #%08x", pixel));
            }
        } finally {
            bitmap.recycle();
        }
        return "AURORA_ANDROID_IMAGE_OK id=" + imageId + " pixel=#ff0000";
    }

    private String browserProcessMeminfo() throws Exception {
        StringBuilder output = new StringBuilder();
        try (InputStream input = new ParcelFileDescriptor.AutoCloseInputStream(
                getUiAutomation().executeShellCommand("dumpsys meminfo dev.aurora.browser"))) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) {
                output.append(new String(buffer, 0, count, StandardCharsets.UTF_8));
            }
        }
        return output.toString();
    }

    private String memoryBoundary(String label, Activity activity) throws Exception {
        String processMeminfo = browserProcessMeminfo();
        return "elapsed-ms=" + SystemClock.elapsedRealtime()
                + ",label=" + label
                + ",pss-kib=" + browserProcessPssKb(processMeminfo)
                + ",quickjs={" + quickJsMemoryUsage(activity) + "}"
                + ",platform={" + NativeQuickJsRuntime.platformCacheDiagnostics() + "}"
                + ",dalvik={" + dalvikHeapDiagnostics() + "}"
                + ",process={" + memorySummary(processMeminfo) + "}";
    }

    private int browserProcessPssKb(String output) {
        java.util.regex.Matcher matcher = java.util.regex.Pattern
                .compile("(?m)^\\s*TOTAL PSS:\\s*(\\d+)\\b")
                .matcher(output);
        if (!matcher.find()) {
            throw new AssertionError("Could not read the Aurora browser process PSS from dumpsys meminfo");
        }
        return Integer.parseInt(matcher.group(1));
    }

    private static String dalvikHeapDiagnostics() {
        Runtime runtime = Runtime.getRuntime();
        long total = runtime.totalMemory();
        return "used=" + (total - runtime.freeMemory()) + ",total=" + total + ",max=" + runtime.maxMemory();
    }

    private static String memorySummary(String meminfo) {
        StringBuilder summary = new StringBuilder();
        for (String line : meminfo.split("\\n")) {
            String trimmed = line.trim();
            if (trimmed.startsWith("Native Heap") || trimmed.startsWith("Dalvik Heap")
                    || trimmed.startsWith("Dalvik Other") || trimmed.startsWith("Graphics")
                    || trimmed.startsWith("TOTAL PSS:") || trimmed.startsWith("TOTAL RSS:")) {
                if (summary.length() > 0) summary.append("; ");
                summary.append(trimmed);
            }
        }
        return summary.toString();
    }

    private void dispatchScrollBurst(View surface, int moveCount) {
        long downTime = SystemClock.uptimeMillis();
        float x = surface.getWidth() / 2f;
        float startY = Math.min(surface.getHeight() - 24, surface.getHeight() * 0.75f);
        float endY = Math.max(24, startY - Math.min(160, surface.getHeight() * 0.35f));
        java.lang.reflect.Field touchMoved;
        try {
            touchMoved = surface.getClass().getDeclaredField("touchMoved");
            touchMoved.setAccessible(true);
        } catch (ReflectiveOperationException reflectionFailure) {
            throw new AssertionError("Could not inspect Android drag classification", reflectionFailure);
        }
        runOnMainSync(() -> {
            dispatchTouch(surface, downTime, downTime, MotionEvent.ACTION_DOWN, x, startY);
            for (int index = 1; index <= moveCount; index++) {
                float y = startY + (endY - startY) * index / moveCount;
                dispatchTouch(surface, downTime, downTime + index, MotionEvent.ACTION_MOVE, x, y);
                if (index == moveCount / 4) {
                    try {
                        if (!touchMoved.getBoolean(surface)) {
                            throw new AssertionError("Android did not classify the gesture as a drag after crossing touch slop");
                        }
                    } catch (IllegalAccessException reflectionFailure) {
                        throw new AssertionError("Could not read Android drag classification", reflectionFailure);
                    }
                }
            }
            dispatchTouch(surface, downTime, downTime + moveCount + 1,
                    MotionEvent.ACTION_UP, x, endY);
        });
    }

    private void dispatchPointerCaptureSequence(View surface) {
        long downTime = SystemClock.uptimeMillis();
        float startX = 50f;
        float endX = Math.max(startX + 120f, surface.getWidth() - 24f);
        float y = 80f;
        runOnMainSync(() -> {
            dispatchTouch(surface, downTime, downTime, MotionEvent.ACTION_DOWN, startX, y);
            dispatchTouch(surface, downTime, downTime + 1, MotionEvent.ACTION_MOVE, endX, y);
            dispatchTouch(surface, downTime, downTime + 2, MotionEvent.ACTION_UP, endX, y);
        });
    }

    private List<String> dispatchMultiTouchSequence(View surface) throws Exception {
        long downTime = SystemClock.uptimeMillis();
        List<String> trace = new ArrayList<>();
        trace.add("surface=" + surface.getWidth() + "x" + surface.getHeight()
                + " density=" + surface.getResources().getDisplayMetrics().density);
        dispatchMultiTouchStep(surface, trace, downTime, 0, MotionEvent.ACTION_DOWN, 0,
                new int[] { 0 }, new float[] { 50f }, new float[] { 90f });
        SystemClock.sleep(20);
        dispatchMultiTouchStep(surface, trace, downTime, 20, MotionEvent.ACTION_POINTER_DOWN, 1,
                new int[] { 0, 1 }, new float[] { 50f, 120f }, new float[] { 90f, 90f });
        SystemClock.sleep(20);
        dispatchMultiTouchStep(surface, trace, downTime, 40, MotionEvent.ACTION_MOVE, 0,
                new int[] { 0, 1 }, new float[] { 70f, 140f }, new float[] { 90f, 90f });
        SystemClock.sleep(20);
        dispatchMultiTouchStep(surface, trace, downTime, 60, MotionEvent.ACTION_POINTER_UP, 1,
                new int[] { 0, 1 }, new float[] { 70f, 140f }, new float[] { 90f, 90f });
        SystemClock.sleep(20);
        dispatchMultiTouchStep(surface, trace, downTime, 80, MotionEvent.ACTION_MOVE, 0,
                new int[] { 0 }, new float[] { 75f }, new float[] { 90f });
        SystemClock.sleep(20);
        dispatchMultiTouchStep(surface, trace, downTime, 100, MotionEvent.ACTION_UP, 0,
                new int[] { 0 }, new float[] { 75f }, new float[] { 90f });
        return trace;
    }

    private void dispatchMultiTouchStep(View surface, List<String> trace, long downTime, long relativeEventTime,
                                        int action, int actionIndex, int[] pointerIds,
                                        float[] xs, float[] ys) {
        final boolean[] dispatchAccepted = { false };
        long eventTime = downTime + relativeEventTime;
        runOnMainSync(() -> dispatchAccepted[0] = dispatchMultiTouch(
                surface, downTime, eventTime, action, actionIndex, pointerIds, xs, ys));
        int encodedAction = action;
        if (action == MotionEvent.ACTION_POINTER_DOWN || action == MotionEvent.ACTION_POINTER_UP) {
            encodedAction |= actionIndex << MotionEvent.ACTION_POINTER_INDEX_SHIFT;
        }
        String record = "action=" + MotionEvent.actionToString(encodedAction)
                + ",masked=" + action + ",actionIndex=" + actionIndex
                + ",downTime=" + downTime + ",eventTime=" + eventTime
                + ",pointerCount=" + pointerIds.length
                + ",pointerIds=" + java.util.Arrays.toString(pointerIds)
                + ",x=" + java.util.Arrays.toString(xs)
                + ",y=" + java.util.Arrays.toString(ys)
                + ",dispatchAccepted=" + dispatchAccepted[0];
        trace.add(record);
        Log.i(TAG, "MULTITOUCH_HOST " + record);
    }

    private static boolean dispatchMultiTouch(View surface, long downTime, long eventTime, int action,
                                              int actionIndex, int[] pointerIds, float[] xs, float[] ys) {
        MotionEvent.PointerProperties[] properties = new MotionEvent.PointerProperties[pointerIds.length];
        MotionEvent.PointerCoords[] coordinates = new MotionEvent.PointerCoords[pointerIds.length];
        for (int index = 0; index < pointerIds.length; index++) {
            MotionEvent.PointerProperties property = new MotionEvent.PointerProperties();
            property.id = pointerIds[index];
            property.toolType = MotionEvent.TOOL_TYPE_FINGER;
            properties[index] = property;
            MotionEvent.PointerCoords coordinate = new MotionEvent.PointerCoords();
            coordinate.x = xs[index];
            coordinate.y = ys[index];
            coordinate.pressure = 0.5f;
            coordinate.size = 0.1f;
            coordinate.touchMajor = 12f;
            coordinate.touchMinor = 10f;
            coordinates[index] = coordinate;
        }
        int encodedAction = action;
        if (action == MotionEvent.ACTION_POINTER_DOWN || action == MotionEvent.ACTION_POINTER_UP) {
            encodedAction |= actionIndex << MotionEvent.ACTION_POINTER_INDEX_SHIFT;
        }
        MotionEvent event = MotionEvent.obtain(downTime, eventTime, encodedAction,
                pointerIds.length, properties, coordinates, 0, 0, 1f, 1f, 0, 0,
                android.view.InputDevice.SOURCE_TOUCHSCREEN, 0);
        try {
            return surface.dispatchTouchEvent(event);
        } finally {
            event.recycle();
        }
    }

    private static void dispatchTouch(View surface, long downTime, long eventTime,
                                      int action, float x, float y) {
        MotionEvent event = MotionEvent.obtain(downTime, eventTime, action, x, y, 0);
        try {
            surface.dispatchTouchEvent(event);
        } finally {
            event.recycle();
        }
    }

    private static String surfaceInputValue(View surface) throws Exception {
        java.lang.reflect.Field valueField = surface.getClass().getDeclaredField("textInputValue");
        valueField.setAccessible(true);
        return (String) valueField.get(surface);
    }

    private static boolean surfaceTextInputActive(View surface) throws Exception {
        java.lang.reflect.Field editableField = surface.getClass().getDeclaredField("textInputEditable");
        editableField.setAccessible(true);
        return editableField.getBoolean(surface);
    }

    private static float animatedRedOpacity(View surface) throws Exception {
        Object displayList = surface.getClass().getMethod("getDisplayList").invoke(surface);
        return animatedRedOpacity(displayList, 1f);
    }

    private static float animatedRedOpacity(Object displayList, float inheritedAlpha) throws Exception {
        java.util.List<?> commands = (java.util.List<?>) displayList.getClass().getMethod("commands").invoke(displayList);
        for (Object command : commands) {
            Class<?> commandType = command.getClass();
            float commandAlpha = commandType.getField("alpha").getFloat(command);
            float alpha = inheritedAlpha * commandAlpha;
            Object operation = commandType.getField("operation").get(command);
            if ("RECT".equals(String.valueOf(operation)) && commandType.getField("color").getInt(command) == Color.RED
                    && commandType.getField("width").getFloat(command) >= 70f
                    && commandType.getField("height").getFloat(command) >= 70f) return alpha;
            Object nestedList = commandType.getField("imageCommands").get(command);
            if ("IMAGE".equals(String.valueOf(operation)) && nestedList != null) {
                float nested = animatedRedOpacity(nestedList, alpha);
                if (nested >= 0) return nested;
            }
        }
        return -1f;
    }

    private static long scrollFrameCount(Activity activity) throws Exception {
        java.lang.reflect.Field loaderField = activity.getClass().getDeclaredField("pageLoader");
        loaderField.setAccessible(true);
        Object loader = loaderField.get(activity);
        java.lang.reflect.Method countMethod = loader.getClass().getDeclaredMethod("scrollFrameCount");
        countMethod.setAccessible(true);
        return (Long) countMethod.invoke(loader);
    }

    private static String quickJsMemoryUsage(Activity activity) throws Exception {
        java.lang.reflect.Field loaderField = activity.getClass().getDeclaredField("pageLoader");
        loaderField.setAccessible(true);
        Object loader = loaderField.get(activity);
        java.lang.reflect.Method usageMethod = loader.getClass().getDeclaredMethod("memoryUsageForTesting");
        usageMethod.setAccessible(true);
        return (String) usageMethod.invoke(loader);
    }
}
