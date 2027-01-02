package com.aurora.runtime.smoketest;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.os.Debug;
import android.os.SystemClock;
import android.util.Log;

import com.aurora.runtime.NativeQuickJsRuntime;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** Test-only matched guest workload using the pinned Android production native runtime. */
public final class RuntimeBenchmarkInstrumentation extends Instrumentation {
    private static final String TAG = "AuroraRuntimeBench";
    private static final int PAIRS = 20;
    private final List<Double> jsCold = new ArrayList<>(), luaCold = new ArrayList<>();
    private final List<Double> jsWarm = new ArrayList<>(), luaWarm = new ArrayList<>();
    private final List<Long> jsPssKb = new ArrayList<>(), luaPssKb = new ArrayList<>();
    private final List<String> quickJsMemory = new ArrayList<>();
    private final List<Double> luaHeapKiB = new ArrayList<>();

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        start();
    }

    @Override public void onStart() {
        super.onStart();
        Bundle result = new Bundle();
        int code = Activity.RESULT_CANCELED;
        try {
            NativeQuickJsRuntime.setLocalStorageContext(getTargetContext());
            Activity owner = startActivitySync(new Intent().setClassName("dev.aurora.browser", "dev.aurora.browser.MainActivity")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            if (owner == null) throw new AssertionError("The production Aurora Activity did not start");

            for (int pair = 0; pair < PAIRS; pair++) {
                String first = pair % 2 == 0 ? "QuickJS-NG guest" : "Lua 5.4.9 C guest";
                String second = pair % 2 == 0 ? "Lua 5.4.9 C guest" : "QuickJS-NG guest";
                for (String language : new String[]{first, second}) {
                    Sample sample = runLanguage(language, pair);
                    if (language.startsWith("QuickJS")) {
                        jsCold.add(sample.coldMs); jsWarm.add(sample.warmMs); quickJsMemory.add(sample.nativeMemory); jsPssKb.add(sample.pssKb);
                    } else {
                        luaCold.add(sample.coldMs); luaWarm.add(sample.warmMs); luaHeapKiB.add(sample.luaHeapKiB); luaPssKb.add(sample.pssKb);
                    }
                }
                Log.i(TAG, "PAIR=" + pair + " ORDER=" + first + "," + second);
            }
            JSONObject raw = new JSONObject()
                    .put("schema", "aurora-android-runtime-only-v1")
                    .put("androidSource", "d1d0a2264bb9fedf81c98b17ad44050c89ba2a18")
                    .put("platform", "API 35 hosted emulator; production NativeQuickJsRuntime and Activity")
                    .put("quickjs", "QuickJS-NG JNI 6ec23107805f2bec02cd06d70eceee037c6095b9")
                    .put("lua", "official Lua 5.4.9 C native host")
                    .put("viewport", new JSONObject().put("width", 320).put("height", 480))
                    .put("pairs", PAIRS).put("warmupsPerSample", 3)
                    .put("workloads", new JSONArray().put("numeric loop 50000").put("string concatenation 5000")
                            .put("table/object allocation 12000").put("modulo loop 25000")
                            .put("string allocation 4000").put("repeated calls 5000"))
                    .put("coldGuestBootstrapMs", new JSONObject().put("QuickJS-NG", jsonArray(jsCold)).put("Lua-5.4.9", jsonArray(luaCold)))
                    .put("warmSixWorkloadsMs", new JSONObject().put("QuickJS-NG", jsonArray(jsWarm)).put("Lua-5.4.9", jsonArray(luaWarm)))
                    .put("summary", new JSONObject().put("QuickJS-NG", summary(jsCold, jsWarm))
                            .put("Lua-5.4.9", summary(luaCold, luaWarm)))
                    .put("memory", new JSONObject().put("pssKbAfterEachLanguageRun", new JSONObject()
                                    .put("QuickJS-NG", jsonArray(jsPssKb)).put("Lua-5.4.9", jsonArray(luaPssKb)))
                            .put("quickjsNativeAllocatorRaw", jsonArray(quickJsMemory))
                            .put("luaGuestHeapKiBFromCollectgarbageCount", jsonArray(luaHeapKiB))
                            .put("caveat", "PSS is whole-process and allocator APIs differ; do not treat allocator values as equivalent."));
            String encoded = raw.toString();
            result.putString("benchmark", encoded);
            Log.i(TAG, "AURORA_ANDROID_RUNTIME_BENCHMARK_JSON=" + encoded);
            code = Activity.RESULT_OK;
        } catch (Throwable failure) {
            result.putString("failure", Log.getStackTraceString(failure));
            Log.e(TAG, "AURORA_ANDROID_RUNTIME_BENCHMARK_FAILED", failure);
        }
        finish(code, result);
    }

    private Sample runLanguage(String language, int pair) throws Exception {
        boolean js = language.startsWith("QuickJS");
        String engine = readAsset("aurora-engine.js");
        try (NativeQuickJsRuntime runtime = new NativeQuickJsRuntime()) {
            runtime.setHostScheduler(new NativeQuickJsRuntime.HostScheduler() {
                public void requestFrame(int id) {}
                public void cancelFrame(int id) {}
                public void scheduleTimer(int id, long delay, boolean repeat) {}
                public void cancelTimer(int id) {}
            });
            runtime.evaluate(engine, "aurora-engine-benchmark.js", 30_000);
            long started = SystemClock.elapsedRealtimeNanos();
            String bootstrap = load(runtime, bootstrapHtml(js), js);
            double coldMs = (SystemClock.elapsedRealtimeNanos() - started) / 1_000_000.0;
            if (!bootstrap.contains("AURORA_GUEST_BOOTSTRAP_OK")) {
                throw new AssertionError(language + " guest bootstrap result missing for pair " + pair + ": " + bootstrap);
            }

            String output = load(runtime, benchmarkHtml(js), js);
            String marker = "AURORA_BENCH_JSON=";
            if (!output.contains(marker)) {
                String pageErrors = runtime.evaluate("JSON.stringify(AuroraAndroid.getPageErrors())", "runtime-benchmark-errors.js", 10_000);
                throw new AssertionError(language + " guest result missing for pair " + pair
                        + "; pageErrors=" + pageErrors + "; displayList=" + output);
            }
            JSONObject guest = extractGuestResult(output, marker, language, pair);
            if (!"ok".equals(guest.getString("result"))) throw new AssertionError(language + " guest results did not verify: " + guest);
            double warmMs = guest.getDouble("sampleMs");
            double luaHeap = guest.has("luaHeapKiB") ? guest.getDouble("luaHeapKiB") : Double.NaN;
            return new Sample(coldMs, warmMs, runtime.memoryUsage(), luaHeap, Debug.getPss());
        }
    }

    private String load(NativeQuickJsRuntime runtime, String html, boolean js) {
        return runtime.evaluateAwaitingPromise("AuroraAndroid.load(" + JSONObject.quote(html)
                + ",320,480,'https://aurora.local/runtime-benchmark.html'," + (js ? "false" : "true") + ")", "runtime-benchmark-load.js", 40_000);
    }

    private String bootstrapHtml(boolean js) {
        String script = js
                ? "document.getElementById('out').textContent='AURORA_GUEST_BOOTSTRAP_OK';"
                : "document:getElementById('out').textContent = 'AURORA_GUEST_BOOTSTRAP_OK'";
        return "<!doctype html><html><body><p id='out'></p><script" + (js ? "" : " type=\"text/lua\"") + ">" + script + "</script></body></html>";
    }

    private String benchmarkHtml(boolean js) {
        String[] sources = js ? jsSources() : luaSources();
        StringBuilder html = new StringBuilder("<!doctype html><html><body>");
        for (int i = 0; i < sources.length; i++) html.append("<p id='out").append(i).append("'></p>");
        for (int i = 0; i < sources.length; i++) {
            for (int round = 0; round < 4; round++) {
                html.append("<script").append(js ? "" : " type=\"text/lua\"").append(">")
                        .append(sources[i]).append("</script>");
            }
        }
        return html.append("</body></html>").toString();
    }

    private String[] jsSources() {
        return new String[]{
          "(()=>{const run=()=>{let n=0;for(let i=1;i<=50000;i++)n+=i;if(n!==1250025000)throw Error('numeric')};const t=performance.now();run();document.getElementById('out0').textContent='AURORA_BENCH_JSON='+JSON.stringify({workload:0,result:'ok',sampleMs:performance.now()-t})})()",
          "(()=>{const run=()=>{const s=[];for(let i=0;i<5000;i++)s.push('aurora/');if(s.join('').length!==35000)throw Error('strings')};const t=performance.now();run();document.getElementById('out1').textContent='AURORA_BENCH_JSON='+JSON.stringify({workload:1,result:'ok',sampleMs:performance.now()-t})})()",
          "(()=>{const run=()=>{const o=[];let t=0;for(let i=1;i<=12000;i++){o.push({v:i});t+=o[i-1].v}if(t!==72006000)throw Error('objects')};const t=performance.now();run();document.getElementById('out2').textContent='AURORA_BENCH_JSON='+JSON.stringify({workload:2,result:'ok',sampleMs:performance.now()-t})})()",
          "(()=>{const run=()=>{let m=0;for(let i=1;i<=25000;i++)m+=i%97;if(m!==1199148)throw Error('modulo')};const t=performance.now();run();document.getElementById('out3').textContent='AURORA_BENCH_JSON='+JSON.stringify({workload:3,result:'ok',sampleMs:performance.now()-t})})()",
          "(()=>{const run=()=>{const a=[];for(let i=0;i<4000;i++)a.push('x'.repeat(32));if(a.join('').length!==128000)throw Error('allocations')};const t=performance.now();run();document.getElementById('out4').textContent='AURORA_BENCH_JSON='+JSON.stringify({workload:4,result:'ok',sampleMs:performance.now()-t})})()",
          "(()=>{const run=()=>{globalThis.bench_f=x=>x+1;let f=0;for(let i=0;i<5000;i++)f+=bench_f(i);if(f!==12502500)throw Error('calls')};const t=performance.now();run();document.getElementById('out5').textContent='AURORA_BENCH_JSON='+JSON.stringify({workload:5,result:'ok',sampleMs:performance.now()-t})})()"
        };
    }

    private String[] luaSources() {
        return new String[]{
          "local function run() local n=0;for i=1,50000 do n=n+i end;assert(n==1250025000,'numeric') end;local t=window.performance:now();run();document:getElementById('out0').textContent='AURORA_BENCH_JSON={\"workload\":0,\"result\":\"ok\",\"sampleMs\":'..tostring(window.performance:now()-t)..',\"luaHeapKiB\":'..tostring(collectgarbage('count'))..'}'",
          "local function run() local s={};for i=1,5000 do s[i]='aurora/' end;assert(#table.concat(s)==35000,'strings') end;local t=window.performance:now();run();document:getElementById('out1').textContent='AURORA_BENCH_JSON={\"workload\":1,\"result\":\"ok\",\"sampleMs\":'..tostring(window.performance:now()-t)..',\"luaHeapKiB\":'..tostring(collectgarbage('count'))..'}'",
          "local function run() local o={};local t=0;for i=1,12000 do o[i]={v=i};t=t+o[i].v end;assert(t==72006000,'objects') end;local t=window.performance:now();run();document:getElementById('out2').textContent='AURORA_BENCH_JSON={\"workload\":2,\"result\":\"ok\",\"sampleMs\":'..tostring(window.performance:now()-t)..',\"luaHeapKiB\":'..tostring(collectgarbage('count'))..'}'",
          "local function run() local m=0;for i=1,25000 do m=m+(i%97) end;assert(m==1199148,'modulo') end;local t=window.performance:now();run();document:getElementById('out3').textContent='AURORA_BENCH_JSON={\"workload\":3,\"result\":\"ok\",\"sampleMs\":'..tostring(window.performance:now()-t)..',\"luaHeapKiB\":'..tostring(collectgarbage('count'))..'}'",
          "local function run() local a={};for i=1,4000 do a[i]=string.rep('x',32) end;assert(#table.concat(a)==128000,'allocations') end;local t=window.performance:now();run();document:getElementById('out4').textContent='AURORA_BENCH_JSON={\"workload\":4,\"result\":\"ok\",\"sampleMs\":'..tostring(window.performance:now()-t)..',\"luaHeapKiB\":'..tostring(collectgarbage('count'))..'}'",
          "local function run() function bench_f(x)return x+1 end;local f=0;for i=0,4999 do f=f+bench_f(i) end;assert(f==12502500,'calls') end;local t=window.performance:now();run();document:getElementById('out5').textContent='AURORA_BENCH_JSON={\"workload\":5,\"result\":\"ok\",\"sampleMs\":'..tostring(window.performance:now()-t)..',\"luaHeapKiB\":'..tostring(collectgarbage('count'))..'}'"
        };
    }

    private String readAsset(String name) throws Exception {
        try (InputStream input = getTargetContext().getAssets().open(name); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192]; int count;
            while ((count = input.read(buffer)) >= 0) output.write(buffer, 0, count);
            return output.toString(StandardCharsets.UTF_8.name());
        }
    }

    private static JSONArray jsonArray(List<?> values) throws Exception {
        JSONArray result = new JSONArray(); for (Object value : values) result.put(value); return result;
    }

    private static JSONObject summary(List<Double> cold, List<Double> warm) throws Exception {
        return new JSONObject().put("coldGuestBootstrapMedianMs", median(cold)).put("coldGuestBootstrapP95Ms", p95(cold))
                .put("warmSixWorkloadsMedianMs", median(warm)).put("warmSixWorkloadsP95Ms", p95(warm));
    }

    private static double median(List<Double> values) {
        List<Double> sorted = new ArrayList<>(values); java.util.Collections.sort(sorted);
        int middle = sorted.size() / 2;
        return sorted.size() % 2 == 1 ? sorted.get(middle) : (sorted.get(middle - 1) + sorted.get(middle)) / 2.0;
    }

    private static double p95(List<Double> values) {
        List<Double> sorted = new ArrayList<>(values); java.util.Collections.sort(sorted);
        return sorted.get((int) Math.ceil(sorted.size() * 0.95) - 1);
    }

    private static JSONObject extractGuestResult(String displayList, String marker, String language, int pair) throws Exception {
        JSONArray commands = new JSONArray(displayList);
        double totalMs = 0; double heapKiB = Double.NaN; boolean[] seen = new boolean[6]; int count = 0;
        for (int index = 0; index < commands.length(); index++) {
            JSONObject command = commands.optJSONObject(index);
            if (command == null || !"text".equals(command.optString("op"))) continue;
            String text = command.optString("text"); int begin = text.indexOf(marker);
            if (begin < 0) continue;
            JSONObject guest = new JSONObject(text.substring(begin + marker.length()).trim());
            int workload = guest.getInt("workload");
            if (workload < 0 || workload >= seen.length || seen[workload]) throw new AssertionError(language + " duplicate/invalid workload " + workload);
            seen[workload] = true; count++; totalMs += guest.getDouble("sampleMs");
            if (guest.has("luaHeapKiB")) heapKiB = guest.getDouble("luaHeapKiB");
            if (!"ok".equals(guest.getString("result"))) throw new AssertionError(language + " result failed: " + guest);
        }
        if (count != 6) throw new AssertionError(language + " verified " + count + "/6 workload outputs for pair " + pair + ": " + displayList);
        JSONObject combined = new JSONObject().put("result", "ok").put("sampleMs", totalMs);
        if (!Double.isNaN(heapKiB)) combined.put("luaHeapKiB", heapKiB);
        return combined;
    }

    private static final class Sample {
        final double coldMs, warmMs, luaHeapKiB; final String nativeMemory; final long pssKb;
        Sample(double coldMs, double warmMs, String nativeMemory, double luaHeapKiB, long pssKb) {
            this.coldMs=coldMs; this.warmMs=warmMs; this.nativeMemory=nativeMemory; this.luaHeapKiB=luaHeapKiB; this.pssKb=pssKb;
        }
    }
}
