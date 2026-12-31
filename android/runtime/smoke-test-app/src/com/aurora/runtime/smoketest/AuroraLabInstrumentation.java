package com.aurora.runtime.smoketest;

import android.app.Activity;
import android.app.Instrumentation;
import android.graphics.Rect;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.os.Handler;
import android.os.Looper;
import android.os.Debug;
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
    private String suite="regular";
    private boolean liveQueryRequested;
    private final Handler uiHandler=new Handler(Looper.getMainLooper());
    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        suite=arguments==null?"regular":arguments.getString("suite","regular");
        liveQueryRequested=arguments!=null&&"true".equalsIgnoreCase(arguments.getString("liveQuery","false"));
        phase("create:"+suite);
        start();
    }
    private void phase(String name) {
        String marker = "AURORA_ANDROID_LAB_PHASE " + name;
        android.util.Log.i("AuroraLabSmoke", marker);
        Bundle status = new Bundle(); status.putString("phase", marker); sendStatus(0, status);
    }

    @Override public void onStart() {
        if("ddg".equals(suite)){runDuckDuckGoSuite();return;}
        if("sunny".equals(suite)||"sunny-software".equals(suite)||"sunny-alt-hardware".equals(suite)){runSunnySuite();return;}
        final boolean comparisonOnly="comparison".equals(suite);
        if(!"regular".equals(suite)&&!comparisonOnly){
            Bundle error=new Bundle();error.putString("failure","Unknown suite "+suite);finish(Activity.RESULT_CANCELED,error);return;
        }
        Bundle result = new Bundle();
        Activity main = null, lab = null, comparison = null;
        int resultCode = Activity.RESULT_OK;
        try {
            phase("start");
            phase("main-launch");
            main = startActivitySync(new Intent().setClassName(PACKAGE, PACKAGE + ".MainActivity")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            phase("main-started");
            checkDarkAppearance(main,null,"main");
            Class<?> updateFixtures=main.getClassLoader().loadClass(PACKAGE+".AuroraUpdateFixtureTest");
            String updateResult=(String)updateFixtures.getMethod("run",android.content.Context.class,String.class)
                    .invoke(null,main,getContext().getApplicationInfo().sourceDir);
            require("AURORA_ANDROID_UPDATE_FIXTURES_OK".equals(updateResult),"Updater security fixture failed");
            result.putString("updater",updateResult);
            phase("update-fixtures-ok");
            require(view(main, "Web address", EditText.class) != null, "Missing existing address input");
            require(view(main, "Load the HTTP or HTTPS address with Aurora", Button.class) != null, "Missing existing Load");
            phase("devtools-main-open");
            tapOverflow(main,"DevTools",PACKAGE+".DevTools");
            checkDevToolsEntry(main);
            phase("devtools-main-ok");
            verifyBubbleMain(main);
            phase("bubble-main-ok");
            lab = openMenu(main, "Lua Playground", PACKAGE + ".LabActivity");
            phase("lab-opened");
            checkDarkAppearance(lab,null,"playground");
            require(findType(lab.getWindow().getDecorView(), WebView.class) == null, "Playground must not embed a WebView");
            Spinner examples = view(lab, "Lua examples", Spinner.class);
            View surface = view(lab, "Aurora native renderer", View.class);
            require(surface != null && surface.getClass().getName().equals(PACKAGE + ".AuroraSurfaceView"), "Missing native surface");
            if(comparisonOnly)onMainBounded(()->require(surface.getLayerType()==View.LAYER_TYPE_HARDWARE,"Comparison diagnostic must use hardware Canvas"));
            require(examples != null && examples.getCount() >= 8, "Missing shared examples or custom slot");
            Button initialExpand = view(lab, "Expand preview", Button.class);
            require(initialExpand != null, "Missing full preview toggle");
            onMainBounded(initialExpand::performClick);
            // Actual view/render readiness is asserted below; do not wait for continuous animation to become idle.
            phase("catalog-choose:Grimorio de runas");
            choose(examples, "Grimorio de runas");
            waitForSurface(surface, "El grimorio est", 25);
            if(comparisonOnly)waitForUi("Native laboratory uses hardware-accelerated View",surface::isHardwareAccelerated);
            phase("catalog-rendered:Grimorio de runas");
            verifyBubbleEntry(lab,"BubbleLab");
            phase("bubble-lab-ok");
            phase("devtools-playground-inspect");
            tapView(view(lab,"Open Aurora DevTools",Button.class));
            final Activity labActivity=lab;
            View toolsPanel = waitDevTools(labActivity);
            checkDarkAppearance(labActivity,toolsPanel,"LabActivity-docked");
            tapView(view(lab,"Inspect element visually",Button.class));
            // The renderer can either cull offscreen text or preserve its command.
            // Do not require a culled marker before physically revealing it.
            // The display list may include text below the viewport, and a docked
            // panel changes CSS layout asynchronously. Seek a real visible point.
            ensureVisibleRuneForPick(labActivity,surface);
            TextView selection=view(lab,"Inspector selection",TextView.class);
            require(selection!=null,"Inspector selection summary missing");
            boolean selectedRune=false;
            AssertionError pickFailure=null;
            for(int attempt=0;attempt<3&&!selectedRune;attempt++){
                ensureVisibleRuneForPick(labActivity,surface);
                tapRenderedText(surface,"Invocar");
                try {
                    waitForUi("Visual pick selected actual rune button", () ->
                            selection.isShown() && selection.getText().toString().contains("summon"));
                    selectedRune=true;
                }catch(AssertionError error){pickFailure=error;phase("devtools-pick-retry:"+attempt);}
            }
            if(!selectedRune)throw pickFailure;
            require(selection.getText().toString().endsWith("Invocar runa</button>"),"Compact text-only button closing markup missing");
            View tree=view(lab,"Element tree",ListView.class);
            waitForUi("Selected rune row revealed in element tree",() -> tree!=null&&tree.isShown()&&uiTextContains(tree,"summon"));
            waitForUi("Native inspector highlight box",()->hasInspectorHighlight(surface));
            waitForUi("Native compact heading and mixed closing node rows",
                    ()->nativeTreeHas((ListView)tree,"<h1>Grimorio de runas</h1>")&&nativeTreeHas((ListView)tree,"</main>"));
            phase("devtools-native-markup-ok");
            tapView(view(lab,"DevTools Styles",Button.class));
            View styles=view(lab,"Element styles",View.class);
            waitForUi("Matched and computed rune styles",()->styles!=null&&styles.isShown()
                    &&uiTextContains(styles,"Reglas coincidentes")&&uiTextContains(styles,"background")
                    &&uiTextContains(styles,"Estilos calculados"));
            phase("devtools-native-css-edit");
            verifyNativeStyleEdit(labActivity,surface);
            result.putString("nativeStyleEdit","AURORA_ANDROID_NATIVE_STYLE_EDIT_OK");
            phase("devtools-native-css-edit-ok");
            Button consolePick=view(lab,"Inspect element visually",Button.class);
            if(consolePick.isSelected()){tapView(consolePick);waitForUi("Normal native touch before console",()->!consolePick.isSelected());}
            tapView(view(lab,"DevTools Console",Button.class));
            View console=view(lab,"Console entries",View.class);
            waitForUi("Actual Lua console message",()->console!=null&&console.isShown()&&uiTextContains(console,"Grimorio listo"));
            android.widget.EditText consoleCommand=view(lab,"Console command",android.widget.EditText.class);
            Button executeConsole=view(lab,"Execute console command",Button.class);
            require(consoleCommand!=null&&executeConsole!=null,"Interactive console controls absent");
            onMainBounded(()->{consoleCommand.setText("answer = 41");executeConsole.performClick();});
            waitForUi("Lua statement evaluated without artificial result",()->executeConsole.isEnabled()&&uiTextContains(console,"> Lua answer = 41")&&!uiTextContains(console,"Lua ← nil"));
            onMainBounded(()->{consoleCommand.setText("print(\"line one\\nline two\")");executeConsole.performClick();});
            waitForUi("Actual multiline Lua output and no artificial nil",()->executeConsole.isEnabled()&&uiTextContains(console,"line one\nline two")&&!uiTextContains(console,"Lua ← nil"));
            onMainBounded(()->{consoleCommand.setText("answer+1");executeConsole.performClick();});
            waitForUi("Lua persistent console expression",()->uiTextContains(console,"Lua ← 42"));
            onMainBounded(()->{consoleCommand.setText("nil");executeConsole.performClick();});
            waitForUi("Explicit nil remains an actual result",()->uiTextContains(console,"Lua ← nil"));
            android.widget.Spinner consoleLanguage=view(lab,"Console language",android.widget.Spinner.class);
            onMainBounded(()->{consoleLanguage.setSelection(0);consoleCommand.setText("var answer = 41");executeConsole.performClick();});
            waitForUi("Guest JS statement evaluated",()->uiTextContains(console,"JS ←"));
            onMainBounded(()->{consoleCommand.setText("answer+1");executeConsole.performClick();});
            waitForUi("Guest JS persistent console expression",()->uiTextContains(console,"JS ← 42"));
            onMainBounded(()->{consoleCommand.setText("document.getElementById('summon').textContent = 'DevTools OK'");executeConsole.performClick();});
            waitForUi("JS document edit completed",executeConsole::isEnabled);
            assertConsoleMutation(labActivity,surface,consoleCommand,executeConsole,"DevTools OK");
            onMainBounded(()->{consoleCommand.setText("document.getElementById('summon').textContent = 'Invocar runa'");executeConsole.performClick();});
            waitForUi("JS document edit restored",executeConsole::isEnabled);
            assertConsoleMutation(labActivity,surface,consoleCommand,executeConsole,"Invocar runa");
            tapView(view(lab,"DevTools Elements",Button.class));
            tapView(view(lab,"Close Aurora DevTools",Button.class));
            waitForUi("DevTools closed",()->!toolsPanel.isShown());
            waitForNativeViewportMatch(labActivity,surface);
            waitForSurface(surface,"Invocaciones: 0",15); // inspection did not activate button
            phase("devtools-playground-ok");
            phase("builtin-rune-physical-tap");
            revealRenderedText(surface,"Invocar");
            tapRenderedText(surface, "Invocar");
            waitForSurface(surface, "Luz de la luna", 15);
            waitForSurface(surface, "Invocaciones: 1", 15);
            phase("builtin-rune-click-ok");
            result.putString("builtinTouch", "AURORA_ANDROID_BUILTIN_RUNE_TOUCH_OK");
            if(!comparisonOnly){
                // Fresh native public catalog, including the full game sources.
                for (String[] pair : new String[][] {
                        {"Contador interactivo", "Contador Lua"},
                        {"Tarjetas CSS Grid", "Constelaciones"},
                        {"Clavópolis", "Clavópolis"},
                        {"Pollito al rescate", "Pollito al rescate"},
                        {"Buscaminas", "Buscaminas"},
                }) {
                    memoryPhase("catalog-choose:" + pair[0]);
                    choose(examples, pair[0]);
                    phase("catalog-selection-dispatched:" + pair[0]);
                    waitForSurface(surface, pair[1], 40);
                    memoryPhase("catalog-rendered:" + pair[0]);
                }
                result.putString("catalog", "AURORA_ANDROID_CATALOG_RENDER_OK 6 regular native examples; Sunny separately required");
            }else{
                // Independent cold hardware qualification of the remaining UI.
                // The full catalog remains required in the regular suite.
                phase("comparison-isolation-catalog-not-run");
            }

            phase("custom-choose");
            choose(examples, "Mi código");
            Button showEditor = view(lab, "Show editor", Button.class);
            require(showEditor != null, "Missing editor toggle");
            onMainBounded(showEditor::performClick);
            // Actual view/render readiness is asserted below; do not wait for continuous animation to become idle.
            EditText html = view(lab, "HTML editor", EditText.class);
            EditText css = view(lab, "CSS editor", EditText.class);
            EditText lua = view(lab, "Lua editor", EditText.class);
            Button execute = view(lab, "Run Lua example", Button.class);
            require(html != null && css != null && lua != null && execute != null, "Missing native editors");
            String storageKey = "aurora-lab-native-smoke-" + SystemClock.uptimeMillis();
            onMainBounded(() -> {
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
            onMainBounded(expand::performClick);
            // Actual view/render readiness is asserted below; do not wait for continuous animation to become idle.
            final float[] hitPoint = {0f, 0f};
            onMainBounded(() -> {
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
            onMainBounded(execute::performClick);
            waitForSurface(surface, "LUA_RESTORED", 20);
            phase("custom-storage-ok");
            result.putString("lua", "AURORA_ANDROID_LAB_LUA_OK native touch, DOM, timer, storage reload, JavaScript disabled");
            phase("diagnostic-dialog-test");
            Button editAgain=view(lab,"Show editor",Button.class);
            require(editAgain!=null,"Cannot reopen native editor for diagnostic probe");
            onMainBounded(editAgain::performClick);
            onMainBounded(()->{css.setText("</style>");execute.performClick();});
            TextView labStatus=view(lab,"Playground status",TextView.class);
            waitForUi("Native error status is tappable",()->labStatus!=null&&labStatus.isClickable()
                    &&labStatus.getText().toString().contains("toca para detalles"));
            tapView(labStatus);
            waitForUi("Native diagnostic dialog owns focus",()->!labActivity.getWindow().getDecorView().hasWindowFocus());
            sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK);
            waitForUi("Diagnostic dialog closes normally",()->labActivity.getWindow().getDecorView().hasWindowFocus());
            tapView(view(lab,"Open Aurora DevTools",Button.class));
            View failurePanel=waitDevTools(labActivity);
            tapView(view(lab,"DevTools Console",Button.class));
            View errors=view(lab,"Console entries",View.class);
            waitForUi("Native error retained in console",()->errors!=null&&errors.isShown()&&uiTextContains(errors,"etiquetas de cierre"));
            tapView(view(lab,"Close Aurora DevTools",Button.class));
            waitForUi("Diagnostic inspector closes",()->!failurePanel.isShown());
            result.putString("diagnostics","AURORA_ANDROID_DIAGNOSTIC_DETAILS_OK native error dialog and retained console entry");


            phase("lab-close");
            final Activity closeLab = lab;
            onMainBounded(closeLab::finish);
            // Actual view/render readiness is asserted below; do not wait for continuous animation to become idle.
            lab = null;
            comparison = openMenu(main, "Comparison", PACKAGE + ".ComparisonActivity");
            phase("comparison-opened");
            checkDarkAppearance(comparison,null,"comparison");
            View canvas = view(comparison, "Aurora native renderer", View.class);
            require(canvas != null, "Missing native comparison surface");
            if(comparisonOnly)onMainBounded(()->require(canvas.getLayerType()==View.LAYER_TYPE_HARDWARE,"Comparison surface must use hardware Canvas"));
            waitForSurface(canvas, "Aurora vs WebView", 25);
            if(comparisonOnly)waitForUi("Comparison uses hardware-accelerated View",canvas::isHardwareAccelerated);
            require(view(comparison, "Android WebView reference", WebView.class) == null,
                    "Aurora-only mode must not instantiate the reference");
            phase("comparison-aurora-only-ok");

            tapView(view(comparison, "Comparison mode Reference", Button.class));
            final Activity comparisonActivity = comparison;
            waitForUi("Reference-only mode", () -> {
                WebView ref = view(comparisonActivity, "Android WebView reference", WebView.class);
                Button bubble=view(comparisonActivity,"Floating Aurora DevTools",Button.class);
                return ref != null && ref.isShown() && !canvas.isShown() && bubble!=null&&!bubble.isShown();
            });
            WebView web = view(comparison, "Android WebView reference", WebView.class);
            final String[] refText = {null};
            long deadline = SystemClock.uptimeMillis() + 15000;
            while (SystemClock.uptimeMillis() < deadline) {
                CountDownLatch callback = new CountDownLatch(1);
                onMainBounded(() -> web.evaluateJavascript(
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
            waitLinkedScrollReady(comparisonActivity,canvas,web,"side");
            double sideBefore=readRootY(comparisonActivity);
            phase("comparison-side-before:"+readScrollDiagnostic(comparisonActivity,canvas,web));
            swipeViewport(canvas,0.5f,0.78f,0.25f);
            waitLinkedScrollAligned(comparisonActivity,canvas,web,sideBefore,"side");
            phase("comparison-side-scroll-sync-ok");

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
            onMainBounded(() -> {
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
            onMainBounded(() -> split.setProgress(25));
            waitForUi("Accessible slider changes wipe", () -> web.getClipBounds() != null
                    && Math.abs(web.getClipBounds().left - web.getWidth() * 0.25f) <= 2);
            phase("comparison-divider-ok");
            onMainBounded(()->split.setProgress(50));
            waitForUi("Centered wipe for two-way scroll",()->web.getClipBounds()!=null&&Math.abs(web.getClipBounds().left-web.getWidth()/2)<=2);
            waitLinkedScrollReady(comparisonActivity,canvas,web,"wipe");
            double auroraBefore=readRootY(comparisonActivity);
            phase("comparison-wipe-aurora-before:"+readScrollDiagnostic(comparisonActivity,canvas,web));
            swipeViewport(canvas,0.30f,0.80f,0.28f);
            waitLinkedScrollAligned(comparisonActivity,canvas,web,auroraBefore,"wipe-aurora");
            phase("comparison-wipe-aurora-scroll-ok");
            double referenceBefore=readRootY(comparisonActivity);
            phase("comparison-wipe-reference-before:"+readScrollDiagnostic(comparisonActivity,canvas,web));
            swipeViewport(web,0.80f,0.80f,0.30f);
            waitLinkedScrollAligned(comparisonActivity,canvas,web,referenceBefore,"wipe-reference");
            phase("comparison-wipe-reference-scroll-ok");
            onMainBounded(()->web.scrollTo(0,0));
            try {waitForUi("Reference resets linked root",()->Math.abs(auroraRootY(comparisonActivity))<2&&Math.abs(webCssRootY(web))<2);}
            catch(AssertionError failure){comparisonScrollFailure(comparisonActivity,canvas,web,"reference-reset",failure);}
            result.putString("scrollSync","AURORA_ANDROID_COMPARISON_SCROLL_SYNC_OK side Aurora→reference and wipe both directions in CSS pixels");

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
            verifyBubbleEntry(comparison,"BubbleComparison");
            toggleBubbleMenu(comparison,"Ocultar burbuja DevTools","BubbleComparison");
            final Activity finalComparison=comparison;
            waitForUi("Bubble disabled from comparison menu",()->!view(finalComparison,"Floating Aurora DevTools",Button.class).isShown());
            result.putString("bubble","AURORA_ANDROID_DEVTOOLS_BUBBLE_OK all three menus, drag/dock, minimize, expand, modes, remove and restore");
            result.putString("devtools","AURORA_ANDROID_DEVTOOLS_OK main/playground/comparison, actual visual pick, styles, console, no guest click");
            result.putString("modes", "AURORA_ANDROID_COMPARISON_MODES_OK Aurora/reference/split/wipe and physical divider drag");
            result.putString("comparison", "AURORA_ANDROID_COMPARISON_OK native Canvas and independent WebView fixture");
            result.putString("result", comparisonOnly
                    ? "AURORA_ANDROID_COMPARISON_ISOLATION_OK hardware Canvas; catalog separately required"
                    : "AURORA_ANDROID_LAB_INSTRUMENTATION_OK");
        } catch (Throwable error) {
            phase("failed:" + error.getClass().getSimpleName() + ":" + error.getMessage());
            result.putString("failure", android.util.Log.getStackTraceString(error));
            resultCode = Activity.RESULT_CANCELED;
        } finally {
            phase("cleanup");
            final Activity closeComparison = comparison, closeLab = lab, closeMain = main;
            try {
                onMainBounded(() -> {
                    if (closeComparison != null) closeComparison.finish();
                    if (closeLab != null) closeLab.finish();
                    if (closeMain != null) closeMain.finish();
                });
            } catch(Throwable error) {
                result.putString("cleanupFailure",android.util.Log.getStackTraceString(error));
                resultCode=Activity.RESULT_CANCELED;
            }
        }
        phase("finish:" + resultCode);
        finish(resultCode, result);
    }

    /** Native frame resize must have reached the actual engine before physical hit testing. */
    private void waitForNativeViewportMatch(Activity owner,View surface) throws Exception {
        java.lang.reflect.Method width=surface.getClass().getMethod("getCssViewportWidth");
        java.lang.reflect.Method height=surface.getClass().getMethod("getCssViewportHeight");
        long deadline=SystemClock.uptimeMillis()+15000;
        int consecutive=0;
        while(SystemClock.uptimeMillis()<deadline) {
            org.json.JSONObject actual=compatibilityFacts(owner);
            final double[] measured={0,0};
            onMainBounded(()->{try{measured[0]=((Number)width.invoke(surface)).doubleValue();measured[1]=((Number)height.invoke(surface)).doubleValue();}
                catch(ReflectiveOperationException e){throw new RuntimeException(e);}});
            boolean same=actual!=null && Math.abs(actual.optDouble("viewportWidth")-measured[0])<1.1 &&
                Math.abs(actual.optDouble("viewportHeight")-measured[1])<1.1;
            if(same && ++consecutive>=2) {
                phase("native-viewport-ready:"+measured[0]+"x"+measured[1]);
                return;
            }
            if(!same)consecutive=0;
            SystemClock.sleep(120);
        }
        throw new AssertionError("Native engine viewport did not match the actual Surface after DevTools closed");
    }

    private org.json.JSONObject compatibilityFacts(Activity owner) throws Exception {
        Object holder=owner; String field=owner.getClass().getSimpleName().equals("MainActivity")?"pageLoader":"preview";
        java.lang.reflect.Field accessor=holder.getClass().getDeclaredField(field);accessor.setAccessible(true);
        Object loader=accessor.get(holder);
        if("preview".equals(field)) {
            java.lang.reflect.Method getter=loader.getClass().getDeclaredMethod("getLoader");getter.setAccessible(true);loader=getter.invoke(loader);
        }
        Class<?> callback=owner.getClassLoader().loadClass(PACKAGE+".AuroraNativePageLoader$InspectorCallback");
        java.lang.reflect.Method inspect=loader.getClass().getDeclaredMethod("inspectCompatibility",callback);inspect.setAccessible(true);
        CountDownLatch finished=new CountDownLatch(1);final String[] json={null};
        Object listener=java.lang.reflect.Proxy.newProxyInstance(owner.getClassLoader(),new Class<?>[]{callback},(proxy,method,args)->{
            if("onResult".equals(method.getName()))json[0]=(String)args[0];
            finished.countDown();return null;
        });
        inspect.invoke(loader,listener);
        if(!finished.await(10,TimeUnit.SECONDS)||json[0]==null)return null;
        return new org.json.JSONObject(json[0]);
    }

    private static boolean visibleControl(org.json.JSONObject box) {
        return box!=null && box.optDouble("width")>0 && box.optDouble("height")>0 &&
            !"hidden".equals(box.optString("visibility")) && !"collapse".equals(box.optString("visibility"));
    }
    private static boolean visibleSubmit(org.json.JSONArray boxes) {
        if(boxes==null)return false;
        for(int i=0;i<boxes.length();i++) if(visibleControl(boxes.optJSONObject(i))) return true;
        return false;
    }
    private String comparisonStatus(Activity owner, String field) throws Exception {
        java.lang.reflect.Field f=owner.getClass().getDeclaredField(field); f.setAccessible(true);
        TextView status=(TextView)f.get(owner); final String[] value={""};
        onMainBounded(()->value[0]=status.getText().toString());
        return value[0];
    }
    /** External availability is observational; the original local test is mandatory. */
    private void runDuckDuckGoSuite() {
        Bundle result=new Bundle(); Activity main=null,comparison=null; int code=Activity.RESULT_OK;
        final String home="https://html.duckduckgo.com/html";
        try {
            main=startActivitySync(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                .setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            final Activity owner=main;
            EditText homeAddress=view(owner,"Web address",EditText.class);
            waitForUi("Default home is actual DuckDuckGo HTML",()->home.equals(homeAddress.getText().toString()));
            require(findType(main.getWindow().getDecorView(),WebView.class)==null,"Native home must not embed WebView");
            phase("ddg-native-home-selected");
            long deadline=SystemClock.uptimeMillis()+25000;
            TextView nativeStatus=view(owner,"Aurora status",TextView.class);
            while(SystemClock.uptimeMillis()<deadline && nativeStatus.getText().toString().startsWith("Loading"))SystemClock.sleep(200);
            result.putString("liveHomeStatus",nativeStatus.getText().toString());
            if(nativeStatus.getText().toString().startsWith("Aurora rendered")) {
                org.json.JSONObject homeFacts=compatibilityFacts(owner);
                if(homeFacts!=null) result.putString("liveHomeDocument",homeFacts.toString());
                View homeCanvas=(View)reflectedField(owner,"surfaceView");
                if(homeCanvas!=null)result.putString("liveHomeImageCommands",nativeImageTrace(homeCanvas).toString());
            }
            checkDarkAppearance(main,null,"ddg-native-home");
            comparison=openMenu(main,"Comparison",PACKAGE+".ComparisonActivity");
            final Activity screen=comparison;
            EditText address=view(screen,"Comparison web address",EditText.class);
            Spinner examples=view(screen,"Comparison examples",Spinner.class);
            View canvas=view(screen,"Aurora native renderer",View.class);
            require(canvas!=null && examples!=null && address!=null,"Comparison controls");
            require(home.equals(address.getText().toString()) && examples.getSelectedItemPosition()==0,"DDG must be the comparison default");
            require(view(screen,"Android WebView reference",WebView.class)==null,"Native-only comparison cannot embed WebView");
            waitForUi("Comparison mode button has physical bounds",()->{
                Button side=view(screen,"Comparison mode Side",Button.class);
                Rect bounds=new Rect();
                if(side==null||!side.isShown())return false;
                setScreenBounds(side,bounds);
                return !bounds.isEmpty();
            });
            tapView(view(screen,"Comparison mode Side",Button.class));
            waitForUi("Reference instantiated for comparison only",()->view(screen,"Android WebView reference",WebView.class)!=null);
            WebView liveRef=view(screen,"Android WebView reference",WebView.class);
            onMainBounded(()->require(!liveRef.getSettings().getJavaScriptEnabled(),"Reference JavaScript explicitly disabled"));
            deadline=SystemClock.uptimeMillis()+35000;
            while(SystemClock.uptimeMillis()<deadline &&
                (comparisonStatus(screen,"auroraStatus").contains("Cargando") || comparisonStatus(screen,"referenceStatus").contains("Cargando")))SystemClock.sleep(250);
            String nativeResult=comparisonStatus(screen,"auroraStatus");
            String refResult=comparisonStatus(screen,"referenceStatus");
            String visible=surfaceText(canvas);
            // A completed HTTP load alone is not proof of correct site rendering.
            boolean expectedText=visible.toLowerCase(java.util.Locale.ROOT).contains("duckduckgo");
            boolean challenge=visible.toLowerCase(java.util.Locale.ROOT).contains("challenge") || visible.toLowerCase(java.util.Locale.ROOT).contains("captcha");
            result.putString("liveNative",nativeResult);
            result.putString("liveReference",refResult);
            result.putString("liveNativeBrand",String.valueOf(expectedText));
            result.putString("liveNativeChallenge",String.valueOf(challenge));
            org.json.JSONObject facts = nativeResult.contains("Listo") ? compatibilityFacts(screen) : null;
            if(facts!=null)result.putString("liveNativeDocument",facts.toString());
            result.putString("liveSideImageCommands",nativeImageTrace(canvas).toString());
            boolean homepage=facts!=null && facts.optBoolean("hasDocument") && facts.optInt("searchInputCount")>0 &&
                facts.optInt("formCount")>0 && facts.optInt("submitControlCount")>0 &&
                facts.optInt("stylesheetCount")>0 && facts.optInt("scriptEvaluations")==0 &&
                visibleControl(facts.optJSONObject("searchInput")) && visibleSubmit(facts.optJSONArray("submitControls"));
            result.putString("liveQualification",homepage && !challenge && refResult.contains("Listo")
                ? "REAL_NATIVE_HTML_HOMEPAGE_STRUCTURE_OBSERVED (no visual parity claim)"
                : "EXTERNAL_OBSERVED_ONLY: search homepage not yet established");
            checkDarkAppearance(screen,null,"ddg-live-side");
            phase("ddg-live-observed");
            if(liveQueryRequested && homepage && !challenge && refResult.contains("Listo")) {
                // One ordinary public GET query; do not retry or challenge-bypass.
                onMainBounded(()->address.setText("https://html.duckduckgo.com/html/?q=aurora%20browser"));
                onMainBounded(()->view(screen,"Compare address",Button.class).performClick());
                deadline=SystemClock.uptimeMillis()+35000;
                while(SystemClock.uptimeMillis()<deadline &&
                    (comparisonStatus(screen,"auroraStatus").contains("Cargando") || comparisonStatus(screen,"referenceStatus").contains("Cargando")))SystemClock.sleep(250);
                result.putString("liveQueryNative",comparisonStatus(screen,"auroraStatus"));
                result.putString("liveQueryReference",comparisonStatus(screen,"referenceStatus"));
                if(comparisonStatus(screen,"auroraStatus").contains("Listo")) {
                    org.json.JSONObject queryFacts=compatibilityFacts(screen);
                    if(queryFacts!=null)result.putString("liveQueryDocument",queryFacts.toString());
                    result.putString("liveQueryQualification",queryFacts!=null && queryFacts.optInt("resultLinkCount")>0
                        ? "NATIVE_SEARCH_RESULT_LINKS_OBSERVED" : "EXTERNAL_UNQUALIFIED");
                }
                checkDarkAppearance(screen,null,"ddg-live-query");
            }else if(!liveQueryRequested)result.putString("liveQueryQualification","NOT_RUN: explicit opt-in only after previously observed external response without qualified results");
            // Select the separately labelled, original local document. Never substitute it for the external result.
            tapView(view(screen,"Comparison mode Aurora",Button.class));
            onMainBounded(()->examples.setSelection(2));
            waitForSurface(canvas,"Offline HTML compatibility fixture",30);
            waitForSurface(canvas,"SCRIPTLESS_CANARY",10);
            String localVisible=surfaceText(canvas);
            require(!localVisible.contains("SCRIPT_EXECUTED"),"Guest JavaScript or Lua executed in disabled target");
            tapView(view(screen,"Comparison mode Side",Button.class));
            waitForUi("Local reference present",()->view(screen,"Android WebView reference",WebView.class)!=null);
            WebView web=view(screen,"Android WebView reference",WebView.class);
            onMainBounded(()->require(!web.getSettings().getJavaScriptEnabled(),"Reference fixture JavaScript disabled"));
            waitLinkedScrollReady(screen,canvas,web,"ddg-local-side");
            checkDarkAppearance(screen,null,"ddg-offline-side");
            double before=readRootY(screen);
            swipeViewport(canvas,0.5f,0.78f,0.25f);
            waitLinkedScrollAligned(screen,canvas,web,before,"ddg-local-side");
            tapView(view(screen,"Comparison mode Slider",Button.class));
            waitLinkedScrollReady(screen,canvas,web,"ddg-local-wipe");
            checkDarkAppearance(screen,null,"ddg-offline-slider");
            onMainBounded(()->examples.setSelection(1));
            waitForSurface(canvas,"Aurora vs WebView",25);
            waitForUi("Original comparison reference enabled",()->view(screen,"Android WebView reference",WebView.class)!=null &&
                view(screen,"Android WebView reference",WebView.class).getSettings().getJavaScriptEnabled());
            onMainBounded(()->examples.setSelection(3));
            waitForSurface(canvas,"Búsqueda sin JavaScript",30);
            WebView shared=view(screen,"Android WebView reference",WebView.class);
            onMainBounded(()->require(!shared.getSettings().getJavaScriptEnabled(),"Shared fixture scripts disabled"));
            checkDarkAppearance(screen,null,"ddg-shared-fixture");
            // Intercept only the platform file-picker result, as an explicitly selected
            // local synthetic HTML file. The real Activity result, ContentResolver stream,
            // worker parsing, native rendering and reference policy remain exercised.
            java.io.File importFile=java.io.File.createTempFile("aurora-html-import-", ".html",screen.getCacheDir());
            try {
                try(java.io.FileOutputStream out=new java.io.FileOutputStream(importFile)) {
                    out.write(("<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
                        +"<h1>Private HTML import fixture</h1><p id='marker'>IMPORT_SCRIPTLESS</p>"
                        +"<script>document.getElementById('marker').textContent='IMPORT_LEAK'</script>")
                        .getBytes(java.nio.charset.StandardCharsets.UTF_8));
                }
                android.content.IntentFilter filter=new android.content.IntentFilter(Intent.ACTION_OPEN_DOCUMENT);
                filter.addCategory(Intent.CATEGORY_OPENABLE);
                filter.addDataType("text/html");
                ActivityMonitor pickerMonitor=addMonitor(filter,new ActivityResult(Activity.RESULT_OK,
                    new Intent().setData(android.net.Uri.fromFile(importFile))),true);
                try {
                    onMainBounded(()->examples.setSelection(4));
                    waitForSurface(canvas,"Private HTML import fixture",30);
                    require(pickerMonitor.getHits()==1,"HTML picker must be invoked exactly once");
                    waitForSurface(canvas,"IMPORT_SCRIPTLESS",10);
                    require(!surfaceText(canvas).contains("IMPORT_LEAK"),"Imported HTML page script executed");
                    WebView imported=view(screen,"Android WebView reference",WebView.class);
                    onMainBounded(()->require(!imported.getSettings().getJavaScriptEnabled(),"Imported reference scripts disabled"));
                    checkDarkAppearance(screen,null,"ddg-private-import-fixture");
                    result.putString("privateImport","AURORA_ANDROID_PRIVATE_HTML_IMPORT_OK (synthetic local file, external picker result intercepted)");
                } finally { removeMonitor(pickerMonitor); }
            } finally { if(!importFile.delete())importFile.deleteOnExit(); }
            verifyNativeSvgBackground(screen,address,canvas,result);
            verifyStylesheetResourceOrigin(screen,address,canvas,result);
            verifySignedSvgArcs(screen,address,canvas,result);
            result.putString("local","AURORA_ANDROID_DDG_DEFAULT_AND_LOCAL_OK");
        } catch(Throwable failure) {
            result.putString("failure",android.util.Log.getStackTraceString(failure));
            code=Activity.RESULT_CANCELED;
        } finally {
            final Activity closeComparison=comparison,closeMain=main;
            try{onMainBounded(()->{if(closeComparison!=null)closeComparison.finish();if(closeMain!=null)closeMain.finish();});}
            catch(Throwable failure){result.putString("cleanupFailure",android.util.Log.getStackTraceString(failure));code=Activity.RESULT_CANCELED;}
        }
        finish(code,result);
    }

    private org.json.JSONArray nativeImageTrace(View surface) throws Exception {
        final org.json.JSONArray result=new org.json.JSONArray();
        final RuntimeException[] error={null};
        onMainBounded(()->{
            try {
                Object list=surface.getClass().getMethod("getDisplayList").invoke(surface);
                collectImageTrace(list,0,result,new int[]{0});
            }catch(Exception failure){error[0]=new RuntimeException(failure);}
        });
        if(error[0]!=null)throw error[0];
        return result;
    }
    private void collectImageTrace(Object list,int depth,org.json.JSONArray out,int[] work) throws Exception {
        if(list==null || depth>10 || out.length()>=40)return;
        for(Object command:(Iterable<?>)list.getClass().getMethod("commands").invoke(list)){
            if(++work[0]>10000 || out.length()>=40)return;
            Class<?> cls=command.getClass();
            if(!"IMAGE".equals(String.valueOf(cls.getField("operation").get(command))))continue;
            org.json.JSONObject item=new org.json.JSONObject();item.put("depth",depth);
            for(String key:new String[]{"x","y","width","height","sourceX","sourceY","sourceWidth","sourceHeight","canvasWidth","canvasHeight","alpha"})
                item.put(key,cls.getField(key).getFloat(command));
            Object nested=cls.getField("imageCommands").get(command);
            item.put("raster",cls.getField("imageId").get(command)!=null);
            item.put("nested",nested!=null);
            org.json.JSONArray matrix=new org.json.JSONArray();
            for(float n:(float[])cls.getField("transform").get(command))matrix.put(n);
            item.put("transform",matrix);
            if(nested!=null){
                int clips=0,paths=0,evenOdd=0,clears=0,commands=0;
                for(Object child:(Iterable<?>)nested.getClass().getMethod("commands").invoke(nested)){
                    commands++;Class<?> childClass=child.getClass();String op=String.valueOf(childClass.getField("operation").get(child));
                    if("CLIP".equals(op))clips++;
                    if("PATH".equals(op)){paths++;if("EVEN_ODD".equals(String.valueOf(childClass.getField("pathFillType").get(child))))evenOdd++;}
                    if("CLEAR".equals(op))clears++;
                }
                item.put("commands",commands);item.put("paths",paths);item.put("clips",clips);item.put("evenodd",evenOdd);item.put("clears",clears);
            }
            out.put(item);
            if(nested!=null)collectImageTrace(nested,depth+1,out,work);
        }
    }

    private void verifyNativeSvgBackground(Activity screen,EditText address,View canvas,Bundle result) throws Exception {
        // Deterministic real production HTTP path, without relying on third-party access.
        final java.net.ServerSocket server=new java.net.ServerSocket(0,4,java.net.InetAddress.getByName("127.0.0.1"));
        server.setSoTimeout(500);
        java.util.concurrent.atomic.AtomicInteger svgRequests=new java.util.concurrent.atomic.AtomicInteger();
        java.util.concurrent.atomic.AtomicInteger pngRequests=new java.util.concurrent.atomic.AtomicInteger();
        android.graphics.Bitmap icon=android.graphics.Bitmap.createBitmap(21,21,android.graphics.Bitmap.Config.ARGB_8888);
        android.graphics.Canvas iconCanvas=new android.graphics.Canvas(icon);
        android.graphics.Paint iconPaint=new android.graphics.Paint();iconPaint.setColor(0xff00aadd);
        iconPaint.setStyle(android.graphics.Paint.Style.STROKE);iconPaint.setStrokeWidth(3);
        iconCanvas.drawCircle(9,9,6,iconPaint);iconCanvas.drawLine(13,13,19,19,iconPaint);
        java.io.ByteArrayOutputStream pngBytes=new java.io.ByteArrayOutputStream();icon.compress(android.graphics.Bitmap.CompressFormat.PNG,100,pngBytes);icon.recycle();
        final byte[] pngPayload=pngBytes.toByteArray();
        java.util.concurrent.atomic.AtomicBoolean stopped=new java.util.concurrent.atomic.AtomicBoolean();
        Thread host=new Thread(()->{
            while(!stopped.get())try(java.net.Socket socket=server.accept()){
                socket.setSoTimeout(2000);
                java.io.BufferedReader in=new java.io.BufferedReader(new java.io.InputStreamReader(socket.getInputStream(),java.nio.charset.StandardCharsets.US_ASCII));
                String line=in.readLine(); if(line==null)continue;
                String[] parts=line.split(" "); String path=parts.length>=2?parts[1]:"";
                for(int i=0;i<32;i++){String header=in.readLine();if(header==null||header.isEmpty())break;}
                boolean svg="/logo.svg".equals(path), png="/icon.png".equals(path), complex="/complex.svg".equals(path),
                    compact="/compact.svg".equals(path), spaced="/spaced.svg".equals(path);
                String document="<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
                    +"<style>body{margin:0;padding:4px;background:#fff}h1{font-size:16px;margin:0}"
                    +".logo{width:64px;height:64px;background-image:url('/logo.svg');background-size:64px 64px;background-repeat:no-repeat}</style>"
                    +"<h1>Native SVG background check</h1><form><input name='q' type='search' placeholder='Search fixture'>"
                    +"<input class='logo' type='submit' value='' aria-label='Submit fixture'></form><img width='64' height='64' src='/logo.svg'>";
                String pngDocument="<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
                    +"<style>body{margin:0;background:#fff}h1{font-size:16px;margin:0;height:24px}"
                    +".search{position:absolute;left:10px;top:26px;width:272px;height:40px;box-sizing:border-box;border:1px solid #aaa;border-radius:4px}"
                    +".q{position:absolute;left:12px;top:0;width:140px;height:38px;box-sizing:border-box;appearance:none;border:none}"
                    +".submit{appearance:none;display:block;position:absolute;top:0;bottom:0;right:2px;width:1em;min-width:26px;height:auto;min-height:1.8em;box-sizing:content-box;border:none;font-size:20px;padding:0 .64em;margin:auto;margin-top:-1px;margin-bottom:-1px;margin-right:-3px;border-radius:0 4px 4px 0;background:transparent;background-image:url('/icon.png');background-repeat:no-repeat;background-position:50% 50%;background-size:auto}"
                    +"img{position:absolute;left:20px;top:82px}</style><h1>Native PNG icon check</h1>"
                    +"<form class='search'><input class='q' name='q' placeholder='Search fixture'><input class='submit' type='submit' value=''></form>"
                    +"<img width='21' height='21' src='/icon.png'>";
                String complexDocument="<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
                    +"<style>body{margin:0;background:#14213d;color:white}h1{font-size:16px;margin:0;height:24px}"
                    +".logo{position:absolute;left:0;top:26px;width:275px;height:62px;background:no-repeat center/100% url('/complex.svg'),linear-gradient(transparent,transparent)}"
                    +".small{top:94px;width:220px;height:49.6px}</style><h1>Native clipped SVG check</h1><div class='logo'></div><div class='logo small'></div>";
                // Original common Linux/Android clip/opacity fixture; no third-party SVG.
                String complexImage="<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 275 62'><defs><clipPath id='clip'><path clip-rule='evenodd' d='M0 0H275V62H0Z M100 16H175V46H100Z'/></clipPath></defs><g clip-path='url(#clip)'><path fill='#2040d0' fill-rule='evenodd' d='M0 0H275V62H0Z M20 12H70V50H20Z'/><path fill='#f04020' d='M90 8H185V54H90Z'/><g opacity='.8'><path fill='#20d040' d='M185 8H260V50H185Z'/><path fill='#e0c020' d='M205 15H270V55H205Z'/></g></g></svg>";
                String pathDocument="<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
                    +"<style>body{margin:0;background:#14213d;color:white}h1{font-size:16px;margin:0;height:24px}"
                    +".compact,.spaced{position:absolute;top:26px;width:64px;height:32px;background:no-repeat center/100% url('/compact.svg')}"
                    +".compact{left:0}.spaced{left:80px;background-image:url('/spaced.svg')}</style>"
                    +"<h1>Native SVG compact syntax check</h1><div class='compact'></div><div class='spaced'></div>";
                String compactPath="M5.5.5L25.5.5 25.5 20.5 5.5 20.5Z m28.5.5a8 8 0 0116 0 8 8 0 01-16 0z";
                String spacedPath="M 5.5 .5 L 25.5 .5 25.5 20.5 5.5 20.5 Z m 28.5 .5 a 8 8 0 0 1 16 0 8 8 0 0 1 -16 0 z";
                String pathImage="<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 32'><path fill='#ff40aa' d='"+(compact?compactPath:spacedPath)+"'/></svg>";
                String image="<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'><rect width='64' height='64' fill='#ff00ff'/><circle cx='32' cy='32' r='8' fill='#002244'/></svg>";
                if(svg||complex||compact||spaced)svgRequests.incrementAndGet();
                if(png)pngRequests.incrementAndGet();
                byte[] payload=png?pngPayload:(compact||spaced?pathImage:complex?complexImage:svg?image:("/path.html".equals(path)?pathDocument:"/complex.html".equals(path)?complexDocument:"/png.html".equals(path)?pngDocument:document)).getBytes(java.nio.charset.StandardCharsets.UTF_8);
                java.io.OutputStream out=socket.getOutputStream();
                out.write(("HTTP/1.1 200 OK\r\nContent-Type: "+(png?"image/png":(svg||complex||compact||spaced)?"image/svg+xml":"text/html")+"\r\nContent-Length: "+payload.length+"\r\nConnection: close\r\n\r\n").getBytes(java.nio.charset.StandardCharsets.US_ASCII));
                out.write(payload);out.flush();
            }catch(java.net.SocketTimeoutException wait){}catch(java.io.IOException failure){if(!stopped.get())android.util.Log.w("AuroraLabSmoke","Local SVG fixture host unavailable",failure);}
        },"aurora-svg-fixture");
        host.setDaemon(true);host.start();
        try {
            tapView(view(screen,"Comparison mode Aurora",Button.class));
            onMainBounded(()->address.setText("http://127.0.0.1:"+server.getLocalPort()+"/page.html"));
            onMainBounded(()->view(screen,"Compare address",Button.class).performClick());
            waitForSurface(canvas,"Native SVG background check",30);
            checkDarkAppearance(screen,null,"ddg-svg-native");
            android.graphics.Bitmap snapshot=getUiAutomation().takeScreenshot();
            Rect bounds=new Rect();onMainBounded(()->setScreenBounds(canvas,bounds));
            int magenta=0;
            for(int y=Math.max(0,bounds.top);y<Math.min(snapshot.getHeight(),bounds.bottom);y++)
                for(int x=Math.max(0,bounds.left);x<Math.min(snapshot.getWidth(),bounds.right);x++)
                    if((snapshot.getPixel(x,y)&0xffffff)==0xff00ff)magenta++;
            snapshot.recycle();
            // CSS submit-control background and <img> occupy two distinct 64px squares; a single
            // source alone cannot supply ~7,000 visible CSS-pixel color samples.
            float density=screen.getResources().getDisplayMetrics().density;
            require(magenta>Math.round(4500*density*density),"Both SVG background and img must reach native Canvas, pixels="+magenta);
            require(svgRequests.get()>0 && svgRequests.get()<=3,"Bounded raw SVG fetch count");
            result.putString("nativeSvg","AURORA_ANDROID_NATIVE_STATIC_SVG_OK magentaPixels="+magenta+" svgRequests="+svgRequests.get());
            onMainBounded(()->address.setText("http://127.0.0.1:"+server.getLocalPort()+"/png.html"));
            onMainBounded(()->view(screen,"Compare address",Button.class).performClick());
            waitForSurface(canvas,"Native PNG icon check",30);
            checkDarkAppearance(screen,null,"ddg-png-native");
            result.putString("pngFixtureCommands",nativeImageTrace(canvas).toString());
            org.json.JSONObject fixtureFacts=compatibilityFacts(screen);
            if(fixtureFacts!=null)result.putString("pngFixtureFacts",fixtureFacts.toString());
            android.graphics.Bitmap pngShot=getUiAutomation().takeScreenshot();
            Rect pngBounds=new Rect();onMainBounded(()->setScreenBounds(canvas,pngBounds));
            int submitPixels=countColorInCssRect(pngShot,pngBounds,density,160,24,125,44,0x00aadd);
            int imagePixels=countColorInCssRect(pngShot,pngBounds,density,20,82,21,21,0x00aadd);
            pngShot.recycle();
            boolean pngPass=submitPixels>20 && imagePixels>20 && pngRequests.get()>0;
            result.putString("nativePng",(pngPass?"AURORA_ANDROID_NATIVE_PNG_SUBMIT_OK":"FAILED_PNG_SUBMIT")+" submitPixels="+submitPixels+" imgPixels="+imagePixels+" pngRequests="+pngRequests.get());
            onMainBounded(()->address.setText("http://127.0.0.1:"+server.getLocalPort()+"/complex.html"));
            onMainBounded(()->view(screen,"Compare address",Button.class).performClick());
            waitForSurface(canvas,"Native clipped SVG check",30);
            checkDarkAppearance(screen,null,"ddg-clipped-svg-native");
            result.putString("clippedSvgCommands",nativeImageTrace(canvas).toString());
            android.graphics.Bitmap clipShot=getUiAutomation().takeScreenshot();
            Rect clipBounds=new Rect();onMainBounded(()->setScreenBounds(canvas,clipBounds));
            int[] expected={0x2040d0,0x14213d,0x14213d,0xf04020,0x20b35d,0xbaa643};
            int[][] probes={{10,5},{40,30},{130,30},{92,10},{190,20},{220,25}};
            org.json.JSONArray nativeSamples=new org.json.JSONArray();
            boolean match=true;
            for(int row=0;row<2;row++)for(int i=0;i<probes.length;i++){
                float factor=row==0?1f:.8f;
                int px=clipBounds.left+Math.round(probes[i][0]*factor*density);
                int py=clipBounds.top+Math.round(((row==0?26:94)+probes[i][1]*factor)*density);
                int actual=clipShot.getPixel(px,py)&0xffffff;nativeSamples.put(String.format(java.util.Locale.ROOT,"%06x",actual));
                match &= closeRgb(actual,expected[i],2);
            }
            clipShot.recycle();
            result.putString("clippedSvgPixels",nativeSamples.toString());
            result.putString("nativeComplexSvg",match?"AURORA_ANDROID_NATIVE_CLIPPED_SVG_OK 12 interior pixels at natural/downscaled sizes":"FAILED_CLIPPED_SVG "+nativeSamples.toString());
            onMainBounded(()->address.setText("http://127.0.0.1:"+server.getLocalPort()+"/path.html"));
            onMainBounded(()->view(screen,"Compare address",Button.class).performClick());
            waitForSurface(canvas,"Native SVG compact syntax check",30);
            checkDarkAppearance(screen,null,"ddg-compact-svg-native");
            android.graphics.Bitmap pathShot=getUiAutomation().takeScreenshot();
            Rect pathBounds=new Rect();onMainBounded(()->setScreenBounds(canvas,pathBounds));
            int diffs=0,colored=0,compared=0;
            for(int y=0;y<Math.round(32*density);y++)for(int x=0;x<Math.round(64*density);x++){
                int a=pathShot.getPixel(pathBounds.left+x,pathBounds.top+Math.round(26*density)+y)&0xffffff;
                int b=pathShot.getPixel(pathBounds.left+Math.round(80*density)+x,pathBounds.top+Math.round(26*density)+y)&0xffffff;
                compared++;if(a!=b)diffs++;if(a==0xff40aa)colored++;
            }
            pathShot.recycle();
            require(diffs==0 && colored>100,"Compact SVG syntax native pixel equivalence failed: "+diffs+"/"+compared+" colored="+colored);
            result.putString("nativeCompactSvg","AURORA_ANDROID_NATIVE_COMPACT_SVG_OK exactPixels="+compared+" colored="+colored);
            require(pngPass,"Native PNG background/IMG pixels: "+submitPixels+"/"+imagePixels+" requests="+pngRequests.get());
            require(match,"Native clipped/viewBox-only opacity/evenodd SVG mismatch: "+nativeSamples.toString());
        } finally {stopped.set(true);server.close();host.join(1500);}
    }

    private static final class LocalReply {
        final String mime;final byte[] bytes;
        LocalReply(String mime,byte[] bytes){this.mime=mime;this.bytes=bytes;}
        LocalReply(String mime,String text){this(mime,text.getBytes(java.nio.charset.StandardCharsets.UTF_8));}
    }
    private static Thread localFixtureHost(java.net.ServerSocket server,java.util.concurrent.atomic.AtomicBoolean stopped,
            java.util.function.Function<String,LocalReply> responder) throws Exception {
        server.setSoTimeout(500);
        Thread host=new Thread(()->{
            while(!stopped.get())try(java.net.Socket socket=server.accept()){
                socket.setSoTimeout(2000);
                java.io.BufferedReader in=new java.io.BufferedReader(new java.io.InputStreamReader(socket.getInputStream(),java.nio.charset.StandardCharsets.US_ASCII));
                String line=in.readLine();if(line==null)continue;
                String[] fields=line.split(" ");String path=fields.length>=2?fields[1]:"";
                for(int i=0;i<32;i++){String header=in.readLine();if(header==null||header.isEmpty())break;}
                LocalReply reply=responder.apply(path);
                String status=reply==null?"404 Not Found":"200 OK";
                if(reply==null)reply=new LocalReply("text/plain","");
                java.io.OutputStream out=socket.getOutputStream();
                out.write(("HTTP/1.1 "+status+"\r\nContent-Type: "+reply.mime+"\r\nContent-Length: "+reply.bytes.length+
                    "\r\nConnection: close\r\n\r\n").getBytes(java.nio.charset.StandardCharsets.US_ASCII));
                out.write(reply.bytes);out.flush();
            }catch(java.net.SocketTimeoutException wait){}catch(java.io.IOException failure){if(!stopped.get())android.util.Log.w("AuroraLabSmoke","Local stylesheet-origin fixture host unavailable",failure);}
        },"aurora-stylesheet-origin-host");
        host.setDaemon(true);host.start();return host;
    }
    private static byte[] solidPng(int color) {
        android.graphics.Bitmap bitmap=android.graphics.Bitmap.createBitmap(21,21,android.graphics.Bitmap.Config.ARGB_8888);
        bitmap.eraseColor(color);java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
        bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,bytes);bitmap.recycle();return bytes.toByteArray();
    }
    private void verifyStylesheetResourceOrigin(Activity screen,EditText address,View canvas,Bundle result)throws Exception{
        java.net.InetAddress loopback=java.net.InetAddress.getByName("127.0.0.1");
        java.net.ServerSocket documentServer=new java.net.ServerSocket(0,4,loopback),cssServer=new java.net.ServerSocket(0,4,loopback);
        java.util.concurrent.atomic.AtomicBoolean stopped=new java.util.concurrent.atomic.AtomicBoolean();
        java.util.concurrent.atomic.AtomicInteger wrongRequests=new java.util.concurrent.atomic.AtomicInteger(),correctRequests=new java.util.concurrent.atomic.AtomicInteger();
        byte[] correct=solidPng(0xff00aadd),wrong=solidPng(0xffff0033);
        String url="http://127.0.0.1:"+documentServer.getLocalPort()+"/page.html";
        String css="http://127.0.0.1:"+cssServer.getLocalPort()+"/style.css";
        String document="<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
            +"<link rel='stylesheet' href='"+css+"'><h1>Cross-origin stylesheet source check</h1>"
            +"<form class='search'><input class='query' name='q'><input class='submit icon' type='submit' value=''></form>"
            +"<div class='normal icon'></div><div class='flex'><span class='icon'></span></div>"
            +"<div class='grid'><span class='icon'></span></div><table class='table'><tr><td class='icon'></td></tr></table>";
        String styles="body{margin:0;background:white}h1{font-size:16px;margin:0;height:24px}"
            +".icon{background-image:url('/origin.png');background-repeat:no-repeat;background-position:50% 50%;background-size:auto}"
            +".search{position:absolute;left:10px;top:26px;width:272px;height:40px;box-sizing:border-box;border:1px solid #aaa;border-radius:4px}"
            +".query{position:absolute;left:12px;top:0;width:140px;height:38px;box-sizing:border-box;appearance:none;border:none}"
            +".submit{appearance:none;display:block;position:absolute;top:0;bottom:0;right:2px;width:1em;min-width:26px;height:auto;min-height:1.8em;box-sizing:content-box;border:none;font-size:20px;padding:0 .64em;margin:auto;margin-top:-1px;margin-bottom:-1px;margin-right:-3px;border-radius:0 4px 4px 0;background-color:transparent}"
            +".normal{margin:58px 0 0 10px;width:32px;height:32px}.flex,.grid,.table{position:absolute;top:84px;width:40px;height:40px}"
            +".flex{left:65px;display:flex}.flex span{flex:1}.grid{left:120px;display:grid;grid-template-columns:1fr;grid-template-rows:1fr}"
            +".table{left:175px;border-collapse:collapse;border:1px solid #ddd}td{padding:3px}";
        Thread docHost=localFixtureHost(documentServer,stopped,path->{
            if("/page.html".equals(path))return new LocalReply("text/html",document);
            if("/origin.png".equals(path)){wrongRequests.incrementAndGet();return new LocalReply("image/png",wrong);}
            return null;
        });
        Thread styleHost=localFixtureHost(cssServer,stopped,path->{
            if("/style.css".equals(path))return new LocalReply("text/css",styles);
            if("/origin.png".equals(path)){correctRequests.incrementAndGet();return new LocalReply("image/png",correct);}
            return null;
        });
        try{
            tapView(view(screen,"Comparison mode Aurora",Button.class));
            onMainBounded(()->address.setText(url));
            onMainBounded(()->view(screen,"Compare address",Button.class).performClick());
            waitForSurface(canvas,"Cross-origin stylesheet source check",30);
            checkDarkAppearance(screen,null,"ddg-css-origin-native");
            org.json.JSONObject facts=compatibilityFacts(screen);
            if(facts!=null)result.putString("stylesheetOriginNativeFacts",facts.toString());
            result.putString("stylesheetOriginNativeImages",nativeImageTrace(canvas).toString());
            Rect bounds=new Rect();onMainBounded(()->setScreenBounds(canvas,bounds));
            float density=screen.getResources().getDisplayMetrics().density;
            android.graphics.Bitmap shot=getUiAutomation().takeScreenshot();
            int[][] regions={{160,24,125,44},{10,80,32,40},{65,84,40,40},{120,84,40,40},{175,84,40,40}};
            org.json.JSONArray actual=new org.json.JSONArray();
            boolean nativeOk=true;
            for(int[] region:regions){
                int good=countColorInCssRect(shot,bounds,density,region[0],region[1],region[2],region[3],0x00aadd);
                int bad=countColorInCssRect(shot,bounds,density,region[0],region[1],region[2],region[3],0xff0033);
                actual.put(good);actual.put(bad);nativeOk &= good>100&&bad==0;
            }
            shot.recycle();
            result.putString("stylesheetOriginNativePixels",actual.toString());
            tapView(view(screen,"Comparison mode Reference",Button.class));
            long deadline=SystemClock.uptimeMillis()+20000;
            while(SystemClock.uptimeMillis()<deadline&&!comparisonStatus(screen,"referenceStatus").contains("Listo"))SystemClock.sleep(150);
            require(comparisonStatus(screen,"referenceStatus").contains("Listo"),"Stylesheet origin reference unavailable");
            WebView reference=view(screen,"Android WebView reference",WebView.class);
            checkDarkAppearance(screen,null,"ddg-css-origin-reference");
            Rect referenceBounds=new Rect();onMainBounded(()->setScreenBounds(reference,referenceBounds));
            android.graphics.Bitmap oracle=getUiAutomation().takeScreenshot();
            org.json.JSONArray refColors=new org.json.JSONArray();boolean referenceOk=true;
            for(int[] region:regions){
                int good=countColorInCssRect(oracle,referenceBounds,density,region[0],region[1],region[2],region[3],0x00aadd);
                int bad=countColorInCssRect(oracle,referenceBounds,density,region[0],region[1],region[2],region[3],0xff0033);
                refColors.put(good);refColors.put(bad);referenceOk &= good>100&&bad==0;
            }
            oracle.recycle();
            result.putString("stylesheetOriginReferencePixels",refColors.toString());
            result.putString("stylesheetOriginRequests","stylesheet="+correctRequests.get()+" documentDecoy="+wrongRequests.get());
            require(referenceOk,"Controlled stylesheet-origin oracle mismatch "+refColors);
            require(nativeOk && correctRequests.get()>0 && wrongRequests.get()==0,
                "Native external stylesheet origin lost: native="+actual+" reference="+refColors+" requests="+correctRequests+"/"+wrongRequests);
            result.putString("stylesheetOrigin","AURORA_ANDROID_STYLESHEET_ORIGIN_OK five native layout cases and independent WebView, no decoy requests");
        }finally{stopped.set(true);documentServer.close();cssServer.close();docHost.join(1500);styleHost.join(1500);}
    }

    private static int colorDelta(int a,int b) {
        return Math.max(Math.abs((a>>>16&255)-(b>>>16&255)),Math.max(Math.abs((a>>>8&255)-(b>>>8&255)),Math.abs((a&255)-(b&255))));
    }
    private int[] arcCrop(Activity owner,View surface, float density) throws Exception {
        Rect bounds=new Rect();onMainBounded(()->setScreenBounds(surface,bounds));
        int width=Math.round(240*density),height=Math.round(120*density);
        int x=bounds.left+Math.round(16*density),y=bounds.top+Math.round(32*density);
        android.graphics.Bitmap shot=getUiAutomation().takeScreenshot();
        require(x>=0&&y>=0&&x+width<=shot.getWidth()&&y+height<=shot.getHeight()
            &&x+width<=bounds.right&&y+height<=bounds.bottom,"SVG oracle crop must fit actual viewport");
        int[] pixels=new int[width*height];shot.getPixels(pixels,0,width,x,y,width,height);shot.recycle();return pixels;
    }
    private void verifySignedSvgArcs(Activity screen,EditText address,View canvas,Bundle result)throws Exception {
        // Exact original Linux synthetic controls, never actual DuckDuckGo artwork.
        final String flags="<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 240 120\"><defs><marker id=\"arrow\" markerWidth=\"8\" markerHeight=\"8\" refX=\"7\" refY=\"4\" orient=\"auto\" markerUnits=\"userSpaceOnUse\"><path d=\"M0 0L8 4 0 8Z\" fill=\"#e03040\"/></marker></defs>\n<g fill=\"#3040d0\"><path d=\"M30 20 A18 18 0 0 0 12 38Z\"/></g><g transform=\"translate(55 0)\" fill=\"#45dcb4\"><path d=\"M30 20 A18 18 0 0 1 12 38Z\"/></g><g transform=\"translate(110 0)\" fill=\"#e03040\"><path d=\"M30 20 A18 18 0 1 0 12 38Z\"/></g><g transform=\"translate(165 0)\" fill=\"#f2c14e\"><path d=\"M30 20 A18 18 0 1 1 12 38Z\"/></g>\n<path d=\"M20 82 A22 12 35 0 0 66 85\" fill=\"none\" stroke=\"#3040d0\" stroke-width=\"4\" marker-end=\"url(#arrow)\"/>\n<path d=\"M86 82 A22 12 -35 0 1 132 85\" fill=\"none\" stroke=\"#45dcb4\" stroke-width=\"4\" marker-end=\"url(#arrow)\"/>\n<path d=\"M108 110 A0 10 0 0 1 152 110\" fill=\"none\" stroke=\"#3040d0\" stroke-width=\"3\"/><path d=\"M150 70 A12 10 0 1 1 150 70\" fill=\"none\" stroke=\"#e03040\" stroke-width=\"3\"/>\n<path d=\"M170 82 A8 5 35 0 1 224 90L224 106 170 106Z\" fill=\"#a0e020\"/>\n</svg>";
        final String opacity="<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 240 120\"><defs><clipPath id=\"window\"><path clip-rule=\"evenodd\" d=\"M0 0H240V120H0Z M102 48H138V72H102Z\"/></clipPath></defs><g clip-path=\"url(#window)\"><path fill=\"#f2c14e\" fill-rule=\"evenodd\" d=\"M15 8 C40 4 46 50 74 25 S105 12 110 35 Q95 62 65 52 T15 45 Z M25 20 C38 12 44 30 33 36 Z\"/><path fill=\"#45dcb4\" d=\"M140 12 a22 12 30 0 1 42 20 22 12 30 0 1 -42 -20Z M165 10a12 18 -25 1 0 24 0 12 18 -25 1 0 -24 0Z\"/><g opacity=\".8\"><path fill=\"#3040d0\" d=\"M15 75C45 58 72 70 90 105L15 112Z\"/><path fill=\"#e03040\" d=\"M42 75a28 10 15 1 1 52 12a28 10 15 1 1 -52 -12Z\"/></g><path fill=\"#fff\" d=\"M145 65a18 18 0 1 0 36 0 18 18 0 1 0 -36 0Z\"/><path fill=\"#14213d\" d=\"M149 65a14 14 0 1 0 28 0 14 14 0 1 0 -28 0Z\"/><path fill=\"#a0e020\" d=\"M194.5 76.5c12.3.4 26.5-5.2 30.5.5s-3.5 16.5-15.5 23.5l-16.5 6.5z m5.2-.6a4.5 4.5 0 014.5 4.5 4.5 4.5 0 01-4.5-4.5z\"/></g></svg>";
        java.net.ServerSocket hostSocket=new java.net.ServerSocket(0,4,java.net.InetAddress.getByName("127.0.0.1"));
        java.util.concurrent.atomic.AtomicBoolean stopped=new java.util.concurrent.atomic.AtomicBoolean();
        Thread host=localFixtureHost(hostSocket,stopped,path->{
            if("/flags.svg".equals(path))return new LocalReply("image/svg+xml",flags);
            if("/opacity.svg".equals(path))return new LocalReply("image/svg+xml",opacity);
            if("/flags.html".equals(path)||"/opacity.html".equals(path)){
                String fixture=path.startsWith("/flags")?"flags":"opacity";
                return new LocalReply("text/html","<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
                    +"<style>body{margin:0;background:white}h1{font-size:16px;margin:0;height:24px}"
                    +".arc{position:absolute;left:16px;top:32px;width:240px;height:120px;background:#fff url('/"+fixture+".svg') no-repeat center/100%}</style>"
                    +"<h1>Native signed arc "+fixture+"</h1><div class='arc'></div>");
            }
            return null;
        });
        try{
            float density=screen.getResources().getDisplayMetrics().density;
            int width=Math.round(240*density),height=Math.round(120*density);
            org.json.JSONArray reports=new org.json.JSONArray();
            for(String fixture:new String[]{"flags","opacity"}){
                tapView(view(screen,"Comparison mode Aurora",Button.class));
                onMainBounded(()->address.setText("http://127.0.0.1:"+hostSocket.getLocalPort()+"/"+fixture+".html"));
                onMainBounded(()->view(screen,"Compare address",Button.class).performClick());
                waitForSurface(canvas,"Native signed arc "+fixture,30);
                checkDarkAppearance(screen,null,"ddg-arc-"+fixture+"-native");
                int[] actual=arcCrop(screen,canvas,density);
                tapView(view(screen,"Comparison mode Reference",Button.class));
                long deadline=SystemClock.uptimeMillis()+20000;
                while(SystemClock.uptimeMillis()<deadline&&!comparisonStatus(screen,"referenceStatus").contains("Listo"))SystemClock.sleep(150);
                require(comparisonStatus(screen,"referenceStatus").contains("Listo"),"Signed arc WebView oracle unavailable");
                WebView reference=view(screen,"Android WebView reference",WebView.class);
                checkDarkAppearance(screen,null,"ddg-arc-"+fixture+"-reference");
                int[] expected=arcCrop(screen,reference,density);
                int severe=0,interior=0,interiorErrors=0,actualColored=0,expectedColored=0;
                for(int y=0;y<height;y++)for(int x=0;x<width;x++){
                    int at=y*width+x,delta=colorDelta(actual[at],expected[at]);
                    if(delta>64)severe++;
                    if(colorDelta(actual[at],0xffffffff)>64)actualColored++;
                    if(colorDelta(expected[at],0xffffffff)>64)expectedColored++;
                    if(x<2||y<2||x+2>=width||y+2>=height)continue;
                    boolean flat=true;
                    for(int dy=-2;dy<=2&&flat;dy++)for(int dx=-2;dx<=2;dx++)
                        if(colorDelta(expected[at],expected[(y+dy)*width+x+dx])>8){flat=false;break;}
                    if(flat){interior++;if(delta>16)interiorErrors++;}
                }
                org.json.JSONObject metric=new org.json.JSONObject();
                metric.put("fixture",fixture);metric.put("pixels",actual.length);metric.put("severeGt64",severe);
                metric.put("flatInterior",interior);metric.put("interiorGt16",interiorErrors);
                metric.put("actualColored",actualColored);metric.put("referenceColored",expectedColored);reports.put(metric);
                result.putString("nativeArcReport",reports.toString());
                require(actualColored>2000&&expectedColored>2000&&interior>10000,"Signed arc fixture must contain real geometry and independent oracle");
                require(interiorErrors<=2 && severe<300,"Native signed arc differs from independent SVG oracle: "+metric);
            }
            result.putString("nativeSignedArcs","AURORA_ANDROID_NATIVE_SIGNED_ARCS_OK "+reports);
        }finally{stopped.set(true);hostSocket.close();host.join(1500);}
    }

    private static boolean closeRgb(int actual,int expected,int tolerance) {
        return Math.abs((actual>>>16&255)-(expected>>>16&255))<=tolerance &&
            Math.abs((actual>>>8&255)-(expected>>>8&255))<=tolerance &&
            Math.abs((actual&255)-(expected&255))<=tolerance;
    }
    private static int countColorInCssRect(android.graphics.Bitmap image,Rect bounds,float density,int x,int y,int w,int h,int rgb) {
        int count=0;
        for(int py=Math.max(0,bounds.top+Math.round(y*density));py<Math.min(image.getHeight(),bounds.top+Math.round((y+h)*density));py++)
            for(int px=Math.max(0,bounds.left+Math.round(x*density));px<Math.min(image.getWidth(),bounds.left+Math.round((x+w)*density));px++)
                if((image.getPixel(px,py)&0xffffff)==rgb)count++;
        return count;
    }

    /** A game's continuous animation need not ever reach Looper idle. */
    private void onMainBounded(Runnable operation) {
        if(Looper.myLooper()==Looper.getMainLooper()){operation.run();return;}
        CountDownLatch done=new CountDownLatch(1);
        final Throwable[] failure={null};
        Runnable task=()->{try{operation.run();}catch(Throwable error){failure[0]=error;}finally{done.countDown();}};
        require(uiHandler.post(task),"Could not schedule main thread test action");
        try {
            if(!done.await(10,TimeUnit.SECONDS)){
                uiHandler.removeCallbacks(task);
                throw new AssertionError("Main thread did not complete a test action within 10 seconds");
            }
        }catch(InterruptedException interrupted){Thread.currentThread().interrupt();throw new AssertionError(interrupted);}
        if(failure[0]!=null)throw new AssertionError("Main-thread action failed",failure[0]);
    }
    private void memoryPhase(String name) {
        Runtime java=Runtime.getRuntime();
        phase(name+" javaUsed="+(java.totalMemory()-java.freeMemory())+" nativeAllocated="+Debug.getNativeHeapAllocatedSize()+" pssKiB="+Debug.getPss());
    }

    /** Standalone real native game startup and interaction on a fresh AVD. */
    private void runSunnySuite() {
        Bundle result=new Bundle();Activity main=null,lab=null;int code=Activity.RESULT_OK;
        try {
            memoryPhase("sunny-main-launch");
            main=startActivitySync(new Intent().setClassName(PACKAGE,PACKAGE+".MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            lab=openMenu(main,"Lua Playground",PACKAGE+".LabActivity");
            require(findType(lab.getWindow().getDecorView(),WebView.class)==null,"Sunny must render in Aurora, not WebView");
            Spinner examples=view(lab,"Lua examples",Spinner.class);
            View surface=view(lab,"Aurora native renderer",View.class);
            require(examples!=null&&surface!=null,"Missing native Sunny viewport");
            final boolean diagnosticSoftware = "sunny-software".equals(suite);
            final boolean alternateHardware = "sunny-alt-hardware".equals(suite);
            onMainBounded(() -> {
                if (diagnosticSoftware) surface.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
                int expected = diagnosticSoftware ? View.LAYER_TYPE_SOFTWARE : View.LAYER_TYPE_HARDWARE;
                require(surface.getLayerType() == expected, "Unexpected Sunny Canvas layer type");
            });
            phase(diagnosticSoftware ? "AURORA_ANDROID_SUNNY_SOFTWARE_LAYER" : alternateHardware
                    ? "AURORA_ANDROID_SUNNY_ALT_HARDWARE_LAYER" : "AURORA_ANDROID_SUNNY_HARDWARE_LAYER");

            Button expand=view(lab,"Expand preview",Button.class);
            require(expand!=null,"Missing preview expansion");
            onMainBounded(expand::performClick);
            memoryPhase("sunny-catalog-choose");
            choose(examples,"Sunny Cluck");
            memoryPhase("sunny-selection-dispatched");
            waitForSurface(surface,"Sunny Cluck",60);
            waitForSurface(surface,"PLAY",35);
            if(alternateHardware)waitForUi("Sunny alternate hardware-accelerated View",surface::isHardwareAccelerated);
            memoryPhase("sunny-title-ready");
            tapRenderedText(surface,"PLAY");
            memoryPhase("sunny-play-touch-returned");
            waitForSurfaceAbsent(surface,"PLAY","Sunny Cluck",35);
            memoryPhase("sunny-playing");
            waitForGeometryProgress(surface,30);
            memoryPhase("sunny-timer-frames");
            result.putString("sunny", diagnosticSoftware
                    ? "AURORA_ANDROID_SUNNY_SOFTWARE_OK diagnostic-only software Canvas; native title, physical PLAY touch, Lua-driven geometry frames"
                    : alternateHardware
                    ? "AURORA_ANDROID_SUNNY_ALT_HARDWARE_OK alternate emulator hardware Canvas; native title, physical PLAY touch, Lua-driven geometry frames"
                    : "AURORA_ANDROID_SUNNY_CLUCK_OK hardware Canvas; native title, physical PLAY touch, Lua-driven geometry frames");
        }catch(Throwable error){
            phase("sunny-failed:"+error.getClass().getSimpleName()+":"+error.getMessage());
            result.putString("failure",android.util.Log.getStackTraceString(error));code=Activity.RESULT_CANCELED;
        }finally{
            final Activity closeLab=lab,closeMain=main;
            try{onMainBounded(()->{if(closeLab!=null)closeLab.finish();if(closeMain!=null)closeMain.finish();});}
            catch(Throwable error){result.putString("cleanupFailure",android.util.Log.getStackTraceString(error));code=Activity.RESULT_CANCELED;}
        }
        phase("sunny-finish:"+code);finish(code,result);
    }
    private void waitForSurfaceAbsent(View surface,String removed,String retained,int seconds)throws Exception {
        long deadline=SystemClock.uptimeMillis()+seconds*1000L;
        while(SystemClock.uptimeMillis()<deadline){
            String actual=surfaceText(surface);
            if(actual.contains(retained)&&!actual.contains(removed))return;
            SystemClock.sleep(250);
        }
        throw new AssertionError("Sunny PLAY overlay did not disappear after the physical tap");
    }
    private long geometryHash(View surface) {
        final long[] hash={0};
        onMainBounded(()->{
            try {
                Object list=surface.getClass().getMethod("getDisplayList").invoke(surface);
                if(list==null)return;
                long value=1469598103934665603L;
                Class<?> cls=null;java.lang.reflect.Field[] fields=null;java.lang.reflect.Field transform=null;
                int count=0;
                for(Object command:(Iterable<?>)list.getClass().getMethod("commands").invoke(list)){
                    if(command.getClass()!=cls){
                        cls=command.getClass();
                        fields=new java.lang.reflect.Field[]{cls.getField("x"),cls.getField("y"),cls.getField("width"),cls.getField("height"),cls.getField("x2"),cls.getField("y2")};
                        transform=cls.getField("transform");
                    }
                    for(java.lang.reflect.Field f:fields)value=(value^Float.floatToIntBits(f.getFloat(command)))*1099511628211L;
                    for(float n:(float[])transform.get(command))value=(value^Float.floatToIntBits(n))*1099511628211L;
                    count++;
                }
                hash[0]=count==0?0:value;
            }catch(ReflectiveOperationException error){throw new RuntimeException(error);}
        });
        return hash[0];
    }
    private void waitForGeometryProgress(View surface,int seconds) {
        long deadline=SystemClock.uptimeMillis()+seconds*1000L,previous=geometryHash(surface);
        int changes=0;
        while(SystemClock.uptimeMillis()<deadline){
            SystemClock.sleep(350);
            long next=geometryHash(surface);
            if(next!=0&&next!=previous){if(previous!=0)changes++;previous=next;}
            if(changes>=2)return;
        }
        throw new AssertionError("Sunny Lua timer did not produce two subsequent distinct geometry frames");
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
        tapAnchoredMenu(main,main,"screenMenu","Aurora screens",label,className);
    }
    private void tapAnchoredMenu(Activity activity,Object owner,String field,String anchorDescription,String label,String className)throws Exception {
        phase("overflow-wait:" + label);
        Button menu = view(activity,anchorDescription,Button.class);
        require(menu != null, "Missing overflow menu");
        long deadline = SystemClock.uptimeMillis() + 15000;
        Rect anchor = new Rect();
        while (SystemClock.uptimeMillis() < deadline) {
            onMainBounded(() -> {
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
        java.lang.reflect.Field popupField = owner.getClass().getDeclaredField(field);
        popupField.setAccessible(true);
        Rect item = new Rect(), previous = new Rect();
        final String[] diagnostic = { "Popup not shown" };
        int stableSamples = 0;
        deadline = SystemClock.uptimeMillis() + 15000;
        while (SystemClock.uptimeMillis() < deadline) {
            onMainBounded(() -> {
                item.setEmpty();
                try {
                    ListPopupWindow popup = (ListPopupWindow) popupField.get(owner);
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
        SystemClock.sleep(className.contains("Bubble")?150:1500);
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
        // Local visible rectangles are in the view's scrolled content
        // coordinates. WebView's current scroll offset must not be added to
        // its physical screen origin (e.g. y315 + document scroll206).
        localVisible.offset(-view.getScrollX(),-view.getScrollY());
        if(!localVisible.intersect(0,0,view.getWidth(),view.getHeight()))return;
        Rect clip=view.getClipBounds();
        if(clip!=null&&!localVisible.intersect(clip))return;
        int[] location = new int[2]; view.getLocationOnScreen(location);
        // Convert the physical local rectangle into true screen pixels.
        // getGlobalVisibleRect alone is relative to the popup view root.
        bounds.set(localVisible);
        bounds.offset(location[0], location[1]);
        Rect window=new Rect();view.getWindowVisibleDisplayFrame(window);
        if(!window.isEmpty()&&!bounds.intersect(window)){bounds.setEmpty();return;}
        android.view.Display display=view.getDisplay();
        if(display!=null){
            android.graphics.Point size=new android.graphics.Point();display.getRealSize(size);
            if(size.x>0&&size.y>0&&!bounds.intersect(0,0,size.x,size.y))bounds.setEmpty();
        }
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
            onMainBounded(() -> ok[0] = condition.ready());
            if (ok[0]) return;
            SystemClock.sleep(75);
        }
        throw new AssertionError(description);
    }

    private void tapView(View view) {
        require(view != null, "Missing native comparison control");
        Rect bounds = new Rect();
        onMainBounded(() -> setScreenBounds(view, bounds));
        require(!bounds.isEmpty(), "Native comparison control has no screen bounds");
        touchScreen(bounds.centerX(), bounds.centerY());
    }

    private static Object reflectedField(Object owner,String name) {
        if(owner==null)return null;
        try {
            java.lang.reflect.Field field=owner.getClass().getDeclaredField(name);field.setAccessible(true);
            return field.get(owner);
        }catch(ReflectiveOperationException error){throw new RuntimeException(error);}
    }
    private static boolean linkedScrollReady(Activity owner,View canvas,WebView web) {
        Object root=reflectedField(owner,"lastRootScroll");
        if(root==null)return false;
        double maxY=((Number)reflectedField(root,"maxY")).doubleValue();
        float scale=web.getScale();
        double refMax=web.getContentHeight()*scale-web.getHeight();
        return Boolean.TRUE.equals(reflectedField(owner,"linkAttached"))
                &&Boolean.TRUE.equals(reflectedField(owner,"referenceReady"))
                &&Boolean.FALSE.equals(reflectedField(owner,"referenceReflowing"))
                &&Double.isFinite(maxY)&&maxY>40&&Float.isFinite(scale)&&scale>0&&refMax>40
                &&canvas.isShown()&&web.isShown()&&!canvas.isLayoutRequested()&&!web.isLayoutRequested()
                &&Math.abs(((Number)reflectedField(root,"y")).doubleValue()-webCssRootY(web))<3;
    }
    private String readScrollDiagnostic(Activity owner,View canvas,WebView web) {
        final String[] value={""};onMainBounded(()->{
            Object root=reflectedField(owner,"lastRootScroll");
            String rootText=root==null?"null":"gen="+reflectedField(root,"generation")
                    +" x="+reflectedField(root,"x")+" y="+reflectedField(root,"y")
                    +" maxY="+reflectedField(root,"maxY");
            TextView status=view(owner,"Linked comparison scroll status",TextView.class);
            value[0]="aurora{"+rootText+"} webY="+webCssRootY(web)+" scale="+web.getScale()
                    +" webContent="+web.getContentHeight()+" refReady="+reflectedField(owner,"referenceReady")
                    +" linked="+reflectedField(owner,"linkAttached")+" reflow="+reflectedField(owner,"referenceReflowing")
                    +" requested="+reflectedField(owner,"latestRequested")+" applied="+reflectedField(owner,"latestApplied")
                    +" view="+describeBounds(canvas)+" web="+describeBounds(web)
                    +" status="+(status==null?"missing":status.getText());
        });return value[0];
    }
    private void waitLinkedScrollReady(Activity owner,View canvas,WebView web,String label) {
        try {waitForUi("Both scrollable views ready: "+label,()->linkedScrollReady(owner,canvas,web));}
        catch(AssertionError failure){comparisonScrollFailure(owner,canvas,web,label+"-readiness",failure);}
    }
    private void waitLinkedScrollAligned(Activity owner,View canvas,WebView web,double before,String label) {
        try {waitForUi("Linked scrolling physical gesture: "+label,()->alignedAfter(owner,web,before));}
        catch(AssertionError failure){comparisonScrollFailure(owner,canvas,web,label+"-alignment",failure);}
        phase("comparison-scroll-aligned:"+label+":"+readScrollDiagnostic(owner,canvas,web));
    }
    private void comparisonScrollFailure(Activity owner,View canvas,WebView web,String label,AssertionError failure) {
        String evidence=readScrollDiagnostic(owner,canvas,web);
        phase("comparison-scroll-failure:"+label+":"+evidence);
        // Preserve the still-visible comparator for CI before Activity teardown.
        SystemClock.sleep(2000);
        throw new AssertionError(failure.getMessage()+"; "+evidence,failure);
    }
    private double readRootY(Activity owner) {
        final double[] value={Double.NaN};
        onMainBounded(()->value[0]=auroraRootY(owner));
        require(Double.isFinite(value[0]),"Missing engine root scroll snapshot");
        return value[0];
    }
    private static double auroraRootY(Activity owner) {
        try {
            java.lang.reflect.Field field=owner.getClass().getDeclaredField("lastRootScroll");field.setAccessible(true);
            Object scroll=field.get(owner);if(scroll==null)return Double.NaN;
            java.lang.reflect.Field y=scroll.getClass().getDeclaredField("y");y.setAccessible(true);
            return y.getDouble(scroll);
        }catch(ReflectiveOperationException error){throw new RuntimeException(error);}
    }
    private static double webCssRootY(WebView web){
        double scale=web.getScale();
        if(!Double.isFinite(scale)||scale<=0)scale=web.getResources().getDisplayMetrics().density;
        return web.getScrollY()/scale;
    }
    private static boolean alignedAfter(Activity owner,WebView web,double before){
        double y=auroraRootY(owner),reference=webCssRootY(web);
        return Double.isFinite(y)&&y>before+5&&reference>before+5&&Math.abs(y-reference)<3;
    }
    private void swipeViewport(View viewport,float xFraction,float y0,float y1){
        final float[] points=new float[4];
        onMainBounded(()->{
            Rect visible=new Rect();setScreenBounds(viewport,visible);
            require(!visible.isEmpty(),"Cannot swipe a hidden or fully clipped viewport");
            points[0]=points[2]=visible.left+visible.width()*xFraction;
            points[1]=visible.top+visible.height()*y0;
            points[3]=visible.top+visible.height()*y1;
        });
        phase("native-swipe:"+points[0]+","+points[1]+"→"+points[2]+","+points[3]);
        dragScreen(points[0],points[1],points[2],points[3]);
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
    private float[] renderedTextLocation(View surface, String marker) {
        // First pair is the actual visible screen point; third value describes
        // the nearest offscreen text direction if a physical scroll is needed.
        final float[] hit = {Float.NaN, Float.NaN, Float.NaN};
        onMainBounded(() -> {
            try {
                Object list = surface.getClass().getMethod("getDisplayList").invoke(surface);
                if (list == null || !surface.isShown()) return;
                Rect visible=new Rect();if(!surface.getLocalVisibleRect(visible)||visible.isEmpty())return;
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
                    float px=mappedX*density,py=mappedY*density;
                    if(px<=visible.left||px>=visible.right)continue;
                    if(py<=visible.top||py>=visible.bottom){hit[2]=py<=visible.top?-1:1;continue;}
                    hit[0] = where[0] + px; hit[1] = where[1] + py;
                    break;
                }
            } catch (ReflectiveOperationException error) { throw new RuntimeException(error); }
        });
        return hit;
    }

    private float[] awaitRenderedText(View surface,String marker,int seconds) {
        long until=SystemClock.uptimeMillis()+seconds*1000L;
        float[] previous={Float.NaN,Float.NaN,Float.NaN},hit=previous;
        while(SystemClock.uptimeMillis()<until){
            hit=renderedTextLocation(surface,marker);
            if(Float.isFinite(hit[0])&&Float.isFinite(hit[1])&&Float.isFinite(previous[0])
                    &&Math.abs(previous[0]-hit[0])<2&&Math.abs(previous[1]-hit[1])<2)return hit;
            previous=hit;SystemClock.sleep(120);
        }
        return new float[]{Float.NaN,Float.NaN,hit[2]};
    }

    private void revealRenderedText(View surface,String marker) {
        for(int attempt=0;attempt<5;attempt++){
            float[] hit=awaitRenderedText(surface,marker,3);
            if(Float.isFinite(hit[0])&&Float.isFinite(hit[1]))return;
            if(attempt==4)break;
            float direction=Float.isFinite(hit[2])?hit[2]:1;
            phase("native-rendered-text-scroll:"+marker+":attempt="+attempt+":direction="+direction);
            swipeViewport(surface,.55f,direction<0?.22f:.78f,direction<0?.78f:.22f);
        }
        throw new AssertionError("Cannot reveal native text by physical scrolling: "+marker);
    }

    private org.json.JSONObject consoleGeometryProbe(Activity lab,View surface,EditText command,Button execute,String label) {
        Object tools=reflectedField(lab,"devTools");
        final String[] diagnostic={null};
        onMainBounded(()->{
            diagnostic[0]="tab="+reflectedField(tools,"tab")+" generation="+reflectedField(tools,"generation")+
                " viewport="+surface.getWidth()+"x"+surface.getHeight()+" entries="+reflectedField(tools,"consoleEntries");
            command.setText("JSON.stringify({probe:'"+label+"',text:document.getElementById('summon').textContent,y:window.scrollY,"+
                "height:window.innerHeight,top:document.getElementById('summon').getBoundingClientRect().top,bottom:document.getElementById('summon').getBoundingClientRect().bottom})");
            execute.performClick();
        });
        phase("console-before-probe:"+label+":"+diagnostic[0].substring(0,Math.min(1800,diagnostic[0].length())));
        final String[] message={null};
        waitForUi("Actual JS geometry probe result "+label,()->{
            org.json.JSONArray entries=(org.json.JSONArray)reflectedField(tools,"consoleEntries");
            for(int i=entries.length()-1;i>=0;i--){
                org.json.JSONObject entry=entries.optJSONObject(i);
                if(entry==null)continue;String value=entry.optString("message");
                if(value.startsWith("JS ←")&&value.contains(label)){message[0]=value;return execute.isEnabled();}
            }return false;
        });
        phase("console-geometry:"+label+":"+message[0]);
        try{
            String raw=message[0].substring("JS ←".length()).trim();
            if(raw.startsWith("\""))raw=(String)new org.json.JSONTokener(raw).nextValue();
            return new org.json.JSONObject(raw);
        }catch(Exception error){throw new AssertionError("Geometry result is not authentic JSON: "+message[0],error);}
    }
    private void assertConsoleMutation(Activity lab,View surface,EditText command,Button execute,String expected) {
        String label=expected.equals("DevTools OK")?"edit":"restore";
        org.json.JSONObject before=consoleGeometryProbe(lab,surface,command,execute,label+"-before");
        require(expected.equals(before.optString("text")),"Native JS mutation did not update actual DOM: "+before);
        // Preserve full docked rendering and physical scroll whenever possible.
        for(int attempt=0;attempt<5;attempt++){
            double y=before.optDouble("y"),top=before.optDouble("top"),bottom=before.optDouble("bottom");
            double height=before.optDouble("height");
            // A label can span multiple actual text draw commands. Preserve the
            // original joined-display-list assertion, with the real element rect
            // inside the viewport and physical scroll verified independently.
            if(top>=0&&bottom<=height){
                try{
                    String rendered=surfaceText(surface);
                    phase("console-draw-commands:"+label+":"+rendered);
                    waitForSurface(surface,expected,5);
                    phase("console-native-visible:"+label+":"+attempt);
                    checkDarkAppearance(lab,view(lab,"Aurora native DevTools",View.class),"console-"+label);
                    return;
                }catch(Exception error){throw new AssertionError("Native visible element lacks expected joined draw commands: "+before,error);}
            }
            require(Double.isFinite(y)&&Double.isFinite(top)&&Double.isFinite(bottom)&&Double.isFinite(height),"Native geometry incomplete");
            // The marker may lie above the viewport after layout changes. Use
            // actual document rect rather than guessing downward from a culled display list.
            boolean above=bottom<=0;
            swipeViewport(surface,.55f,above?.22f:.78f,above?.78f:.22f);
            org.json.JSONObject after=consoleGeometryProbe(lab,surface,command,execute,label+"-touch-"+attempt);
            require(expected.equals(after.optString("text")),"Mutation lost after real touch");
            phase("console-physical-scroll:"+label+":before="+y+":after="+after.optDouble("y")+":top="+top+":newTop="+after.optDouble("top"));
            before=after;
        }
        // Actual user compact control is a documented short-window fallback,
        // not a claim of full docked parity. Record separate geometry.
        tapView(view(lab,"Collapse DevTools details",Button.class));
        phase("console-compact-viewport:"+label+":"+surface.getWidth()+"x"+surface.getHeight());
        // Preserve original rendered marker check after documented fallback.
        try{waitForSurface(surface,expected,10);checkDarkAppearance(lab,view(lab,"Aurora native DevTools",View.class),"console-"+label);}catch(Exception error){throw new AssertionError(error);}
        tapView(view(lab,"Expand DevTools details",Button.class));
    }
    private void ensureVisibleRuneForPick(Activity owner,View surface) {
        revealInspectorText(owner,surface,"Invocar");
    }
    private void revealInspectorText(Activity owner,View surface,String marker) {
        float[] hit=awaitRenderedText(surface,marker,3);
        if(Float.isFinite(hit[0])&&Float.isFinite(hit[1]))return;
        // Safe system insets can reduce the real native viewport. Reveal the
        // actual rendered marker with physical scrolling; never substitute a
        // DOM-only assertion for the visual mutation check.
        Button pick=view(owner,"Inspect element visually",Button.class);
        boolean wasPicking=pick.isSelected();
        if(wasPicking){
            tapView(pick);
            waitForUi("Inspect temporarily disabled for scrolling",()->!pick.isSelected());
        }
        try{revealRenderedText(surface,marker);}
        finally{if(wasPicking){tapView(pick);waitForUi("Inspect restored after scrolling",pick::isSelected);}}
    }

    private void tapRenderedText(View surface,String marker) {
        float[] hit=awaitRenderedText(surface,marker,15);
        require(Float.isFinite(hit[0])&&Float.isFinite(hit[1]),"No stable visible rendered button text: "+marker+" (offscreen direction "+hit[2]+")");
        phase("native-rendered-text-tap:"+marker+":"+hit[0]+","+hit[1]);
        touchScreen(hit[0],hit[1]);
    }

    private View viewport(Activity owner)throws Exception {
        java.lang.reflect.Field field=owner.getClass().getDeclaredField("viewportFrame");field.setAccessible(true);
        return (View)field.get(owner);
    }
    private void toggleBubbleMenu(Activity owner,String option,String tag)throws Exception {
        tapAnchoredMenu(owner,viewport(owner),"bubbleMenu","Aurora floating menu",option,PACKAGE+"."+tag);
    }
    private void bubbleAction(Activity owner,String option,String tag)throws Exception {
        tapAnchoredMenu(owner,viewport(owner),"actionMenu","Floating Aurora DevTools",option,PACKAGE+"."+tag);
    }
    private void verifyBubbleMain(Activity main)throws Exception {
        Button bubble=view(main,"Floating Aurora DevTools",Button.class);
        require(bubble!=null&&!bubble.isShown(),"Bubble must default off");
        tapOverflow(main,"Mostrar burbuja DevTools",PACKAGE+".BubbleMain");
        waitForUi("Main bubble enabled from menu",bubble::isShown);
        View frame=viewport(main);
        final float[] points=new float[4];
        onMainBounded(()->{
            Rect bounds=new Rect();setScreenBounds(bubble,bounds);
            Rect viewport=new Rect();setScreenBounds(frame,viewport);
            points[0]=bounds.centerX();points[1]=bounds.centerY();
            points[2]=viewport.left+Math.min(30,viewport.width()/4f);points[3]=viewport.centerY();
        });
        dragScreen(points[0],points[1],points[2],points[3]);
        waitForUi("Bubble dragged and docked at left edge",()->bubble.getTranslationX()<frame.getWidth()/3f);

        bubbleAction(main,"Abrir DevTools","BubbleMain");
        View panel=waitDevTools(main);
        waitForUi("In-app floating panel over native viewport",()->panel.isShown()&&panel.getParent()==frame);
        checkDarkAppearance(main,panel,"main-floating");
        final int[] before={0};onMainBounded(()->before[0]=panel.getHeight());
        bubbleAction(main,"Expandir","BubbleMain");
        waitForUi("Floating panel expanded",()->panel.getHeight()>before[0]);
        bubbleAction(main,"Modo normal","BubbleMain");
        waitForUi("Normal panel outside viewport",()->panel.isShown()&&panel.getParent()!=frame);
        bubbleAction(main,"Modo flotante","BubbleMain");
        waitForUi("Floating mode restored",()->panel.isShown()&&panel.getParent()==frame);
        bubbleAction(main,"Minimizar","BubbleMain");
        waitForUi("Minimized to bubble",()->!panel.isShown()&&bubble.isShown());
        bubbleAction(main,"Quitar burbuja","BubbleMain");
        waitForUi("Removed bubble",()->!bubble.isShown());
        tapOverflow(main,"Mostrar burbuja DevTools",PACKAGE+".BubbleMain");
        waitForUi("Bubble recoverable from overflow",bubble::isShown);
    }
    private void verifyBubbleEntry(Activity owner,String tag)throws Exception {
        Button bubble=view(owner,"Floating Aurora DevTools",Button.class);
        require(bubble!=null,"Missing in-app bubble control");
        waitForUi("Bubble preference shared across native screens",bubble::isShown);
        toggleBubbleMenu(owner,"Ocultar burbuja DevTools",tag);
        waitForUi("Bubble disabled via this screen overflow",()->!bubble.isShown());
        toggleBubbleMenu(owner,"Mostrar burbuja DevTools",tag);
        waitForUi("Bubble restored via this screen overflow",bubble::isShown);
        bubbleAction(owner,"Abrir DevTools",tag);
        View panel=waitDevTools(owner);View frame=viewport(owner);
        waitForUi("Floating panel attached to this Aurora viewport",()->panel.isShown()&&panel.getParent()==frame);
        checkDarkAppearance(owner,panel,tag+"-floating");
        bubbleAction(owner,"Minimizar",tag);
        waitForUi("This screen minimizes to its bubble",()->!panel.isShown()&&bubble.isShown());
    }

    private View waitDevTools(Activity owner) {
        waitForUi("Native DevTools panel opened",()->{
            View panel=view(owner,"Aurora native DevTools",View.class);
            View tree=view(owner,"Element tree",ListView.class);
            return panel!=null&&panel.isShown()&&tree!=null&&uiTextContains(tree,"html");
        });
        return view(owner,"Aurora native DevTools",View.class);
    }

    private void checkDarkAppearance(Activity owner,View panel,String name) {
        waitForUi("Theme activity visible",()->owner.getWindow().getDecorView().hasWindowFocus());
        SystemClock.sleep(150);
        onMainBounded(()->{
            if(android.os.Build.VERSION.SDK_INT>=30){
                android.view.WindowInsets insets=owner.getWindow().getDecorView().getRootWindowInsets();
                require(insets!=null,"Window insets delivered");
                android.graphics.Insets safe=insets.getInsets(android.view.WindowInsets.Type.systemBars()|android.view.WindowInsets.Type.displayCutout()|android.view.WindowInsets.Type.ime());
                android.view.ViewGroup content=owner.findViewById(android.R.id.content);
                View root=content.getChildAt(0);
                float density=owner.getResources().getDisplayMetrics().density;
                int baseTop=Math.round((owner.getClass().getSimpleName().equals("MainActivity")?8:4)*density);
                require(root.getPaddingTop()==baseTop+safe.top,"Safe top inset exactly once: "+name+" root="+root.getPaddingTop()+" safe="+safe.top);
            }
            if(panel!=null){
                TextView heading=view(owner,"DevTools heading",TextView.class);
                require(heading!=null&&heading.isShown()&&heading.getLineCount()==1,"Single-line DevTools title");
                Button bubble=view(owner,"Floating Aurora DevTools",Button.class);
                if(panel.getParent()!=null&&panel.getParent().getClass().getName().equals(PACKAGE+".AuroraViewportFrame")&&bubble!=null&&bubble.isShown()){
                    Rect panelBounds=new Rect(),bubbleBounds=new Rect();setScreenBounds(panel,panelBounds);setScreenBounds(bubble,bubbleBounds);
                    require(!Rect.intersects(panelBounds,bubbleBounds),"Floating bubble must not obscure DevTools toolbar or controls");
                }
            }
            require((owner.getWindow().getDecorView().getSystemUiVisibility()&
                (View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR))==0,"Dark system bar icons");
            if(panel!=null)require(panel.getBackground() instanceof android.graphics.drawable.ColorDrawable &&
                ((android.graphics.drawable.ColorDrawable)panel.getBackground()).getColor()==0xff121215,"Dark native DevTools panel");
        });
        waitForUi("Dark capture activity owns window focus",()->owner.getWindow().getDecorView().hasWindowFocus());
        SystemClock.sleep(150); // let SurfaceFlinger present the already-asserted Activity
        android.graphics.Bitmap image=getUiAutomation().takeScreenshot();
        require(image!=null,"Native dark screenshot");
        int dark=0,accent=0;
        for(int y=0;y<image.getHeight();y+=4)for(int x=0;x<image.getWidth();x+=4){
            int rgb=image.getPixel(x,y)&0xffffff;
            if(rgb==0x0a0a0b||rgb==0x121215||rgb==0x17171b||rgb==0x101018)dark++;
            if(rgb==0x2dd4bf||rgb==0xa78bfa)accent++;
        }
        require(dark>20,"Expected actual dark chrome pixels "+name);
        // UiAutomation's shell pipe writes to a shell-owned temporary file.
        // Do not require run-as, root, storage permission or debuggable app.
        require(name.matches("[A-Za-z0-9-]+"),"Fixed screenshot identifier");
        if(android.os.Build.VERSION.SDK_INT<31)throw new AssertionError("Theme evidence shell pipe requires API 31");
        String path="/data/local/tmp/aurora-dark-"+name+".png";
        try{
            java.io.ByteArrayOutputStream png=new java.io.ByteArrayOutputStream();
            require(image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,png),"Encode native screenshot");
            byte[] encoded=png.toByteArray();
            // executeShellCommandRw executes a command directly, not a shell
            // expression; dd's of= argument avoids shell redirection syntax.
            android.os.ParcelFileDescriptor[] pipes=getUiAutomation().executeShellCommandRw("dd of="+path);
            try(java.io.OutputStream out=new android.os.ParcelFileDescriptor.AutoCloseOutputStream(pipes[1])){
                out.write(encoded);
            }
            try(java.io.InputStream in=new android.os.ParcelFileDescriptor.AutoCloseInputStream(pipes[0])){
                while(in.read()!=-1){} // wait for dd exit and flush
            }
            android.os.ParcelFileDescriptor count=getUiAutomation().executeShellCommand("wc -c "+path);
            try(java.io.InputStream in=new android.os.ParcelFileDescriptor.AutoCloseInputStream(count)){
                java.io.ByteArrayOutputStream reply=new java.io.ByteArrayOutputStream();
                for(int octet;(octet=in.read())!=-1;)reply.write(octet);
                String size=reply.toString("UTF-8").trim().split("\\s+")[0];
                require(Integer.parseInt(size)==encoded.length,"Shell screenshot exact byte count");
            }
        }catch(java.io.IOException error){throw new AssertionError(error);}finally{image.recycle();}
        phase("dark-theme:"+name+":dark="+dark+":accent="+accent);
    }

    private void checkDevToolsEntry(Activity owner) {
        View panel=waitDevTools(owner);
        require(findType(panel,WebView.class)==null,"DevTools must be native, not WebView");
        checkDarkAppearance(owner,panel,owner.getClass().getSimpleName()+"-docked");
        tapView(view(owner,"Close Aurora DevTools",Button.class));
        waitForUi("Native DevTools panel closed",()->!panel.isShown());
    }

    /** Exercise the actual native authored-rule edit button, dialog value
     * field and Apply button. Assertion reads the returned computed cascade;
     * no engine mutation or callback is invoked directly by the test. */
    private void verifyNativeStyleEdit(Activity lab,View surface) throws Exception {
        String authorSelector="button", original="#17162a", replacement="#123456";
        final String[] before={null},uaSelector={null},uaDisplay={null};
        onMainBounded(()->{
            before[0]=computedStyle(lab,"color");
            require(before[0]!=null,"Button color missing before edit");
            require(authoredStyle(lab,authorSelector,"color").equals(original),"Expected original authored rune button color");
            org.json.JSONArray rules=selectedStyle(lab).optJSONArray("matched");
            boolean uaLoser=false;
            for(int i=0;rules!=null&&i<rules.length();i++){
                org.json.JSONObject rule=rules.optJSONObject(i);
                if(rule==null||!rule.optString("source").startsWith("user agent"))continue;
                org.json.JSONArray declarations=rule.optJSONArray("declarations");
                for(int k=0;declarations!=null&&k<declarations.length();k++){
                    org.json.JSONObject d=declarations.optJSONObject(k);
                    if(d==null)continue;
                    if("color".equals(d.optString("name"))&&"overridden".equals(d.optString("status"))){
                        TextView crossed=view(lab,"Edit declaration color in "+rule.optString("selector"),TextView.class);
                        require(crossed!=null&&(crossed.getPaintFlags()&android.graphics.Paint.STRIKE_THRU_TEXT_FLAG)!=0,
                                "Actual overridden UA color must be crossed out");
                        uaLoser=true;
                    }
                    if("display".equals(d.optString("name"))&&"winning".equals(d.optString("status"))){
                        uaSelector[0]=rule.optString("selector");uaDisplay[0]=d.optString("value");
                    }
                }
            }
            require(uaLoser&&uaSelector[0]!=null,"UA losing color / winning display provenance missing");
        });
        android.app.UiAutomation automation=getUiAutomation(android.app.UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
        android.accessibilityservice.AccessibilityServiceInfo service=automation.getServiceInfo();
        service.flags|=android.accessibilityservice.AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
                |android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
        automation.setServiceInfo(service);
        applyNativeStyleDialog(lab,automation,"color in "+authorSelector,replacement);
        waitForUi("Actual authored rule and computed color update",()->replacement.equals(authoredStyle(lab,authorSelector,"color"))
                &&computedStyle(lab,"color")!=null&&!before[0].equals(computedStyle(lab,"color")));
        applyNativeStyleDialog(lab,automation,"color in "+authorSelector,original);
        waitForUi("Actual authored rule and computed color restoration",()->original.equals(authoredStyle(lab,authorSelector,"color"))
                &&before[0].equals(computedStyle(lab,"color")));
        applyNativeStyleDialog(lab,automation,"display in "+uaSelector[0],"block");
        waitForUi("Real document-local UA edit changes computed display",()->"block".equals(authoredStyle(lab,uaSelector[0],"display"))
                &&"block".equals(computedStyle(lab,"display")));
        applyNativeStyleDialog(lab,automation,"display in "+uaSelector[0],uaDisplay[0]);
        waitForUi("UA rule and computed display restored",()->uaDisplay[0].equals(authoredStyle(lab,uaSelector[0],"display"))
                &&uaDisplay[0].equals(computedStyle(lab,"display")));
    }

    private static boolean nativeTreeHas(ListView tree,String marker){
        android.widget.ListAdapter adapter=tree.getAdapter();
        if(adapter==null)return false;
        for(int i=0;i<Math.min(250,adapter.getCount());i++){
            View row=adapter.getView(i,null,tree);
            if(uiTextContains(row,marker))return true;
        }
        return false;
    }

    private static org.json.JSONObject selectedStyle(Activity lab){
        Object tools=reflectedField(lab,"devTools");
        return (org.json.JSONObject)reflectedField(tools,"selection");
    }
    private static String computedStyle(Activity lab,String name) {
        org.json.JSONObject selected=selectedStyle(lab);
        org.json.JSONArray computed=selected==null?null:selected.optJSONArray("computed");
        if(computed!=null)for(int i=0;i<computed.length();i++){
            org.json.JSONObject declaration=computed.optJSONObject(i);
            if(declaration!=null&&name.equals(declaration.optString("name")))return declaration.optString("value");
        }
        return null;
    }
    private static String authoredStyle(Activity lab,String selector,String name) {
        org.json.JSONObject selected=selectedStyle(lab);
        org.json.JSONArray matched=selected==null?null:selected.optJSONArray("matched");
        if(matched!=null)for(int i=0;i<matched.length();i++){
            org.json.JSONObject rule=matched.optJSONObject(i);
            if(rule==null||!rule.optBoolean("editable")||!selector.equals(rule.optString("selector")))continue;
            org.json.JSONArray declarations=rule.optJSONArray("declarations");
            if(declarations!=null)for(int k=0;k<declarations.length();k++){
                org.json.JSONObject d=declarations.optJSONObject(k);
                if(d!=null&&name.equals(d.optString("name")))return d.optString("value");
            }
        }
        return "";
    }
    private void applyNativeStyleDialog(Activity lab,android.app.UiAutomation automation,String property,String value) throws Exception {
        TextView edit=view(lab,"Edit declaration "+property,TextView.class);
        require(edit!=null,"Actual direct rule edit affordance absent: "+property);
        onMainBounded(()->{require(edit.performClick(),"Native declaration tap did not respond");});
        android.view.accessibility.AccessibilityNodeInfo field=awaitDialogNode(automation,"CSS value",false);
        Bundle input=new Bundle();
        input.putCharSequence(android.view.accessibility.AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,value);
        require(field.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_SET_TEXT,input),"Native dialog text input failed");
        android.view.accessibility.AccessibilityNodeInfo apply=awaitDialogNode(automation,"Aplicar",true);
        require(apply.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK),"Native dialog apply click failed");
    }
    private android.view.accessibility.AccessibilityNodeInfo awaitDialogNode(android.app.UiAutomation a,String label,boolean byText){
        long deadline=SystemClock.uptimeMillis()+10_000;
        while(SystemClock.uptimeMillis()<deadline){
            android.view.accessibility.AccessibilityNodeInfo root=a.getRootInActiveWindow();
            android.view.accessibility.AccessibilityNodeInfo found=findDialogNode(root,label,byText);
            if(found!=null)return found;
            for(android.view.accessibility.AccessibilityWindowInfo window:a.getWindows()){
                found=findDialogNode(window.getRoot(),label,byText);
                if(found!=null)return found;
            }
            SystemClock.sleep(100);
        }
        throw new AssertionError("Dialog control not accessible: "+label);
    }
    private static android.view.accessibility.AccessibilityNodeInfo findDialogNode(
            android.view.accessibility.AccessibilityNodeInfo node,String label,boolean byText){
        if(node==null)return null;
        CharSequence value=byText?node.getText():node.getContentDescription();
        if(node.isVisibleToUser()){
            if(byText&&("android:id/button1".equals(node.getViewIdResourceName())
                    ||label.equalsIgnoreCase(value==null?"":value.toString()))&&node.isClickable())return node;
            if(!byText&&label.contentEquals(value==null?"":value))return node;
        }
        for(int i=0;i<node.getChildCount();i++){
            android.view.accessibility.AccessibilityNodeInfo found=findDialogNode(node.getChild(i),label,byText);
            if(found!=null)return found;
        }
        return null;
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
        onMainBounded(() -> spinner.setSelection(index));
        // Selection callbacks and display-list production are asynchronous; the caller waits for the actual marker.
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
        onMainBounded(() -> {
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
