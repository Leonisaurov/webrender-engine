package dev.aurora.browser;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.widget.ArrayAdapter;
import android.widget.ListPopupWindow;
import android.graphics.Color;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.net.Uri;
import android.text.InputType;
import android.text.TextUtils;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.FrameLayout;
import java.util.ArrayList;

/** Small native browser shell with HTTP(S) navigation through Aurora's renderer. */
public final class MainActivity extends Activity {
    private static final String LOG_TAG = "AuroraBrowser";
    private static final int INK = AuroraTheme.TEXT;
    private static final int MUTED = AuroraTheme.MUTED;
    private static final int SURFACE = AuroraTheme.BG;
    private static final int ACCENT = AuroraTheme.ACCENT;

    private EditText addressField;
    private LinearLayout chromePanel;
    private Button chromeToggle, historyBack, historyForward;
    private final ArrayList<String> history = new ArrayList<>();
    private int historyIndex = -1;
    private boolean historyTraversal;
    private ListPopupWindow screenMenu;
    private TextView statusView;
    private TextView surfaceCaption;
    private AuroraSurfaceView surfaceView;
    private AuroraNativePageLoader pageLoader;
    private AuroraDevTools devTools;
    private AuroraUpdates updates;
    private AuroraViewportFrame viewportFrame;
    private String surfaceFixtureResult;
    private String restoredAddress;
    private volatile boolean showKeyboardAfterTap;
    private volatile String lastInputNavigationRequest = "";
    private volatile int inputTapCount;
    private volatile float lastInputTapX;
    private volatile float lastInputTapY;
    private volatile String lastTextInputState = "";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        updates=new AuroraUpdates(this);
        getWindow().setStatusBarColor(SURFACE);
        getWindow().setNavigationBarColor(SURFACE);
        getWindow().getDecorView().setSystemUiVisibility(
                0);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(SURFACE);
        root.setPadding(0, 0, 0, 0);
        FrameLayout shell = new FrameLayout(this);
        shell.setBackgroundColor(SURFACE);
        shell.addView(root,new FrameLayout.LayoutParams(-1,-1));
        chromePanel = new LinearLayout(this);
        chromePanel.setOrientation(LinearLayout.VERTICAL);
        chromePanel.setBackgroundColor(AuroraTheme.PANEL);
        chromePanel.setPadding(dp(8),dp(4),dp(8),dp(4));
        chromePanel.setElevation(dp(16));
        chromePanel.setClickable(true);
        chromePanel.setContentDescription("Browser navigation panel");

        LinearLayout addressRow = new LinearLayout(this);
        addressRow.setOrientation(LinearLayout.HORIZONTAL);
        addressRow.setGravity(Gravity.CENTER_VERTICAL);

        addressField = new EditText(this);
        addressField.setSingleLine(true);
        addressField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        addressField.setImeOptions(EditorInfo.IME_ACTION_GO);
        addressField.setHint("https://example.com/");
        addressField.setText(savedInstanceState == null
                ? "" : savedInstanceState.getString("address", ""));
        restoredAddress = savedInstanceState == null ? "" : savedInstanceState.getString("address", "");
        addressField.setContentDescription("Web address");
        addressRow.addView(addressField, new LinearLayout.LayoutParams(0, dp(52), 1));

