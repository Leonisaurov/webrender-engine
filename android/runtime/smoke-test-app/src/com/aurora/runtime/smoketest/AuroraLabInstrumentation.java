package com.aurora.runtime.smoketest;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityNodeInfo;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.EditText;
import android.widget.Spinner;
import android.widget.TextView;

import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Drives the installed native shell from its overflow menu, not the engine in isolation. */
public final class AuroraLabInstrumentation extends Instrumentation {
    private static final String PACKAGE = "dev.aurora.browser";
    @Override public void onCreate(Bundle arguments) { super.onCreate(arguments); start(); }

    @Override public void onStart() {
        Bundle result = new Bundle();
        Activity main = null, lab = null, comparison = null;
        int resultCode = Activity.RESULT_OK;
        try {
            main = startActivitySync(new Intent().setClassName(PACKAGE, PACKAGE + ".MainActivity")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            require(view(main, "Web address", EditText.class) != null, "Missing existing address input");
            require(view(main, "Load the HTTP or HTTPS address with Aurora", Button.class) != null, "Missing existing Load");
            lab = openMenu(main, "Lua Playground", PACKAGE + ".LabActivity");
            require(findType(lab.getWindow().getDecorView(), WebView.class) == null, "Playground must not embed a WebView");
            Spinner examples = view(lab, "Lua examples", Spinner.class);
            View surface = view(lab, "Aurora native renderer", View.class);
            require(surface != null && surface.getClass().getName().equals(PACKAGE + ".AuroraSurfaceView"), "Missing native surface");
            require(examples != null && examples.getCount() >= 8, "Missing shared examples or custom slot");
            Button initialExpand = view(lab, "Expand preview", Button.class);
            require(initialExpand != null, "Missing full preview toggle");
            runOnMainSync(initialExpand::performClick);
            waitForIdleSync();
            choose(examples, "Grimorio de runas");
            waitForSurface(surface, "El grimorio est", 25);
            // Fresh native public catalog, including the full game sources.
            for (String[] pair : new String[][] {
                    {"Contador interactivo", "Contador Lua"},
                    {"Tarjetas CSS Grid", "Constelaciones"},
                    {"Clavópolis", "Clavópolis"},
                    {"Pollito al rescate", "Pollito al rescate"},
                    {"Sunny Cluck", "Sunny Cluck"},
                    {"Buscaminas", "Buscaminas"},
            }) {
                choose(examples, pair[0]);
                waitForSurface(surface, pair[1], 25);
            }
            result.putString("catalog", "AURORA_ANDROID_CATALOG_RENDER_OK 7 native examples");

            choose(examples, "Mi código");
            Button showEditor = view(lab, "Show editor", Button.class);
            require(showEditor != null, "Missing editor toggle");
            runOnMainSync(showEditor::performClick);
            waitForIdleSync();
            EditText html = view(lab, "HTML editor", EditText.class);
            EditText css = view(lab, "CSS editor", EditText.class);
            EditText lua = view(lab, "Lua editor", EditText.class);
            Button execute = view(lab, "Run Lua example", Button.class);
            require(html != null && css != null && lua != null && execute != null, "Missing native editors");
            String storageKey = "aurora-lab-native-smoke-" + SystemClock.uptimeMillis();
            runOnMainSync(() -> {
                html.setText("<div id='result'>PENDING</div><button id='hit'>Tap</button>"
                        + "<div id='js-probe'>JS_BLOCKED</div>"
                        + "<script>document.getElementById('js-probe').textContent='JAVASCRIPT_LEAK';</script>");
                css.setText("body{margin:0;padding:0}#result{font:16px sans-serif;height:32px}"
                        + "button{position:absolute;top:40px;left:0;width:100px;height:48px}#js-probe{position:absolute;top:100px;left:0}");
                lua.setText("local el=document:getElementById('result')\nlocal storage=window.localStorage\n"
                        + "if storage:getItem('" + storageKey + "')=='saved' then el.textContent='LUA_RESTORED' "
                        + "else el.textContent='LUA_READY'; storage:setItem('" + storageKey + "','saved') end\n"
                        + "document:getElementById('hit'):addEventListener('click',function() "
                        + "el.textContent='LUA_CLICK';setTimeout(function() el.textContent='LUA_TIMER' end,100) end)");
                execute.performClick();
            });
            waitForSurface(surface, "LUA_READY", 25);
            waitForSurface(surface, "JS_BLOCKED", 10);
            require(!surfaceText(surface).contains("JAVASCRIPT_LEAK"), "Guest JavaScript executed in Lua-only lab");
            Button expand = view(lab, "Expand preview", Button.class);
            require(expand != null, "Missing full preview toggle");
            runOnMainSync(expand::performClick);
            waitForIdleSync();
            final float[] density = {1f};
            runOnMainSync(() -> density[0] = surface.getResources().getDisplayMetrics().density);
            final long downTime = SystemClock.uptimeMillis();
            runOnMainSync(() -> {
                MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN,
                        40 * density[0], 60 * density[0], 0);
                MotionEvent up = MotionEvent.obtain(downTime, downTime + 20, MotionEvent.ACTION_UP,
                        40 * density[0], 60 * density[0], 0);
                try { surface.dispatchTouchEvent(down); surface.dispatchTouchEvent(up); }
                finally { down.recycle(); up.recycle(); }
            });
            waitForSurface(surface, "LUA_TIMER", 15);
            require(!surfaceText(surface).contains("JAVASCRIPT_LEAK"), "Guest JavaScript ran");
            runOnMainSync(execute::performClick);
            waitForSurface(surface, "LUA_RESTORED", 20);
            result.putString("lua", "AURORA_ANDROID_LAB_LUA_OK native touch, DOM, timer, storage reload, JavaScript disabled");

            final Activity closeLab = lab;
            runOnMainSync(closeLab::finish);
            waitForIdleSync();
            lab = null;
            comparison = openMenu(main, "Comparison", PACKAGE + ".ComparisonActivity");
            View canvas = view(comparison, "Aurora native renderer", View.class);
            WebView web = view(comparison, "Android WebView reference", WebView.class);
            require(canvas != null && web != null, "Missing separate native and reference renderers");
            waitForSurface(canvas, "Aurora vs WebView", 25);
            final String[] ref = {null};
            long deadline = SystemClock.uptimeMillis() + 15000;
            while (SystemClock.uptimeMillis() < deadline) {
                CountDownLatch callback = new CountDownLatch(1);
                runOnMainSync(() -> web.evaluateJavascript(
                        "document.querySelector('h1')?.textContent ?? ''", value -> { ref[0] = value; callback.countDown(); }));
                callback.await(2, TimeUnit.SECONDS);
                if (ref[0] != null && ref[0].contains("Aurora vs WebView")) break;
                SystemClock.sleep(100);
            }
            require(ref[0] != null && ref[0].contains("Aurora vs WebView"), "WebView reference did not render identical local fixture");
            result.putString("comparison", "AURORA_ANDROID_COMPARISON_OK native Canvas and independent WebView fixture");
            result.putString("result", "AURORA_ANDROID_LAB_INSTRUMENTATION_OK");
        } catch (Throwable error) {
            result.putString("failure", android.util.Log.getStackTraceString(error));
            resultCode = Activity.RESULT_CANCELED;
        } finally {
            final Activity closeComparison = comparison, closeLab = lab, closeMain = main;
            runOnMainSync(() -> {
                if (closeComparison != null) closeComparison.finish();
                if (closeLab != null) closeLab.finish();
                if (closeMain != null) closeMain.finish();
            });
        }
        finish(resultCode, result);
    }

