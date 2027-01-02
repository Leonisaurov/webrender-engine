package dev.aurora.browser;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.widget.ArrayAdapter;
import android.widget.ListPopupWindow;
import android.graphics.Color;
import android.graphics.Bitmap;
import android.graphics.drawable.BitmapDrawable;
import java.util.concurrent.*;
import com.aurora.runtime.NativeQuickJsRuntime;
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
    private final ArrayList<BrowserTab> tabs=new ArrayList<>();
    private static final int MAX_TABS=3;
    private BrowserTab activeTab;
    private FrameLayout tabHost, shell;
    private LinearLayout tabPanel;
    private boolean resumed;
    private long nextTabId=1;
    private final ThreadPoolExecutor iconExecutor=new ThreadPoolExecutor(1,1,0L,TimeUnit.MILLISECONDS,new ArrayBlockingQueue<>(3),r->{Thread t=new Thread(r,"aurora-tab-icons");t.setDaemon(true);return t;},new ThreadPoolExecutor.AbortPolicy());
    private ListPopupWindow screenMenu;
    private android.app.AlertDialog contextMenu;
    private long contextSerial;
    private void dismissContext(){
        contextSerial++;
        if(contextMenu!=null){contextMenu.dismiss();contextMenu=null;}
    }
    private TextView statusView;
    private TextView surfaceCaption;
    private AuroraSurfaceView surfaceView;
    private AuroraNativePageLoader pageLoader;
    private AuroraDevTools devTools;
    private AuroraUpdates updates;
    private AuroraViewportFrame viewportFrame;
    private String surfaceFixtureResult;
    private String restoredAddress;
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

        shell = new FrameLayout(this);
        shell.setBackgroundColor(SURFACE);
        tabHost=new FrameLayout(this);
        shell.addView(tabHost,new FrameLayout.LayoutParams(-1,-1));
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
        navigation.addView(chromeButton("▤","Open browser tabs",v->showTabPanel()),new LinearLayout.LayoutParams(dp(48),dp(48)));
        chromePanel.addView(navigation,0);
        historyBack.setEnabled(false);historyForward.setEnabled(false);
        FrameLayout.LayoutParams panelParams=new FrameLayout.LayoutParams(-1,-2,Gravity.TOP);
        panelParams.topMargin=dp(60);
        shell.addView(chromePanel,panelParams);
        chromeToggle=chromeButton("☰","Open browser controls",v->setChromeVisible(chromePanel.getVisibility()!=View.VISIBLE));
        chromeToggle.setElevation(dp(18));
        FrameLayout.LayoutParams toggleParams=new FrameLayout.LayoutParams(dp(52),dp(52),Gravity.TOP|Gravity.CENTER_HORIZONTAL);
        toggleParams.topMargin=dp(8);
        shell.addView(chromeToggle,toggleParams);
        setChromeVisible(false);
        AuroraTheme.installSafeInsets(this,shell);
        setContentView(shell);
        addressField.setOnEditorActionListener((textView, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO && event == null) {
                requestNavigation();
                return true;
            }
            if(event!=null&&(event.getKeyCode()==android.view.KeyEvent.KEYCODE_ENTER||
                    event.getKeyCode()==android.view.KeyEvent.KEYCODE_NUMPAD_ENTER)){
                if(event.getAction()==android.view.KeyEvent.ACTION_UP)requestNavigation();
                return true;
            }
            return false;
        });
        createTab(restoredAddress);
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
        historyBack.setEnabled(activeTab!=null&&activeTab.historyIndex>0);
        historyForward.setEnabled(activeTab!=null&&activeTab.historyIndex>=0&&activeTab.historyIndex<activeTab.history.size()-1);
    }
    private void traverseHistory(int delta) {if(activeTab!=null)activeTab.traverseHistory(delta);}
    private void reloadPage(){if(activeTab!=null)activeTab.reloadPage();}
    private void createTab(String address){
        if(tabs.size()>=MAX_TABS){android.widget.Toast.makeText(this,"Límite de 3 pestañas activas",android.widget.Toast.LENGTH_SHORT).show();return;}
        BrowserTab tab=new BrowserTab(nextTabId++);
        tabs.add(tab);activateTab(tab);
        tab.surfaceView.post(()->{if(tab.closed)return;if(isSafeHttpAddress(address))tab.loadAddress(address);else tab.loadBundledAuroraFixture();});
    }
    private void activateTab(BrowserTab tab){
        if(activeTab==tab||tab.closed)return;
        dismissContext();
        hideKeyboard();
        if(activeTab!=null){
            activeTab.devTools.setHostActive(false);
            activeTab.pageLoader.setFrameSchedulingEnabled(false);
            tabHost.removeView(activeTab.root);
        }
        activeTab=tab;
        surfaceView=tab.surfaceView;pageLoader=tab.pageLoader;devTools=tab.devTools;viewportFrame=tab.viewportFrame;
        tabHost.addView(tab.root,new FrameLayout.LayoutParams(-1,-1));
        addressField.setText(tab.address);
        AuroraErrorDetails.status(statusView,tab.status);
        surfaceCaption.setText(tab.caption);
        tab.pageLoader.setFrameSchedulingEnabled(resumed);
        tab.devTools.setHostActive(resumed);
        if(resumed)applyActivePageTheme();
        refreshHistoryControls();
    }
    private void closeTab(BrowserTab tab){
        int index=tabs.indexOf(tab);if(index<0)return;
        dismissContext();
        if(activeTab==tab){hideKeyboard();tab.pageLoader.setFrameSchedulingEnabled(false);tabHost.removeView(tab.root);activeTab=null;surfaceView=null;pageLoader=null;devTools=null;viewportFrame=null;}
        tabs.remove(tab);tab.dispose();
        if(activeTab==null){if(tabs.isEmpty())createTab("");else activateTab(tabs.get(Math.min(index,tabs.size()-1)));}
        showTabPanel();
    }
    private void hideTabPanel(){if(tabPanel!=null){shell.removeView(tabPanel);tabPanel=null;}for(BrowserTab tab:tabs)tab.tabButton=null;}
    private void showTabPanel(){
        hideTabPanel();setChromeVisible(false);
        tabPanel=new LinearLayout(this);tabPanel.setOrientation(LinearLayout.VERTICAL);
        tabPanel.setBackgroundColor(AuroraTheme.PANEL);tabPanel.setElevation(dp(20));tabPanel.setClickable(true);
        tabPanel.setPadding(dp(8),dp(8),dp(8),dp(8));tabPanel.setContentDescription("Browser tabs panel");
        Button close=chromeButton("×","Close browser tabs",v->hideTabPanel());
        tabPanel.addView(close,new LinearLayout.LayoutParams(dp(48),dp(48)));
        Button add=chromeButton("+ Nueva pestaña","New browser tab",v->{createTab("");hideTabPanel();});
        add.setEnabled(tabs.size()<MAX_TABS);
        tabPanel.addView(add,new LinearLayout.LayoutParams(-1,dp(48)));
        for(BrowserTab tab:tabs){
            LinearLayout row=new LinearLayout(this);
            Button open=chromeButton(tab.title(),"Select browser tab "+tab.id,v->{activateTab(tab);hideTabPanel();});
            open.setSingleLine(true);open.setEllipsize(TextUtils.TruncateAt.END);open.setSelected(tab==activeTab);
            tab.tabButton=open;tab.updateTabButton();
            if(tab==activeTab)open.setBackgroundTintList(android.content.res.ColorStateList.valueOf(AuroraTheme.SELECTED));
            row.addView(open,new LinearLayout.LayoutParams(0,dp(52),1));
            row.addView(chromeButton("×","Close browser tab "+tab.id,v->closeTab(tab)),new LinearLayout.LayoutParams(dp(48),dp(52)));
            tabPanel.addView(row);
        }
        FrameLayout.LayoutParams params=new FrameLayout.LayoutParams(Math.min(dp(272),Math.max(dp(180),shell.getWidth()-dp(48))),-1,Gravity.START);
        shell.addView(tabPanel,params);
    }
    @Override public void onBackPressed(){
        if(tabPanel!=null){hideTabPanel();return;}
        if(chromePanel!=null&&chromePanel.isShown()){setChromeVisible(false);return;}
        if(devTools!=null&&devTools.isVisible()){devTools.hide();return;}
        if(activeTab!=null&&activeTab.historyIndex>0){traverseHistory(-1);return;}
        super.onBackPressed();
    }
    @Override public boolean onKeyDown(int keyCode,android.view.KeyEvent event){
        if(keyCode==android.view.KeyEvent.KEYCODE_ESCAPE && (tabPanel!=null || chromePanel.isShown())){
            if(tabPanel!=null)hideTabPanel();else setChromeVisible(false);return true;
        }
        return super.onKeyDown(keyCode,event);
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
                NativeMediaLabOwner.available(this)?new String[]{"Comparison","Lua Playground","DevTools",viewportFrame.bubbleOption(),"Versiones",AuroraPageTheme.MENU,"Media Lab (experimental)","Media Lab HLS (experimental)","Media Lab DASH (experimental)"}:new String[]{"Comparison","Lua Playground","DevTools",viewportFrame.bubbleOption(),"Versiones",AuroraPageTheme.MENU}));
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
            else if (position == 3 && viewportFrame != null) {viewportFrame.toggleBubbleEnabled();setChromeVisible(false);}
            else if (position == 4 && updates != null) {
                String version="Aurora";
                try {version+=" "+getPackageManager().getPackageInfo(getPackageName(),0).versionName;}catch(android.content.pm.PackageManager.NameNotFoundException ignored){}
                new android.app.AlertDialog.Builder(this).setTitle("Versiones").setMessage(version)
                    .setPositiveButton("Buscar actualizaciones",(dialog,which)->updates.check(true))
                    .setNegativeButton("Cerrar",null).show();
            }else if(position==5){setChromeVisible(false);AuroraPageTheme.show(this,this::applyActivePageTheme);}
            else if(position>=6&&position<=8&&activeTab!=null&&NativeMediaLabOwner.available(this)){setChromeVisible(false);activeTab.openMediaLab(position==7?"hls":position==8?"dash":"indexed");}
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

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        outState.putString("address", activeTab==null?"":activeTab.address);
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
        if(activeTab!=null)activeTab.loadAddress(normalized);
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
        super.onResume();resumed=true;
        applyActivePageTheme();
        if(updates!=null)updates.onResume();
        if (devTools != null) devTools.setHostActive(true);
        if (pageLoader != null) pageLoader.setFrameSchedulingEnabled(true);
    }

    @Override
    protected void onPause() {
        resumed=false;hideTabPanel();dismissContext();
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
        dismissContext();
        if(updates!=null)updates.close();
        if (screenMenu != null) screenMenu.dismiss();
        for(BrowserTab tab:tabs)tab.dispose();tabs.clear();iconExecutor.shutdownNow();
        super.onDestroy();
    }
    private void applyActivePageTheme(){BrowserTab tab=activeTab;if(tab!=null&&!tab.closed)tab.pageLoader.applyPageColorScheme(tab.inputCallback());}
    private final class BrowserTab {
        final long id;
        final LinearLayout root;
        private AuroraSurfaceView surfaceView;
        private AuroraNativePageLoader pageLoader;
        private AuroraDevTools devTools;
        private AuroraViewportFrame viewportFrame;
        private final ArrayList<String> history=new ArrayList<>();
        private final ArrayList<Boolean> historyPost=new ArrayList<>();
        private int historyIndex=-1;
        private boolean historyTraversal,closed,showKeyboardAfterTap;
        private String address="",status="Loading Aurora",caption="",pageTitle="";
        private long metadataSerial;private boolean metadataPending,metadataAttempted;
        BrowserTab(long id){
            this.id=id;
            root=new LinearLayout(MainActivity.this);root.setOrientation(LinearLayout.VERTICAL);
            root.setBackgroundColor(SURFACE);
        surfaceView = new AuroraSurfaceView(MainActivity.this);
        surfaceView.setBackgroundColor(Color.WHITE);
        try {
            surfaceView.setDisplayListJson(DisplayList.fixtureJson());
        } catch (org.json.JSONException error) {
            throw new IllegalStateException("Bundled surface fixture is invalid", error);
        }
        LinearLayout.LayoutParams surfaceParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);

        viewportFrame = new AuroraViewportFrame(MainActivity.this,surfaceView);
        root.addView(viewportFrame,surfaceParams);


        pageLoader = new AuroraNativePageLoader(MainActivity.this);
        pageLoader.attachMediaLabSurface(surfaceView);
        devTools = new AuroraDevTools(MainActivity.this, surfaceView, pageLoader);
        devTools.attachBubble(viewportFrame);
        root.addView(devTools.view, new LinearLayout.LayoutParams(-1,0,0.9f));
        surfaceView.setViewportListener((widthCssPx, heightCssPx, density) -> {
            if (!closed && pageLoader != null && widthCssPx > 0 && heightCssPx > 0) {
                pageLoader.setViewport(widthCssPx, heightCssPx, viewportCallback());
            }
        });
        surfaceView.setContextPressListener(this::openContext);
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
                MainActivity.this.inputTapCount++;
                MainActivity.this.lastInputTapX = xCssPx;
                MainActivity.this.lastInputTapY = yCssPx;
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

        }
        private boolean currentContext(long serial,long page){
            return !closed&&activeTab==this&&resumed&&!isFinishing()&&!isDestroyed()&&contextSerial==serial&&pageLoader.isCurrentPage(page);
        }
        private void openContext(float x,float y){
            if(closed||activeTab!=this||!resumed)return;
            dismissContext();
            final long serial=contextSerial,page=pageLoader.contextPageGeneration();
            pageLoader.inspectContext(x,y,new AuroraNativePageLoader.InspectorCallback(){
                @Override public void onResult(String raw){
                    if(!currentContext(serial,page))return;
                    try{showContext(x,y,serial,page,new org.json.JSONObject(raw));}catch(org.json.JSONException ignored){}
                }
                @Override public void onError(String ignored){}
            });
        }
        private boolean sameContext(org.json.JSONObject a,org.json.JSONObject b){
            return a.optLong("generation",-1)==b.optLong("generation",-2)&&a.optLong("node",-1)==b.optLong("node",-2)
                &&a.optBoolean("editable")==b.optBoolean("editable")&&a.optInt("length")==b.optInt("length")
                &&a.optInt("start")==b.optInt("start")&&a.optInt("end")==b.optInt("end")
                &&a.optString("href").equals(b.optString("href"))&&a.optString("selectedText").equals(b.optString("selectedText"));
        }
        private void showContext(float x,float y,long serial,long page,org.json.JSONObject snapshot){
            if(snapshot.optLong("node",-1)<1||snapshot.optLong("generation",-1)<0)return;
            final ArrayList<String> labels=new ArrayList<>();
            final ArrayList<Runnable> actions=new ArrayList<>();
            java.util.function.BiConsumer<String,Runnable> row=(label,action)->{labels.add(label);actions.add(action);};
            if(historyIndex>0&&!historyPost.get(historyIndex-1))row.accept("Atrás",()->traverseHistory(-1));
            if(historyIndex>=0&&historyIndex+1<history.size()&&!historyPost.get(historyIndex+1))row.accept("Adelante",()->traverseHistory(1));
            if(historyIndex<0||!historyPost.get(historyIndex))row.accept("Recargar",this::reloadPage);
            final String href=snapshot.optString("href","");
            if(!href.isEmpty()&&isSafeHttpAddress(href)){
                row.accept("Abrir enlace en nueva pestaña",()->createTab(href));
                row.accept("Copiar enlace",()->copyContextText(href));
            }
            final String selected=snapshot.optString("selectedText","");
            if(snapshot.optBoolean("editable")&&!selected.isEmpty()&&selected.length()<=4096){
                row.accept("Copiar selección",()->copyContextText(selected));
                row.accept("Buscar texto seleccionado",()->createTab("https://html.duckduckgo.com/html/?q="+Uri.encode(selected)));
            }
            if(snapshot.optBoolean("editable")&&snapshot.optInt("length")>0)
                row.accept("Seleccionar todo el campo",()->pageLoader.contextSelectAll(x,y,snapshot.optLong("generation"),snapshot.optLong("node"),snapshot.optInt("length"),inputCallback()));
            row.accept("Inspeccionar elemento",()->devTools.inspectContext(snapshot.optLong("generation"),snapshot.optLong("node")));
            android.app.AlertDialog dialog=new android.app.AlertDialog.Builder(MainActivity.this)
                .setTitle("Acciones de página")
                .setItems(labels.toArray(new String[0]),(d,which)->{
                    if(!currentContext(serial,page)||which<0||which>=actions.size())return;
                    pageLoader.inspectContext(x,y,new AuroraNativePageLoader.InspectorCallback(){
                        @Override public void onResult(String raw){
                            if(!currentContext(serial,page))return;
                            try{if(sameContext(snapshot,new org.json.JSONObject(raw))){contextSerial++;actions.get(which).run();}}catch(org.json.JSONException ignored){}
                        }
                        @Override public void onError(String ignored){}
                    });
                }).setNegativeButton("Cancelar",(d,w)->dismissContext()).create();
            dialog.setOnCancelListener(d->dismissContext());
            dialog.setOnDismissListener(d->{if(contextMenu==dialog)contextMenu=null;});
            contextMenu=dialog;dialog.show();
        }
        private void copyContextText(String text){
            android.content.ClipboardManager clipboard=(android.content.ClipboardManager)getSystemService(Context.CLIPBOARD_SERVICE);
            if(clipboard!=null)clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Aurora",text));
        }

        private Bitmap tabIcon;private Future<?> iconFuture;private Button tabButton;private String iconAddress="";
        String title(){String host=Uri.parse(address).getHost();return (tabIcon==null?"◈ ":"")+(!pageTitle.isEmpty()?pageTitle:host!=null?host:"Aurora")+" · "+id;}
        void updateTabButton(){
            if(tabButton==null)return;
            tabButton.setText(title());
            if(tabIcon==null){tabButton.setCompoundDrawables(null,null,null,null);return;}
            BitmapDrawable icon=new BitmapDrawable(getResources(),tabIcon);icon.setBounds(0,0,dp(24),dp(24));
            tabButton.setCompoundDrawablePadding(dp(6));
            tabButton.setCompoundDrawablesRelative(icon,null,null,null);
        }
        void clearMetadata(){
            metadataSerial++;metadataPending=false;metadataAttempted=false;pageTitle="";iconAddress="";
            if(iconFuture!=null){iconFuture.cancel(true);iconFuture=null;iconExecutor.purge();}
            if(tabIcon!=null){tabIcon.recycle();tabIcon=null;}
            updateTabButton();
        }
        void refreshMetadata(){
            if(closed||metadataPending||metadataAttempted)return;
            metadataPending=true;metadataAttempted=true;final long serial=metadataSerial;
            pageLoader.inspectMetadata(new AuroraNativePageLoader.InspectorCallback(){
                @Override public void onResult(String raw){
                    if(closed||serial!=metadataSerial)return;
                    metadataPending=false;
                    try{
                        org.json.JSONObject json=new org.json.JSONObject(raw);
                        pageTitle=json.optString("title","");updateTabButton();
                        Log.d(LOG_TAG,"TAB_METADATA titleLength="+pageTitle.length()+" head="+json.optBoolean("headFound")+" linkCount="+json.optInt("linkCount")+" candidateCount="+(json.optJSONArray("icons")==null?0:json.optJSONArray("icons").length()));
                        org.json.JSONArray icons=json.optJSONArray("icons");
                        ArrayList<String> candidates=new ArrayList<>();
                        if(icons!=null)for(int i=0;i<Math.min(2,icons.length());i++){
                            String uri=icons.optString(i,"");
                            if(isSafeHttpAddress(uri)&&!uri.isEmpty()&&uri.length()<=2048&&(!address.regionMatches(true,0,"https:",0,6)||uri.regionMatches(true,0,"https:",0,6)))candidates.add(uri);
                        }
                        // Conventional same-origin favicon fallback is a bounded
                        // browser-chrome request, independent of the page guest.
                        final String rootIcon=isSafeHttpAddress(address)
                                ? Uri.parse(address).buildUpon().encodedPath("/favicon.ico").clearQuery().fragment(null).build().toString()
                                : "";
                        if(candidates.isEmpty()&&rootIcon.isEmpty())return;
                        iconFuture=iconExecutor.submit(()->{
                            Bitmap result=null;String selected="";
                            for(String uri:candidates){
                                if(Thread.currentThread().isInterrupted())break;
                                try{result=NativeQuickJsRuntime.loadBrowserIcon(uri);if(result!=null){selected=uri;break;}}catch(Exception ignored){}
                            }
                            if(result==null&&!rootIcon.isEmpty()&&!candidates.contains(rootIcon)&&!Thread.currentThread().isInterrupted()){
                                try{result=NativeQuickJsRuntime.loadBrowserRootIcon(rootIcon);if(result!=null)selected=rootIcon;}catch(Exception ignored){}
                            }
                            final Bitmap decoded=result;final String source=selected;
                            runOnUiThread(()->{
                                if(closed||serial!=metadataSerial||isDestroyed()){if(decoded!=null)decoded.recycle();return;}
                                if(tabIcon!=null)tabIcon.recycle();tabIcon=decoded;iconAddress=source;updateTabButton();
                            });
                        });
                    }catch(org.json.JSONException|RejectedExecutionException error){Log.d(LOG_TAG,"TAB_METADATA_INVALID "+error.getClass().getSimpleName());}
                }
                @Override public void onError(String message){if(serial==metadataSerial){metadataPending=false;Log.d(LOG_TAG,"TAB_METADATA_ERROR "+AuroraErrorDetails.sanitize(message));}}
            });
        }
        void setStatus(String value){status=value;if(activeTab==this)AuroraErrorDetails.status(statusView,value);}
        void setCaption(String value){caption=value;if(activeTab==this)surfaceCaption.setText(value);}
        void traverseHistory(int delta){int target=historyIndex+delta;if(target<0||target>=history.size())return;
            if(historyPost.get(target)){setStatus("This history entry was submitted by POST. Return to the form to submit again.");return;}
            historyIndex=target;historyTraversal=true;String dest=history.get(target);
            if(dest.isEmpty()){historyTraversal=false;loadBundledAuroraFixture();}else loadAddress(dest);
            if(activeTab==this)refreshHistoryControls();}
        void reloadPage(){if(historyIndex<0||address.isEmpty())loadBundledAuroraFixture();else if(historyPost.get(historyIndex)){setStatus("POST response cannot be reloaded automatically. Return to the form to submit again.");}else {historyTraversal=true;loadAddress(address);}}
        void dispose(){if(closed)return;closed=true;clearMetadata();devTools.dispose();pageLoader.close();}
    private void openMediaLab(String format){
        if(closed)return;
        if(activeTab==this)dismissContext();
        clearMetadata();address=NativeMediaLabOwner.PAGE;if(activeTab==this)addressField.setText(address);
        setStatus("Opening experimental bundled Media Lab");
        pageLoader.loadMediaLab(surfaceView.getCssViewportWidth(),surfaceView.getCssViewportHeight(),format,new AuroraNativePageLoader.Callback(){
            @Override public void onDisplayList(DisplayList list){runOnUiThread(()->{if(closed||isFinishing()||isDestroyed())return;surfaceView.setDisplayList(list);setStatus("Aurora experimental Media Lab");setCaption(format.startsWith("http-")?"Controlled loopback AVC/AAC · native decoder · experimental":"Bundled local AVC/AAC · native decoder · experimental");});}
            @Override public void onError(String message){runOnUiThread(()->{if(!closed)showStatusError("Media Lab:",message);});}
            @Override public void onTextInputState(String json){updateTextInputState(json);}
        });
    }
    private void loadBundledAuroraFixture() {
        if (closed) return;
        if(activeTab==this)dismissContext();
        clearMetadata();
        address="";if(activeTab==this)addressField.setText("");
        if(historyIndex<0){history.add("");historyPost.add(false);historyIndex=0;}
        if(activeTab==this)refreshHistoryControls();
        float width = surfaceView.getCssViewportWidth();
        float height = surfaceView.getCssViewportHeight();
        setStatus("Loading the bundled HTML fixture in Aurora…");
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
                        if (!closed && !isFinishing() && !isDestroyed()) showRendererFallback(message);
                    });
                    return;
                }
                runOnUiThread(() -> {
                    if (closed || isFinishing() || isDestroyed()) return;
                    surfaceView.setDisplayList(displayList);
                    setStatus("Aurora fixture verified · " + surfaceFixtureResult);
                    setCaption("Page pixels from Aurora commands on native Android Canvas");
                    refreshMetadata();
                    Log.i(LOG_TAG, "AURORA_ENGINE_RENDER_OK " + report);
                });
            }

            @Override
            public void onError(String message) {
                runOnUiThread(() -> {
                    if (closed || isFinishing() || isDestroyed()) return;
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
        status=label+" "+AuroraErrorDetails.sanitize(message);
        if(activeTab==this){setChromeVisible(true);AuroraErrorDetails.error(MainActivity.this,statusView,label,message);}
        if(devTools!=null)devTools.recordPageError(message);
    }

    private void showRendererFallback(String reason) {
        String safe=AuroraErrorDetails.sanitize(reason);
        Log.e(LOG_TAG, "AURORA_ENGINE_RENDER_FAILED " + safe.substring(0,Math.min(240,safe.length())));
        showStatusError("Aurora fixture load failed:",reason);
        setCaption("Showing deterministic Canvas test fixture; no webpage is loaded");
    }

    private void loadPageFromLink(String address) {
        Uri uri = Uri.parse(address);
        String scheme = uri.getScheme();
        if (uri.getHost() == null || uri.getHost().isEmpty() || uri.getUserInfo() != null
                || scheme == null
                || !(scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))) {
            setStatus("This link uses an unsupported address.");
            return;
        }
        loadAddress(uri.normalizeScheme().toString());
    }

    private void loadAddress(String normalized) {loadAddress(normalized, null, null);}

    private void loadAddress(String normalized, String postBody, String initiator) {
        if(activeTab==this)dismissContext();
        if (closed) {
            setStatus("Aurora navigation is not ready yet.");
            return;
        }
        if(!historyTraversal){
            while(history.size()>historyIndex+1){history.remove(history.size()-1);historyPost.remove(historyPost.size()-1);}
            if(historyIndex<0||postBody!=null||historyPost.get(historyIndex)||!normalized.equals(history.get(historyIndex))){
                history.add(normalized);historyPost.add(postBody!=null);historyIndex=history.size()-1;
                if(history.size()>64){history.remove(0);historyPost.remove(0);historyIndex--;}
            }
        }
        historyTraversal=false;if(activeTab==this)refreshHistoryControls();
        showKeyboardAfterTap = false;
        if(activeTab==this)hideKeyboard();
        try {
            surfaceView.setTextInputState("{\"editable\":false}");
        } catch (org.json.JSONException impossible) {
            throw new AssertionError(impossible);
        }
        InputMethodManager manager = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (manager != null && activeTab==this) manager.restartInput(surfaceView);
        clearMetadata();
        address=normalized;if(activeTab==this)addressField.setText(normalized);
        setStatus("Loading " + normalized + " with Aurora…");
        if(postBody==null) pageLoader.loadAddress(normalized, surfaceView.getCssViewportWidth(),
                surfaceView.getCssViewportHeight(), navigationCallback(normalized));
        else pageLoader.loadFormPost(normalized, postBody, initiator, surfaceView.getCssViewportWidth(),
                surfaceView.getCssViewportHeight(), navigationCallback(normalized));
    }

    private void acceptFormPost(String address, String body, String initiator, long generation) {
        runOnUiThread(() -> {
            if (closed || activeTab != this || isFinishing() || isDestroyed() || !pageLoader.isCurrentPage(generation)) return;
            Uri target=Uri.parse(address);
            if(!isSafeHttpAddress(address)){setStatus("Invalid form destination");return;}
            lastInputNavigationRequest=address;
            loadAddress(target.normalizeScheme().toString(), body, initiator);
        });
    }

    private AuroraNativePageLoader.Callback navigationCallback(String address) {
        return new AuroraNativePageLoader.Callback() {
                    @Override
                    public void onDisplayList(DisplayList displayList) {
                        runOnUiThread(() -> {
                            if (closed || isFinishing() || isDestroyed()) return;
                            surfaceView.setDisplayList(displayList);
                            setStatus("Aurora rendered " + BrowserTab.this.address);
                            if(pageTitle.isEmpty())refreshMetadata();
                            setCaption("Page pixels from Aurora commands on native Android Canvas");
                        });
                    }

                    @Override
                    public void onError(String message) {
                        runOnUiThread(() -> {
                            if (closed || isFinishing() || isDestroyed()) return;
                            showStatusError("Navigation failed:",message);
                        });
                    }
                    @Override public void onFormPostRequested(String target, String body, String initiator, long generation) {
                        acceptFormPost(target, body, initiator, generation);
                    }
                    @Override public void onFormResponseAddress(String finalAddress, long generation) {
                        runOnUiThread(() -> {
                            if(closed || isDestroyed() || !pageLoader.isCurrentPage(generation) || !BrowserTab.this.address.equals(address) ||
                                    historyIndex<0 || !historyPost.get(historyIndex)) return;
                            BrowserTab.this.address=finalAddress;
                            history.set(historyIndex, finalAddress);
                            if(activeTab==BrowserTab.this) addressField.setText(finalAddress);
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
                    if (closed || isFinishing() || isDestroyed()) return;
                    surfaceView.setDisplayList(displayList);
                    if (completionStatus != null) setStatus(completionStatus);
                });
            }

            @Override
            public void onError(String message) {
                runOnUiThread(() -> {
                    if (closed || isFinishing() || isDestroyed()) return;
                    showStatusError("Aurora input failed:",message);
                });
            }

            @Override public void onFormPostRequested(String target, String body, String initiator, long generation) {
                acceptFormPost(target, body, initiator, generation);
            }
            @Override
            public void onNavigationRequested(String address) {
                if(activeTab==BrowserTab.this)lastInputNavigationRequest = address;
                runOnUiThread(() -> loadPageFromLink(address));
            }

            @Override
            public void onTextInputState(String json) {
                updateTextInputState(json);
            }
        };
    }

    private void updateTextInputState(String json) {
        if(activeTab==this)lastTextInputState = json;
        runOnUiThread(() -> {
            if (closed || isFinishing() || isDestroyed() || surfaceView == null) return;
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
            if(activeTab!=this)return;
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
                    if (closed || isFinishing() || isDestroyed()) return;
                    surfaceView.setDisplayList(displayList);
                });
            }

            @Override
            public void onError(String message) {
                runOnUiThread(() -> {
                    if (closed || isFinishing() || isDestroyed()) return;
                    showStatusError("Aurora resize failed:",message);
                });
            }
        };
    }


    }

}