        Button loadButton = new Button(this);
        loadButton.setText("Load");
        loadButton.setAllCaps(false);
        loadButton.setTextColor(AuroraTheme.ON_ACCENT);
        loadButton.setBackgroundTintList(android.content.res.ColorStateList.valueOf(ACCENT));
        loadButton.setContentDescription("Load the HTTP or HTTPS address with Aurora");
        addressRow.addView(loadButton, new LinearLayout.LayoutParams(dp(88), dp(48)));
        Button overflow = new Button(this);
        overflow.setText("⋮");
        overflow.setTextSize(25);
        overflow.setContentDescription("Aurora screens");
        overflow.setMinWidth(0);
        overflow.setMinimumWidth(0);
        overflow.setPadding(0, 0, 0, 0);
        overflow.setOnClickListener(view -> showScreenMenu(overflow));
        addressRow.addView(overflow, new LinearLayout.LayoutParams(dp(44), dp(48)));
        chromePanel.addView(addressRow, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        statusView = new TextView(this);
        statusView.setContentDescription("Aurora status");
        statusView.setTextColor(MUTED);
        statusView.setTextSize(13);
        statusView.setSingleLine(true);
        statusView.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        statusView.setPadding(dp(4), dp(6), dp(4), dp(8));
        surfaceFixtureResult = AuroraSurfaceFixtureTest.run();
        Log.i(LOG_TAG, "SURFACE_FIXTURE_TEST " + surfaceFixtureResult);
        AuroraErrorDetails.status(statusView,surfaceFixtureResult
                + " · loading the bundled Aurora fixture");
        chromePanel.addView(statusView, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        surfaceView = new AuroraSurfaceView(this);
        surfaceView.setBackgroundColor(Color.WHITE);
        try {
            surfaceView.setDisplayListJson(DisplayList.fixtureJson());
        } catch (org.json.JSONException error) {
            throw new IllegalStateException("Bundled surface fixture is invalid", error);
        }
        LinearLayout.LayoutParams surfaceParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);

        viewportFrame = new AuroraViewportFrame(this,surfaceView);
        root.addView(viewportFrame,surfaceParams);

        surfaceCaption = new TextView(this);
        surfaceCaption.setText("Native Canvas fixture · waiting for the Aurora bridge");
        surfaceCaption.setTextColor(INK);
        surfaceCaption.setTextSize(12);
        surfaceCaption.setGravity(Gravity.CENTER);
        surfaceCaption.setPadding(dp(4), dp(8), dp(4), dp(4));
        chromePanel.addView(surfaceCaption, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        LinearLayout navigation = new LinearLayout(this);
        historyBack = chromeButton("‹","Back in page history",v->traverseHistory(-1));
        historyForward = chromeButton("›","Forward in page history",v->traverseHistory(1));
        Button reload = chromeButton("↻","Reload page",v->reloadPage());
        navigation.addView(historyBack,new LinearLayout.LayoutParams(dp(48),dp(48)));
        navigation.addView(historyForward,new LinearLayout.LayoutParams(dp(48),dp(48)));
        navigation.addView(reload,new LinearLayout.LayoutParams(dp(48),dp(48)));
        chromePanel.addView(navigation,0);
        refreshHistoryControls();
        FrameLayout.LayoutParams panelParams=new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM);
        panelParams.bottomMargin=dp(60);
        shell.addView(chromePanel,panelParams);
        chromeToggle=chromeButton("☰","Open browser controls",v->setChromeVisible(chromePanel.getVisibility()!=View.VISIBLE));
        chromeToggle.setElevation(dp(18));
        FrameLayout.LayoutParams toggleParams=new FrameLayout.LayoutParams(dp(52),dp(52),Gravity.BOTTOM|Gravity.START);
        toggleParams.leftMargin=dp(8);toggleParams.bottomMargin=dp(8);
        shell.addView(chromeToggle,toggleParams);
        setChromeVisible(false);
        AuroraTheme.installSafeInsets(this,shell);
        setContentView(shell);
        loadButton.setOnClickListener(view -> requestNavigation());
        addressField.setOnEditorActionListener((textView, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO) {
                requestNavigation();
                return true;
            }
            return false;
        });
        pageLoader = new AuroraNativePageLoader(this);
        devTools = new AuroraDevTools(this, surfaceView, pageLoader);
        devTools.attachBubble(viewportFrame);
        root.addView(devTools.view, new LinearLayout.LayoutParams(-1,0,0.9f));
        surfaceView.setViewportListener((widthCssPx, heightCssPx, density) -> {
            if (pageLoader != null && widthCssPx > 0 && heightCssPx > 0) {
                pageLoader.setViewport(widthCssPx, heightCssPx, viewportCallback());
            }
        });
        surfaceView.setInputListener(new AuroraSurfaceView.InputListener() {
            @Override
            public void onScroll(float xCssPx, float yCssPx, float deltaXCssPx, float deltaYCssPx,
                                 boolean dispatchWheel, String pointerMovesJson) {
                if (pageLoader != null) {
                    pageLoader.scrollAt(xCssPx, yCssPx, deltaXCssPx, deltaYCssPx,
                            dispatchWheel, pointerMovesJson, scrollCallback());
                }
            }

            @Override
            public void onPointerEvent(String type, float xCssPx, float yCssPx, int buttons,
                                       String pointerEventsJson) {
                if (pageLoader != null) {
                    pageLoader.pointerEvents(type, pointerEventsJson, pointerCallback());
                }
            }

            @Override
            public void onTap(float xCssPx, float yCssPx) {
                inputTapCount++;
                lastInputTapX = xCssPx;
                lastInputTapY = yCssPx;
                if (pageLoader != null) {
                    showKeyboardAfterTap = true;
                    pageLoader.tapAt(xCssPx, yCssPx, tapCallback());
                }
            }

            @Override
            public void onCommitText(String text) {
                if (pageLoader != null) pageLoader.commitText(text, inputCallback());
            }

            @Override
            public void onSetComposingText(String text) {
                if (pageLoader != null) pageLoader.setComposingText(text, inputCallback());
            }

            @Override
            public void onFinishComposingText() {
                if (pageLoader != null) pageLoader.finishComposingText(inputCallback());
            }

            @Override
            public void onDeleteSurroundingText(int beforeLength, int afterLength) {
                if (pageLoader != null) pageLoader.deleteSurroundingText(beforeLength, afterLength, inputCallback());
            }

            @Override
            public void onSetTextSelection(int start, int end) {
                if (pageLoader != null) pageLoader.setTextSelection(start, end, inputCallback());
            }

            @Override
            public void onKey(String key, String code) {
                if (pageLoader != null) pageLoader.dispatchKey(key, code, inputCallback());
            }
        });
        surfaceView.post(() -> {
            if (isSafeHttpAddress(restoredAddress)) loadAddress(Uri.parse(restoredAddress).normalizeScheme().toString());
            else loadBundledAuroraFixture();
        });
    }

    private Button chromeButton(String text,String description,View.OnClickListener action) {
        Button button=new Button(this);
        button.setText(text); button.setAllCaps(false); button.setTextColor(INK);
        button.setBackgroundTintList(android.content.res.ColorStateList.valueOf(AuroraTheme.PANEL_2));
        button.setMinWidth(0);button.setMinimumWidth(0);button.setPadding(0,0,0,0);
        button.setContentDescription(description);button.setOnClickListener(action);
        return button;
    }
    private void setChromeVisible(boolean visible) {
        if(!visible && chromePanel.hasFocus())hideKeyboard();
        chromePanel.setVisibility(visible?View.VISIBLE:View.GONE);
        chromeToggle.setContentDescription(visible?"Close browser controls":"Open browser controls");
        chromeToggle.setText(visible?"×":"☰");
    }
    private void refreshHistoryControls() {
        historyBack.setEnabled(historyIndex>0);
        historyForward.setEnabled(historyIndex>=0&&historyIndex<history.size()-1);
    }
    private void traverseHistory(int delta) {
        int target=historyIndex+delta;
        if(target<0||target>=history.size())return;
        historyIndex=target;historyTraversal=true;
        loadAddress(history.get(target));refreshHistoryControls();
    }
    private void reloadPage(){
        if(historyIndex<0)loadBundledAuroraFixture();
        else {historyTraversal=true;loadAddress(history.get(historyIndex));}
    }
    @Override public void onBackPressed(){
        if(chromePanel!=null&&chromePanel.isShown()){setChromeVisible(false);return;}
        if(devTools!=null&&devTools.isVisible()){devTools.hide();return;}
        if(historyIndex>0){traverseHistory(-1);return;}
        super.onBackPressed();
    }
    /** Anchored, keyboard-accessible native list behind the three-dot overflow. */
    private void showScreenMenu(View anchor) {
        if (screenMenu != null) screenMenu.dismiss();
        final ListPopupWindow menu = new ListPopupWindow(this);
        screenMenu = menu;
        menu.setAnchorView(anchor);
        menu.setDropDownGravity(Gravity.END);
        menu.setWidth(dp(208));
        menu.setModal(true);
        menu.setInputMethodMode(ListPopupWindow.INPUT_METHOD_NOT_NEEDED);
        menu.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_list_item_1,
                new String[] {"Comparison", "Lua Playground", "DevTools", viewportFrame.bubbleOption(), "Versiones"}));
        menu.setOnDismissListener(() -> {
            Log.d(LOG_TAG, "AURORA_SCREEN_MENU_DISMISSED");
            if (screenMenu == menu) screenMenu = null;
        });
        menu.setOnItemClickListener((parent, view, position, id) -> {
            // Menu entries are fixed public labels, not document content.
            Log.i(LOG_TAG, "AURORA_SCREEN_MENU_SELECTED " + position + " " + parent.getItemAtPosition(position));
            menu.dismiss();
            if (position == 0) { setChromeVisible(false);startActivity(new Intent(this, ComparisonActivity.class)); }
            else if (position == 1) {setChromeVisible(false); startActivity(new Intent(this, LabActivity.class));}
            else if (position == 2 && devTools != null) {setChromeVisible(false);devTools.toggle();}
            else if (position == 3 && viewportFrame != null) viewportFrame.toggleBubbleEnabled();
            else if (position == 4 && updates != null) {
                String version="Aurora";
                try {version+=" "+getPackageManager().getPackageInfo(getPackageName(),0).versionName;}catch(android.content.pm.PackageManager.NameNotFoundException ignored){}
                new android.app.AlertDialog.Builder(this).setTitle("Versiones").setMessage(version)
                    .setPositiveButton("Buscar actualizaciones",(dialog,which)->updates.check(true))
                    .setNegativeButton("Cerrar",null).show();
            }
        });
        menu.show();
        if (menu.getListView() != null) {
            android.widget.ListView list = menu.getListView();
            list.setContentDescription("Aurora screen choices");
            list.setOnTouchListener((view, event) -> {
                int action = event.getActionMasked();
                if (action == android.view.MotionEvent.ACTION_DOWN || action == android.view.MotionEvent.ACTION_UP
                        || action == android.view.MotionEvent.ACTION_CANCEL) {
                    int position = list.pointToPosition((int) event.getX(), (int) event.getY());
                    Log.d(LOG_TAG, "AURORA_SCREEN_MENU_TOUCH action=" + action + " position=" + position
                            + " x=" + event.getX() + " y=" + event.getY() + " focus=" + list.hasWindowFocus());
                }
                return false; // Stock ListView performs selection and click handling.
            });
            list.post(() -> {
                int[] screen = new int[2]; list.getLocationOnScreen(screen);
                Log.d(LOG_TAG, "AURORA_SCREEN_MENU_SHOWN x=" + screen[0] + " y=" + screen[1]
                        + " width=" + list.getWidth() + " height=" + list.getHeight()
                        + " focus=" + list.hasWindowFocus());
            });
        }
    }

    private void loadBundledAuroraFixture() {
        if (pageLoader == null || surfaceView == null) return;
        float width = surfaceView.getCssViewportWidth();
        float height = surfaceView.getCssViewportHeight();
        AuroraErrorDetails.status(statusView,"Loading the bundled HTML fixture in Aurora…");
        pageLoader.loadBundledFixture(width, height, new AuroraNativePageLoader.Callback() {
            @Override
            public void onDisplayList(DisplayList displayList) {
                String report;
                try {
                    report = AuroraEngineRenderTest.verify(displayList, width, height);
                } catch (RuntimeException error) {
                    String message = error.getMessage() == null
                            ? error.getClass().getSimpleName() : error.getMessage();
                    runOnUiThread(() -> {
                        if (!isFinishing() && !isDestroyed()) showRendererFallback(message);
                    });
                    return;
                }
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    surfaceView.setDisplayList(displayList);
                    AuroraErrorDetails.status(statusView,"Aurora fixture verified · " + surfaceFixtureResult);
                    surfaceCaption.setText("Page pixels from Aurora commands on native Android Canvas");
                    Log.i(LOG_TAG, "AURORA_ENGINE_RENDER_OK " + report);
                });
            }

            @Override
            public void onError(String message) {
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    showRendererFallback(message);
                });
            }

            @Override
            public void onNavigationRequested(String address) {
                runOnUiThread(() -> loadPageFromLink(address));
            }
        });
    }

    private void showStatusError(String label,String message) {
        setChromeVisible(true);
        AuroraErrorDetails.error(this,statusView,label,message);
        if(devTools!=null)devTools.recordPageError(message);
    }

    private void showRendererFallback(String reason) {
        String safe=AuroraErrorDetails.sanitize(reason);
        Log.e(LOG_TAG, "AURORA_ENGINE_RENDER_FAILED " + safe.substring(0,Math.min(240,safe.length())));
        showStatusError("Aurora fixture load failed:",reason);
        surfaceCaption.setText("Showing deterministic Canvas test fixture; no webpage is loaded");
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        outState.putString("address", addressField.getText().toString());
        super.onSaveInstanceState(outState);
    }

    private void requestNavigation() {
        String candidate = addressField.getText().toString().trim();
        if (candidate.isEmpty()) {
            AuroraErrorDetails.status(statusView,"Enter an HTTP or HTTPS address.");
            return;
        }

        if (!candidate.matches("(?i)^https?://.*")) candidate = "https://" + candidate;
        Uri uri = Uri.parse(candidate);
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if (scheme == null || host == null || host.isEmpty()
                || !(scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))
                || uri.getUserInfo() != null) {
            AuroraErrorDetails.status(statusView,"Only valid HTTP or HTTPS addresses without user-info are accepted.");
            return;
        }

        String normalized = uri.normalizeScheme().toString();
        hideKeyboard();
        setChromeVisible(false);
        loadAddress(normalized);
    }

    private void loadPageFromLink(String address) {
        Uri uri = Uri.parse(address);
        String scheme = uri.getScheme();
        if (uri.getHost() == null || uri.getHost().isEmpty() || uri.getUserInfo() != null
                || scheme == null
                || !(scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))) {
            AuroraErrorDetails.status(statusView,"This link uses an unsupported address.");
            return;
        }
        loadAddress(uri.normalizeScheme().toString());
    }

    private void loadAddress(String normalized) {
        if (pageLoader == null || surfaceView == null) {
            AuroraErrorDetails.status(statusView,"Aurora navigation is not ready yet.");
            return;
        }
        if(!historyTraversal){
            while(history.size()>historyIndex+1)history.remove(history.size()-1);
            if(historyIndex<0||!normalized.equals(history.get(historyIndex))){
                history.add(normalized);historyIndex=history.size()-1;
                if(history.size()>64){history.remove(0);historyIndex--;}
            }
        }
        historyTraversal=false;refreshHistoryControls();
        showKeyboardAfterTap = false;
        hideKeyboard();
        try {
            surfaceView.setTextInputState("{\"editable\":false}");
        } catch (org.json.JSONException impossible) {
            throw new AssertionError(impossible);
        }
        InputMethodManager manager = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (manager != null) manager.restartInput(surfaceView);
        addressField.setText(normalized);
        AuroraErrorDetails.status(statusView,"Loading " + normalized + " with Aurora…");
        pageLoader.loadAddress(normalized, surfaceView.getCssViewportWidth(),
                surfaceView.getCssViewportHeight(), navigationCallback(normalized));
    }

    private AuroraNativePageLoader.Callback navigationCallback(String address) {
        return new AuroraNativePageLoader.Callback() {
                    @Override
                    public void onDisplayList(DisplayList displayList) {
                        runOnUiThread(() -> {
                            if (isFinishing() || isDestroyed()) return;
                            surfaceView.setDisplayList(displayList);
                            AuroraErrorDetails.status(statusView,"Aurora rendered " + address);
                            surfaceCaption.setText("Page pixels from Aurora commands on native Android Canvas");
                        });
                    }

                    @Override
                    public void onError(String message) {
                        runOnUiThread(() -> {
                            if (isFinishing() || isDestroyed()) return;
                            showStatusError("Navigation failed:",message);
                        });
                    }
                    @Override
                    public void onNavigationRequested(String nextAddress) {
                        runOnUiThread(() -> loadPageFromLink(nextAddress));
                    }

                    @Override
                    public void onTextInputState(String json) {
                        updateTextInputState(json);
                    }
                };
    }

    private AuroraNativePageLoader.Callback inputCallback() {
        return inputCallback(null);
    }

    private AuroraNativePageLoader.Callback scrollCallback() {
        return inputCallback("Aurora page updated from touch input");
    }

    private AuroraNativePageLoader.Callback pointerCallback() {
        return inputCallback(null);
    }

    private AuroraNativePageLoader.Callback tapCallback() {
        return inputCallback("Aurora page updated from tap input");
    }

    private AuroraNativePageLoader.Callback inputCallback(String completionStatus) {
        return new AuroraNativePageLoader.Callback() {
            @Override
            public void onDisplayList(DisplayList displayList) {
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    surfaceView.setDisplayList(displayList);
                    if (completionStatus != null) AuroraErrorDetails.status(statusView,completionStatus);
                });
            }

            @Override
            public void onError(String message) {
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    showStatusError("Aurora input failed:",message);
                });
            }

            @Override
            public void onNavigationRequested(String address) {
                lastInputNavigationRequest = address;
                runOnUiThread(() -> loadPageFromLink(address));
            }

            @Override
            public void onTextInputState(String json) {
                updateTextInputState(json);
            }
        };
    }

    private void updateTextInputState(String json) {
        lastTextInputState = json;
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed() || surfaceView == null) return;
            boolean wasEditable = surfaceView.isTextInputActive();
            boolean requestedByTap = showKeyboardAfterTap;
            showKeyboardAfterTap = false;
            try {
                surfaceView.setTextInputState(json);
            } catch (org.json.JSONException error) {
                showStatusError("Aurora text input state failed:",error.getMessage());
                return;
            }
            boolean editable = surfaceView.isTextInputActive();
            InputMethodManager manager = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (editable && (!wasEditable || requestedByTap)) {
                surfaceView.requestFocus();
                if (manager != null) {
                    manager.restartInput(surfaceView);
                    manager.showSoftInput(surfaceView, InputMethodManager.SHOW_IMPLICIT);
                }
            } else if (!editable && wasEditable) {
                if (manager != null) manager.hideSoftInputFromWindow(surfaceView.getWindowToken(), 0);
                surfaceView.clearFocus();
            }
        });
    }

    private AuroraNativePageLoader.Callback viewportCallback() {
        return new AuroraNativePageLoader.Callback() {
            @Override
            public void onDisplayList(DisplayList displayList) {
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    surfaceView.setDisplayList(displayList);
                });
            }

            @Override
            public void onError(String message) {
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    showStatusError("Aurora resize failed:",message);
                });
            }
        };
    }

    private static boolean isSafeHttpAddress(String address) {
        if (address == null || address.trim().isEmpty()) return false;
        Uri uri = Uri.parse(address.trim());
        String scheme = uri.getScheme();
        return uri.getHost() != null && !uri.getHost().isEmpty() && uri.getUserInfo() == null
                && scheme != null
                && (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"));
    }

    private void hideKeyboard() {
        View focused = getCurrentFocus();
        if (focused == null) return;
        InputMethodManager manager = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (manager != null) manager.hideSoftInputFromWindow(focused.getWindowToken(), 0);
        focused.clearFocus();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if(updates!=null)updates.onResume();
        if (devTools != null) devTools.setHostActive(true);
        if (pageLoader != null) pageLoader.setFrameSchedulingEnabled(true);
    }

    @Override
    protected void onPause() {
        if(updates!=null)updates.onPause();
        if (devTools != null) devTools.setHostActive(false);
        if (screenMenu != null) screenMenu.dismiss();
        if (pageLoader != null) pageLoader.setFrameSchedulingEnabled(false);
        super.onPause();
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onDestroy() {
        if(updates!=null)updates.close();
        if (screenMenu != null) screenMenu.dismiss();
        if (devTools != null) devTools.dispose();
        if (pageLoader != null) pageLoader.close();
        super.onDestroy();
    }
}