    private Activity openMenu(Activity main, String label, String className) {
        Button menu = view(main, "Aurora screens", Button.class);
        require(menu != null, "Missing overflow menu");
        ActivityMonitor monitor = addMonitor(className, null, false);
        runOnMainSync(menu::performClick);
        long deadline = SystemClock.uptimeMillis() + 10000;
        boolean clicked = false;
        while (!clicked && SystemClock.uptimeMillis() < deadline) {
            AccessibilityNodeInfo root = getUiAutomation().getRootInActiveWindow();
            if (root != null) {
                List<AccessibilityNodeInfo> choices = root.findAccessibilityNodeInfosByText(label);
                for (AccessibilityNodeInfo choice : choices) {
                    if (choice.getText() != null && label.contentEquals(choice.getText())) {
                        AccessibilityNodeInfo node = choice;
                        while (node != null && !node.isClickable()) node = node.getParent();
                        if (node != null) clicked = node.performAction(AccessibilityNodeInfo.ACTION_CLICK);
                        if (clicked) break;
                    }
                }
            }
            if (!clicked) SystemClock.sleep(100);
        }
        require(clicked, "Could not activate menu item " + label);
        Activity activity = waitForMonitorWithTimeout(monitor, 15000);
        removeMonitor(monitor);
        require(activity != null, "Menu did not open " + className);
        return activity;
    }

    private void choose(Spinner spinner, String title) {
        int position = -1;
        for (int i = 0; i < spinner.getCount(); i++)
            if (spinner.getItemAtPosition(i).toString().startsWith(title)) { position = i; break; }
        require(position >= 0, "Missing example " + title);
        final int index = position;
        runOnMainSync(() -> spinner.setSelection(index));
        waitForIdleSync();
    }
    private void waitForSurface(View surface, String marker, int seconds) throws Exception {
        long deadline = SystemClock.uptimeMillis() + seconds * 1000L;
        String text = "";
        while (SystemClock.uptimeMillis() < deadline) {
            text = surfaceText(surface);
            if (text.contains(marker)) return;
            SystemClock.sleep(75);
        }
        throw new AssertionError("Native surface missing " + marker + " (last text " + text.substring(0, Math.min(700, text.length())) + ")");
    }
    private String surfaceText(View surface) throws Exception {
        final String[] result = {""};
        runOnMainSync(() -> {
            try {
                Object list = surface.getClass().getMethod("getDisplayList").invoke(surface);
                StringBuilder text = new StringBuilder();
                if (list != null) {
                    for (Object command : (Iterable<?>) list.getClass().getMethod("commands").invoke(list)) {
                        Object part = command.getClass().getField("text").get(command);
                        if (part != null) text.append(part).append(' ');
                    }
                }
                result[0] = text.toString().replaceAll("\\s+", " ").trim();
            } catch (ReflectiveOperationException error) { throw new RuntimeException(error); }
        });
        return result[0];
    }
    private <T extends View> T view(Activity activity, String description, Class<T> type) {
        return find(activity.getWindow().getDecorView(), description, type);
    }
    private static <T extends View> T find(View tree, String description, Class<T> type) {
        if (type.isInstance(tree) && description.contentEquals(tree.getContentDescription() == null ? "" : tree.getContentDescription()))
            return type.cast(tree);
        if (tree instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) tree;
            for (int i = 0; i < group.getChildCount(); i++) {
                T found = find(group.getChildAt(i), description, type);
                if (found != null) return found;
            }
        }
        return null;
    }
    private static <T extends View> T findType(View tree, Class<T> type) {
        if (type.isInstance(tree)) return type.cast(tree);
        if (tree instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) tree;
            for (int i = 0; i < group.getChildCount(); i++) {
                T found = findType(group.getChildAt(i), type); if (found != null) return found;
            }
        }
        return null;
    }
    private static void require(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
