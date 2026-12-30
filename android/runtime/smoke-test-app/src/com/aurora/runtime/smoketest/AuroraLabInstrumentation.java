package com.aurora.runtime.smoketest;

import android.app.Activity;
import android.app.Instrumentation;
import android.graphics.Rect;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.InputDevice;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.EditText;
import android.widget.Spinner;
import android.widget.SeekBar;
import android.widget.ListPopupWindow;
import android.widget.ListView;
import android.widget.TextView;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Drives the installed native shell from its overflow menu, not the engine in isolation. */
public final class AuroraLabInstrumentation extends Instrumentation {
    private static final String PACKAGE = "dev.aurora.browser";
    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        phase("create");
        start();
    }
    private void phase(String name) {
        String marker = "AURORA_ANDROID_LAB_PHASE " + name;
        android.util.Log.i("AuroraLabSmoke", marker);
        Bundle status = new Bundle(); status.putString("phase", marker); sendStatus(0, status);
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        Activity main = null, lab = null, comparison = null;
        int resultCode = Activity.RESULT_OK;
        try {
            phase("start");
            phase("main-launch");
            main = startActivitySync(new Intent().setClassName(PACKAGE, PACKAGE + ".MainActivity")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            phase("main-started");
            require(view(main, "Web address", EditText.class) != null, "Missing existing address input");
            require(view(main, "Load the HTTP or HTTPS address with Aurora", Button.class) != null, "Missing existing Load");
            phase("devtools-main-open");
            tapOverflow(main,"DevTools",PACKAGE+".DevTools");
            checkDevToolsEntry(main);
            phase("devtools-main-ok");
            lab = openMenu(main, "Lua Playground", PACKAGE + ".LabActivity");
            phase("lab-opened");
            require(findType(lab.getWindow().getDecorView(), WebView.class) == null, "Playground must not embed a WebView");
            Spinner examples = view(lab, "Lua examples", Spinner.class);
            View surface = view(lab, "Aurora native renderer", View.class);
            require(surface != null && surface.getClass().getName().equals(PACKAGE + ".AuroraSurfaceView"), "Missing native surface");
            require(examples != null && examples.getCount() >= 8, "Missing shared examples or custom slot");
            Button initialExpand = view(lab, "Expand preview", Button.class);
            require(initialExpand != null, "Missing full preview toggle");
            runOnMainSync(initialExpand::performClick);
            waitForIdleSync();
            phase("catalog-choose:Grimorio de runas");
            choose(examples, "Grimorio de runas");
            waitForSurface(surface, "El grimorio est", 25);
            phase("catalog-rendered:Grimorio de runas");
            phase("devtools-playground-inspect");
            tapView(view(lab,"Open Aurora DevTools",Button.class));
            final Activity labActivity=lab;
            View toolsPanel = waitDevTools(labActivity);
            tapView(view(lab,"Inspect element visually",Button.class));
            waitForSurface(surface,"Invocar",15);
            tapRenderedText(surface,"Invocar");
            TextView selection=view(lab,"Inspector selection",TextView.class);
            require(selection!=null,"Inspector selection summary missing");
            waitForUi("Visual pick selected actual rune button", () ->
                    selection.isShown() && selection.getText().toString().contains("summon"));
            View tree=view(lab,"Element tree",ListView.class);
            waitForUi("Selected rune row revealed in element tree",() -> tree!=null&&tree.isShown()&&uiTextContains(tree,"summon"));
            waitForUi("Native inspector highlight box",()->hasInspectorHighlight(surface));
            tapView(view(lab,"DevTools Styles",Button.class));
            View styles=view(lab,"Element styles",View.class);
            waitForUi("Matched and computed rune styles",()->styles!=null&&styles.isShown()
                    &&uiTextContains(styles,"Reglas coincidentes")&&uiTextContains(styles,"background")
                    &&uiTextContains(styles,"Estilos calculados"));
            tapView(view(lab,"DevTools Console",Button.class));
            View console=view(lab,"Console entries",View.class);
            waitForUi("Actual Lua console message",()->console!=null&&console.isShown()&&uiTextContains(console,"Grimorio listo"));
            tapView(view(lab,"DevTools Elements",Button.class));
            tapView(view(lab,"Inspect element visually",Button.class)); // restore normal user input
            tapView(view(lab,"Close Aurora DevTools",Button.class));
            waitForUi("DevTools closed",()->!toolsPanel.isShown());
            waitForSurface(surface,"Invocaciones: 0",15); // inspection did not activate button
            phase("devtools-playground-ok");
            phase("builtin-rune-physical-tap");
            tapRenderedText(surface, "Invocar");
            waitForSurface(surface, "Luz de la luna", 15);
            waitForSurface(surface, "Invocaciones: 1", 15);
            phase("builtin-rune-click-ok");
            result.putString("builtinTouch", "AURORA_ANDROID_BUILTIN_RUNE_TOUCH_OK");
            // Fresh native public catalog, including the full game sources.
            for (String[] pair : new String[][] {
                    {"Contador interactivo", "Contador Lua"},
                    {"Tarjetas CSS Grid", "Constelaciones"},
                    {"Clavópolis", "Clavópolis"},
                    {"Pollito al rescate", "Pollito al rescate"},
                    {"Sunny Cluck", "Sunny Cluck"},
                    {"Buscaminas", "Buscaminas"},
            }) {
                phase("catalog-choose:" + pair[0]);
                choose(examples, pair[0]);
                waitForSurface(surface, pair[1], 25);
                phase("catalog-rendered:" + pair[0]);
            }
            result.putString("catalog", "AURORA_ANDROID_CATALOG_RENDER_OK 7 native examples");

            phase("custom-choose");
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
            phase("custom-submitted");
            waitForSurface(surface, "LUA_READY", 25);
            phase("custom-lua-ready");
            waitForSurface(surface, "JS_BLOCKED", 10);
            phase("custom-js-blocked");
            require(!surfaceText(surface).contains("JAVASCRIPT_LEAK"), "Guest JavaScript executed in Lua-only lab");
            Button expand = view(lab, "Expand preview", Button.class);
            require(expand != null, "Missing full preview toggle");
            runOnMainSync(expand::performClick);
            waitForIdleSync();
            final float[] hitPoint = {0f, 0f};
            runOnMainSync(() -> {
                float density = surface.getResources().getDisplayMetrics().density;
                int[] where = new int[2]; surface.getLocationOnScreen(where);
                hitPoint[0] = where[0] + 40 * density;
                hitPoint[1] = where[1] + 60 * density;
            });
            phase("custom-touch");
            touchScreen(hitPoint[0], hitPoint[1]);
            waitForSurface(surface, "LUA_TIMER", 15);
            phase("custom-timer-ok");
            require(!surfaceText(surface).contains("JAVASCRIPT_LEAK"), "Guest JavaScript ran");
            phase("custom-storage-reload");
            runOnMainSync(execute::performClick);
            waitForSurface(surface, "LUA_RESTORED", 20);
            phase("custom-storage-ok");
            result.putString("lua", "AURORA_ANDROID_LAB_LUA_OK native touch, DOM, timer, storage reload, JavaScript disabled");

            phase("lab-close");
            final Activity closeLab = lab;
            runOnMainSync(closeLab::finish);
            waitForIdleSync();
            lab = null;
            comparison = openMenu(main, "Comparison", PACKAGE + ".ComparisonActivity");
            phase("comparison-opened");
            View canvas = view(comparison, "Aurora native renderer", View.class);
            require(canvas != null, "Missing native comparison surface");
            waitForSurface(canvas, "Aurora vs WebView", 25);
            require(view(comparison, "Android WebView reference", WebView.class) == null,
                    "Aurora-only mode must not instantiate the reference");
            phase("comparison-aurora-only-ok");

            tapView(view(comparison, "Comparison mode Reference", Button.class));
            final Activity comparisonActivity = comparison;
            waitForUi("Reference-only mode", () -> {
                WebView ref = view(comparisonActivity, "Android WebView reference", WebView.class);
                return ref != null && ref.isShown() && !canvas.isShown();
            });
            WebView web = view(comparison, "Android WebView reference", WebView.class);
            final String[] refText = {null};
            long deadline = SystemClock.uptimeMillis() + 15000;
            while (SystemClock.uptimeMillis() < deadline) {
                CountDownLatch callback = new CountDownLatch(1);
                runOnMainSync(() -> web.evaluateJavascript(
                        "document.querySelector('h1')?.textContent ?? ''", value -> { refText[0] = value; callback.countDown(); }));
                callback.await(2, TimeUnit.SECONDS);
                if (refText[0] != null && refText[0].contains("Aurora vs WebView")) break;
                SystemClock.sleep(100);
            }
            require(refText[0] != null && refText[0].contains("Aurora vs WebView"), "WebView reference did not render identical local fixture");
            phase("comparison-reference-only-ok");

            tapView(view(comparison, "Comparison mode Side", Button.class));
            waitForUi("Equal, independent side panes", () ->
                    canvas.isShown() && web.isShown() && canvas.getWidth() == web.getWidth()
                    && canvas.getHeight() == web.getHeight()
                    && canvas.getWidth() > 0 && canvas.getHeight() > 0
                    && ((canvas.getRight() <= web.getLeft()) || (canvas.getBottom() <= web.getTop()))
                    && web.getClipBounds() == null);
            phase("comparison-side-ok");

            tapView(view(comparison, "Comparison mode Slider", Button.class));
            SeekBar split = view(comparison, "Separación Aurora y referencia", SeekBar.class);
            require(split != null, "Missing accessible native split slider");
            waitForUi("Wipe overlay equal viewports", () ->
                    canvas.isShown() && web.isShown() && split.isShown()
                    && canvas.getLeft() == web.getLeft() && canvas.getTop() == web.getTop()
                    && canvas.getWidth() == web.getWidth() && canvas.getHeight() == web.getHeight()
                    && web.getClipBounds() != null
                    && Math.abs(web.getClipBounds().left - web.getWidth() / 2) <= 2);
            final float[] sweep = new float[4];
            runOnMainSync(() -> {
                int[] where = new int[2]; web.getLocationOnScreen(where);
                sweep[0] = where[0] + web.getWidth() * 0.5f;
                sweep[1] = where[1] + web.getHeight() * 0.5f;
                sweep[2] = where[0] + web.getWidth() * 0.73f;
                sweep[3] = sweep[1];
            });
            dragScreen(sweep[0], sweep[1], sweep[2], sweep[3]);
            waitForUi("Wipe divider physical drag", () -> split.getProgress() >= 70 && split.getProgress() <= 76
                    && web.getClipBounds() != null
                    && Math.abs(web.getClipBounds().left - web.getWidth() * split.getProgress() / 100f) <= 2);
            runOnMainSync(() -> split.setProgress(25));
            waitForUi("Accessible slider changes wipe", () -> web.getClipBounds() != null
                    && Math.abs(web.getClipBounds().left - web.getWidth() * 0.25f) <= 2);
            phase("comparison-divider-ok");

            tapView(view(comparison, "Comparison mode Aurora", Button.class));
            waitForUi("Return to Aurora mode", () ->
                    canvas.isShown() && !split.isShown() && view(comparisonActivity,
                            "Android WebView reference", WebView.class) == null);
            waitForSurface(canvas, "Aurora vs WebView", 25);
            phase("comparison-modes-ok");
            phase("devtools-comparison-open");
            tapView(view(comparison,"Open Aurora DevTools",Button.class));
            checkDevToolsEntry(comparison);
            phase("devtools-comparison-ok");
            result.putString("devtools","AURORA_ANDROID_DEVTOOLS_OK main/playground/comparison, actual visual pick, styles, console, no guest click");
            result.putString("modes", "AURORA_ANDROID_COMPARISON_MODES_OK Aurora/reference/split/wipe and physical divider drag");
            result.putString("comparison", "AURORA_ANDROID_COMPARISON_OK native Canvas and independent WebView fixture");
            result.putString("result", "AURORA_ANDROID_LAB_INSTRUMENTATION_OK");
        } catch (Throwable error) {
            phase("failed:" + error.getClass().getSimpleName() + ":" + error.getMessage());
            result.putString("failure", android.util.Log.getStackTraceString(error));
            resultCode = Activity.RESULT_CANCELED;
        } finally {
            phase("cleanup");
            final Activity closeComparison = comparison, closeLab = lab, closeMain = main;
            runOnMainSync(() -> {
                if (closeComparison != null) closeComparison.finish();
                if (closeLab != null) closeLab.finish();
                if (closeMain != null) closeMain.finish();
            });
        }
        phase("finish:" + resultCode);
        finish(resultCode, result);
    }

    private Activity openMenu(Activity main, String label, String className) throws Exception {
        ActivityMonitor monitor=addMonitor(className,null,false);
        tapOverflow(main,label,className);
        Activity activity=waitForMonitorWithTimeout(monitor,15000);
        removeMonitor(monitor);
        if(activity==null)menuFailure(className,"Menu did not open "+className);
        phase("overflow-activity:"+className);
        return activity;
    }

    private void tapOverflow(Activity main,String label,String className) throws Exception {
        phase("overflow-wait:" + label);
        Button menu = view(main, "Aurora screens", Button.class);
        require(menu != null, "Missing overflow menu");
        long deadline = SystemClock.uptimeMillis() + 15000;
        Rect anchor = new Rect();
        while (SystemClock.uptimeMillis() < deadline) {
            runOnMainSync(() -> {
                if (menu.hasWindowFocus()) setScreenBounds(menu, anchor);
            });
            if (!anchor.isEmpty()) break;
            SystemClock.sleep(75);
        }
        if (anchor.isEmpty()) menuFailure(className, "Overflow anchor never became attached, visible and focused");
        phase("overflow-touch:" + label + ":" + anchor);
        touchScreen(anchor.centerX(), anchor.centerY());

        // The app owns a standard anchored ListPopupWindow. Observe the actual
        // displayed list and row; do not call the click handler or launch an Activity
        // directly. This avoids a global accessibility-service reconnection.
        java.lang.reflect.Field popupField = main.getClass().getDeclaredField("screenMenu");
        popupField.setAccessible(true);
        Rect item = new Rect(), previous = new Rect();
        final String[] diagnostic = { "Popup not shown" };
        int stableSamples = 0;
        deadline = SystemClock.uptimeMillis() + 15000;
        while (SystemClock.uptimeMillis() < deadline) {
            runOnMainSync(() -> {
                item.setEmpty();
                try {
                    ListPopupWindow popup = (ListPopupWindow) popupField.get(main);
                    if (popup == null || !popup.isShowing()) return;
                    ListView list = popup.getListView();
                    if (list == null) { diagnostic[0] = "Popup shown with no list"; return; }
                    diagnostic[0] = "Popup shown: " + list.getCount() + " items, "
                            + list.getChildCount() + " visible rows; " + describeBounds(list);
                    // Android first posts the PopupWindow's view traversal and
                    // then registers its input window. A row can have dimensions
                    // while the old Activity still owns input focus.
                    if (!list.isAttachedToWindow() || !list.isShown() || !list.hasWindowFocus()
                            || list.isLayoutRequested()) return;
                    for (int i = 0; i < list.getCount(); i++) {
                        if (!label.equals(String.valueOf(list.getItemAtPosition(i)))) continue;
                        int rowIndex = i - list.getFirstVisiblePosition();
                        if (rowIndex < 0 || rowIndex >= list.getChildCount()) continue;
                        View row = list.getChildAt(rowIndex);
                        if (row instanceof TextView && label.contentEquals(((TextView) row).getText())) {
                            diagnostic[0] += "; row " + describeBounds(row);
                            if (row.hasWindowFocus() && !row.isLayoutRequested()) setScreenBounds(row, item);
                        }
                    }
                } catch (ReflectiveOperationException error) { throw new RuntimeException(error); }
            });
            if (!item.isEmpty()) {
                stableSamples = item.equals(previous) ? stableSamples + 1 : 1;
                previous.set(item);
                if (stableSamples >= 3) break;
            } else { stableSamples = 0; previous.setEmpty(); }
            SystemClock.sleep(100);
        }
        if (item.isEmpty() || stableSamples < 3) {
            menuFailure(className, "Focused popup row did not stabilize: " + diagnostic[0]);
        }
        phase("overflow-popup-ready:" + className + ":" + item + ":" + diagnostic[0]);
        // Allow the host diagnostics watcher to capture the real popup window
        // before sending input, without reconnecting a global UiAutomation service.
        SystemClock.sleep(1500);
        phase("overflow-item-touch:" + label + ":" + item + ":" + diagnostic[0]);
        touchScreen(item.centerX(), item.centerY());
    }

    private void menuFailure(String className, String reason) {
        phase("overflow-failure:" + className + ":" + reason);
        // The host captures the still-visible Android screen at this phase.
        SystemClock.sleep(2000);
        throw new AssertionError(reason);
    }

    private static String describeBounds(View view) {
        Rect bounds = new Rect(); setScreenBounds(view, bounds);
        int[] global = new int[2], window = new int[2];
        view.getLocationOnScreen(global); view.getLocationInWindow(window);
        Rect frame = new Rect(); view.getWindowVisibleDisplayFrame(frame);
        return view.getClass().getSimpleName() + " screen=" + global[0] + "," + global[1]
                + " window=" + window[0] + "," + window[1] + " bounds=" + bounds
                + " displayFrame=" + frame + " attached=" + view.isAttachedToWindow()
                + " shown=" + view.isShown() + " focus=" + view.hasWindowFocus()
                + " layoutRequested=" + view.isLayoutRequested();
    }

    private static void setScreenBounds(View view, Rect bounds) {
        bounds.setEmpty();
        if (view == null || !view.isShown() || !view.isAttachedToWindow()
                || view.getWidth() <= 0 || view.getHeight() <= 0) return;
        Rect localVisible = new Rect();
        if (!view.getLocalVisibleRect(localVisible)) return;
        int[] location = new int[2]; view.getLocationOnScreen(location);
        // Convert the visible local rectangle into true physical screen pixels.
        // getGlobalVisibleRect alone is relative to the popup view root.
        bounds.set(localVisible);
        bounds.offset(location[0], location[1]);
    }

    private void touchScreen(float x, float y) {
        long downTime = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, x, y, 0);
        try {
            down.setSource(InputDevice.SOURCE_TOUCHSCREEN);
            sendPointerSync(down);
        } finally { down.recycle(); }
        SystemClock.sleep(40);
        MotionEvent up = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), MotionEvent.ACTION_UP, x, y, 0);
        try {
            up.setSource(InputDevice.SOURCE_TOUCHSCREEN);
            sendPointerSync(up);
        } finally { up.recycle(); }
    }

    private interface UiCheck { boolean ready(); }

    private void waitForUi(String description, UiCheck condition) {
        long deadline = SystemClock.uptimeMillis() + 10000;
        final boolean[] ok = {false};
        while (SystemClock.uptimeMillis() < deadline) {
            runOnMainSync(() -> ok[0] = condition.ready());
            if (ok[0]) return;
            SystemClock.sleep(75);
        }
        throw new AssertionError(description);
    }

    private void tapView(View view) {
        require(view != null, "Missing native comparison control");
        Rect bounds = new Rect();
        runOnMainSync(() -> setScreenBounds(view, bounds));
        require(!bounds.isEmpty(), "Native comparison control has no screen bounds");
        touchScreen(bounds.centerX(), bounds.centerY());
    }

    private void dragScreen(float x0, float y0, float x1, float y1) {
        long downTime = SystemClock.uptimeMillis();
        for (int i = 0; i <= 5; i++) {
            int action = i == 0 ? MotionEvent.ACTION_DOWN : i == 5 ? MotionEvent.ACTION_UP : MotionEvent.ACTION_MOVE;
            float t = i / 5f;
            MotionEvent event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action,
                    x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 0);
            try {
                event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
                sendPointerSync(event);
            } finally { event.recycle(); }
            SystemClock.sleep(30);
        }
    }

    /** Tap a real native screen location derived from the actual Canvas text, not a hardcoded viewport. */
    private void tapRenderedText(View surface, String marker) {
        final float[] hit = {Float.NaN, Float.NaN};
        runOnMainSync(() -> {
            try {
                Object list = surface.getClass().getMethod("getDisplayList").invoke(surface);
                if (list == null) return;
                for (Object command : (Iterable<?>) list.getClass().getMethod("commands").invoke(list)) {
                    Class<?> c = command.getClass();
                    String text = (String) c.getField("text").get(command);
                    if (text == null || !text.contains(marker)) continue;
                    float x = c.getField("x").getFloat(command), y = c.getField("y").getFloat(command);
                    float font = c.getField("fontSize").getFloat(command);
                    String baseline = String.valueOf(c.getField("baseline").get(command));
                    String align = String.valueOf(c.getField("align").get(command));
                    if ("LEFT".equals(align)) x += font * 0.5f;
                    else if ("RIGHT".equals(align)) x -= font * 0.5f;
                    if ("top".equals(baseline) || "hanging".equals(baseline)) y += font * 0.5f;
                    else if (!"middle".equals(baseline)) y -= font * 0.35f;
                    float[] matrix = (float[]) c.getField("transform").get(command);
                    float mappedX = matrix[0] * x + matrix[2] * y + matrix[4];
                    float mappedY = matrix[1] * x + matrix[3] * y + matrix[5];
                    float density = surface.getResources().getDisplayMetrics().density;
                    int[] where = new int[2]; surface.getLocationOnScreen(where);
                    if (mappedX * density <= 0 || mappedX * density >= surface.getWidth()
                            || mappedY * density <= 0 || mappedY * density >= surface.getHeight()) continue;
                    hit[0] = where[0] + mappedX * density; hit[1] = where[1] + mappedY * density;
                    break;
                }
            } catch (ReflectiveOperationException error) { throw new RuntimeException(error); }
        });
        require(Float.isFinite(hit[0]) && Float.isFinite(hit[1]), "No visible rendered button text: " + marker);
        phase("native-rendered-text-tap:" + marker + ":" + hit[0] + "," + hit[1]);
        touchScreen(hit[0], hit[1]);
    }

    private View waitDevTools(Activity owner) {
        waitForUi("Native DevTools panel opened",()->{
            View panel=view(owner,"Aurora native DevTools",View.class);
            View tree=view(owner,"Element tree",ListView.class);
            return panel!=null&&panel.isShown()&&tree!=null&&uiTextContains(tree,"html");
        });
        return view(owner,"Aurora native DevTools",View.class);
    }

    private void checkDevToolsEntry(Activity owner) {
        View panel=waitDevTools(owner);
        require(findType(panel,WebView.class)==null,"DevTools must be native, not WebView");
        tapView(view(owner,"Close Aurora DevTools",Button.class));
        waitForUi("Native DevTools panel closed",()->!panel.isShown());
    }

    private static boolean uiTextContains(View tree,String marker) {
        if(tree==null)return false;
        if(tree instanceof TextView&&((TextView)tree).getText().toString().contains(marker))return true;
        if(tree.getContentDescription()!=null&&tree.getContentDescription().toString().contains(marker))return true;
        if(tree instanceof ViewGroup) {
            ViewGroup group=(ViewGroup)tree;
            for(int i=0;i<group.getChildCount();i++)if(uiTextContains(group.getChildAt(i),marker))return true;
        }
        return false;
    }

    private static boolean hasInspectorHighlight(View surface) {
        try {
            java.lang.reflect.Field field=surface.getClass().getDeclaredField("inspectorBounds");
            field.setAccessible(true);
            android.graphics.RectF bounds=(android.graphics.RectF)field.get(surface);
            return bounds!=null&&!bounds.isEmpty();
        }catch(ReflectiveOperationException error){throw new RuntimeException(error);}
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
