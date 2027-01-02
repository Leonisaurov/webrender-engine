package dev.aurora.browser;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.drawable.GradientDrawable;
import android.text.InputType;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.widget.HorizontalScrollView;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.widget.CheckBox;
import android.widget.EditText;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
import android.widget.ArrayAdapter;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.AdapterView;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/** Interactive native developer tools for the actual Aurora engine, shared by all three screens. */
final class AuroraDevTools {
    interface VisibilityListener { void onVisibilityChanged(boolean visible); }
    private static final int ACCENT = AuroraTheme.ACCENT;
    private static final int INK = AuroraTheme.TEXT;
    private static final int MUTED = AuroraTheme.MUTED;
    private static final int PAGE_SIZE = 64;
    private static final long ROOT_ID = 0L;

    final LinearLayout view;
    private final Activity activity;
    private final AuroraSurfaceView surface;
    private final AuroraNativePageLoader loader;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final TextView status, selectedText;
    private final LinearLayout domToolbar, breadcrumbs;
    private final Button editDom;
    private final Button pick, collapse;
    private final LinearLayout tabRow;
    private final FrameLayout body;
    private boolean compact;
    private float expandedWeight=0.9f;
    private final Button[] tabs = new Button[3];
    private final ListView treeList;
    private final TreeAdapter treeAdapter = new TreeAdapter();
    private final ScrollView stylesScroll, consoleScroll;
    private final LinearLayout stylesContent, consoleContent, consolePane;
    private final Spinner severity, language;
    private final EditText command;
    private final Button executeCommand;
    private boolean commandRunning, editRunning;
    private final ArrayList<String> commandHistory = new ArrayList<>();
    private int historyCursor;
    private VisibilityListener visibilityListener;
    private AuroraViewportFrame bubbleFrame;
    private ViewGroup normalParent;
    private ViewGroup.LayoutParams normalParams;
    private int normalIndex=-1;
    private boolean floating,expandedPanel,hostAdjusted;
    private boolean visible, picking, disposed, treeRunning, consoleRunning;
    private boolean hostActive=true;
    private int tab, filter;
    private long epoch, selectionSerial, generation = -1;
    private Node selected;
    private JSONObject selection;
    private JSONArray consoleEntries = new JSONArray();
    private final ArrayList<JSONObject> nativeErrors=new ArrayList<>();
    private String consoleSnapshot = "";
    private final Map<Long, TreePage> pages = new HashMap<>();
    private final Set<Long> expanded = new HashSet<>();
    private final Map<Long, Node> selectedPath = new HashMap<>();
    private final ArrayDeque<TreeRequest> treeRequests = new ArrayDeque<>();
    private final Runnable pollConsole = new Runnable() {
        @Override public void run() {
            if (disposed || !visible || !hostActive || tab != 2) return;
            refreshConsole();
            handler.postDelayed(this, 2000);
        }
    };
    private final Runnable refreshBounds = () -> {
        if (visible && selected != null && generation >= 0) selectNode(selected);
    };
    private final View.OnLayoutChangeListener layoutListener = this::onSurfaceLayout;
    private void onSurfaceLayout(View v,int l,int t,int r,int b,int ol,int ot,int or,int ob) {
        if (visible && (r-l != or-ol || b-t != ob-ot)) {
            surface.setInspectorBounds(null);
            handler.removeCallbacks(refreshBounds);
            handler.postDelayed(refreshBounds,225);
        }
    }

    AuroraDevTools(Activity activity, AuroraSurfaceView surface, AuroraNativePageLoader loader) {
        this.activity = activity; this.surface = surface; this.loader = loader;
        view = column();
        view.setBackgroundColor(AuroraTheme.PANEL);
        view.setPadding(dp(6),dp(4),dp(6),dp(4));
        view.setContentDescription("Aurora native DevTools");
        view.setVisibility(View.GONE);

        LinearLayout toolbar = row();
        TextView title = text("DevTools", 15, INK);
        title.setSingleLine(true);title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        title.setContentDescription("DevTools heading");
        title.setTypeface(null, Typeface.BOLD);
        toolbar.addView(title, new LinearLayout.LayoutParams(0,-2,1));
        pick = button("Elegir", "Inspect element visually");
        pick.setOnClickListener(v -> setPicking(!picking));
        pick.setSingleLine(true);pick.setTextSize(12);pick.setPadding(dp(4),0,dp(4),0);
        if(android.os.Build.VERSION.SDK_INT>=26){pick.setAutoSizeTextTypeUniformWithConfiguration(10,12,1,android.util.TypedValue.COMPLEX_UNIT_SP);pick.setTooltipText("Seleccionar elemento");}
        if(android.os.Build.VERSION.SDK_INT>=30)pick.setStateDescription("Selector desactivado");
        pick.setTextColor(INK);pick.setBackgroundTintList(ColorStateList.valueOf(AuroraTheme.PANEL_2));
        toolbar.addView(pick, size(dp(88),dp(42)));
        collapse = button("▾", "Collapse DevTools details");
        collapse.setOnClickListener(v -> setCompact(!compact));
        toolbar.addView(collapse,size(dp(36),dp(42)));
        Button refresh = button("↻", "Refresh DevTools");
        refresh.setTextSize(20);
        refresh.setOnClickListener(v -> refreshCurrent());
        toolbar.addView(refresh, size(dp(40),dp(42)));
        Button close = button("×", "Close Aurora DevTools");
        close.setTextSize(21);
        close.setOnClickListener(v -> hide());
        toolbar.addView(close, size(dp(40),dp(42)));
        view.addView(toolbar, size(-1,-2));

        tabRow = row();
        String[] names = {"Elementos","Estilos","Consola"};
        String[] desc = {"DevTools Elements","DevTools Styles","DevTools Console"};
        for (int i=0; i<3; i++) {
            final int index = i;
            tabs[i] = button(names[i], desc[i]);
            tabs[i].setOnClickListener(v -> selectTab(index));
            tabRow.addView(tabs[i], new LinearLayout.LayoutParams(0,dp(40),1));
        }
        view.addView(tabRow, size(-1,-2));
        status = text("Toca Elegir para inspeccionar.", 11, MUTED);
        status.setContentDescription("DevTools status");
        status.setMaxLines(3);
        view.addView(status, size(-1,-2));
        selectedText = text("Ningún elemento seleccionado", 12, INK);
        selectedText.setTypeface(Typeface.MONOSPACE);
        selectedText.setContentDescription("Inspector selection");
        selectedText.setMaxLines(2);
        view.addView(selectedText, size(-1,-2));

        domToolbar=row();
        domToolbar.setPadding(dp(4),dp(2),dp(4),dp(2));
        HorizontalScrollView trail=new HorizontalScrollView(activity);
        trail.setHorizontalScrollBarEnabled(false);
        trail.setFillViewport(false);
        breadcrumbs=row();trail.addView(breadcrumbs);
        domToolbar.addView(trail,new LinearLayout.LayoutParams(0,dp(34),1));
        editDom=button("Editar","Edit selected DOM node");
        editDom.setOnClickListener(v->openDomActions());
        domToolbar.addView(editDom,size(dp(66),dp(34)));
        view.addView(domToolbar,size(-1,-2));
        renderBreadcrumbs();

        body = new FrameLayout(activity);
        treeList = new ListView(activity);
        treeList.setContentDescription("Element tree");
        treeList.setDivider(null);
        treeList.setAdapter(treeAdapter);
        treeList.setItemsCanFocus(true);
        body.addView(treeList, new FrameLayout.LayoutParams(-1,-1));

        stylesScroll = new ScrollView(activity);
        stylesScroll.setContentDescription("Element styles");
        stylesContent = column();
        stylesScroll.addView(stylesContent, new ScrollView.LayoutParams(-1,-2));
        body.addView(stylesScroll, new FrameLayout.LayoutParams(-1,-1));

        consolePane = column();
        severity = new Spinner(activity);
        severity.setContentDescription("Console severity filter");
        configureConsoleSpinner(severity,new String[]{"Todos los mensajes","Errores","Avisos","Información / log","Depuración"});
        consolePane.addView(severity,size(-1,dp(38)));
        consoleScroll = new ScrollView(activity);
        consoleScroll.setContentDescription("Console entries");
        consoleContent = column();
        severity.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onNothingSelected(AdapterView<?> parent) {}
            @Override public void onItemSelected(AdapterView<?> parent, View item, int position, long id) {
                filter = position; renderConsole(false);
            }
        });
        consoleScroll.addView(consoleContent, new ScrollView.LayoutParams(-1,-2));
        consolePane.addView(consoleScroll, new LinearLayout.LayoutParams(-1,0,1));
        LinearLayout consoleToolbar=row();
        language=new Spinner(activity);
        language.setContentDescription("Console language");
        configureConsoleSpinner(language,new String[]{"JS","Lua"});
        language.setSelection(activity instanceof LabActivity?1:0);
        // Keep enough measured content width for Lua plus native arrow/padding.
        consoleToolbar.addView(language,size(dp(82),dp(42)));
        Button previous=button("↑","Previous console command");
        previous.setOnClickListener(v->navigateHistory(-1));
        consoleToolbar.addView(previous,size(dp(34),dp(42)));
        Button next=button("↓","Next console command");
        next.setOnClickListener(v->navigateHistory(1));
        consoleToolbar.addView(next,size(dp(34),dp(42)));
        executeCommand=button("Ejecutar","Execute console command");
        executeCommand.setOnClickListener(v->submitCommand());
        consoleToolbar.addView(executeCommand,new LinearLayout.LayoutParams(0,dp(42),1));
        consolePane.addView(consoleToolbar,size(-1,-2));
        command=new EditText(activity);
        command.setHint("Expresión o comando…");
        command.setContentDescription("Console command");
        command.setTypeface(Typeface.MONOSPACE);
        command.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        command.setTextSize(13);
        command.setMinLines(1);command.setMaxLines(3);
        consolePane.addView(command,size(-1,-2));
        body.addView(consolePane,new FrameLayout.LayoutParams(-1,-1));
        view.addView(body,new LinearLayout.LayoutParams(-1,0,1));
        selectTab(0);
        renderStyles();
        renderConsole(false);

        loader.setInspectorLifecycle(new AuroraNativePageLoader.InspectorLifecycle() {
            @Override public void onPageLoading() { clearForNavigation(); }
            @Override public void onPageReady() { if (visible) refreshCurrent(); }
        });
        surface.addOnLayoutChangeListener(layoutListener);
    }

    void attachBubble(AuroraViewportFrame frame) {
        bubbleFrame=frame;
        frame.setTools(this);
        frame.setToolsOpen(visible);
    }
    void setVisibilityListener(VisibilityListener listener) { visibilityListener = listener; }
    boolean isVisible() { return visible; }
    boolean isFloating() { return floating; }
    boolean isExpanded() { return expandedPanel; }
    void toggle() { if (visible) hide(); else {floating=false;show();} }
    void showFloating() { floating=true;show(); }
    void toggleExpandedFromBubble() {
        if(!visible) {expandedPanel=true;showFloating();return;}
        expandedPanel=!expandedPanel;setCompact(false);
    }
    void switchFloatingMode() {
        if(!visible) {floating=!floating;show();return;}
        if(bubbleFrame==null)return;
        restoreHost();
        floating=!floating;
        movePanel();
        adjustHost();
        setCompact(false);
        refreshCurrent();
    }
    void setHostActive(boolean active) {
        if (disposed || hostActive==active) return;
        hostActive=active;
        if (!active) {
            epoch++; selectionSerial++; treeRunning=false; consoleRunning=false;
            treeRequests.clear();
            handler.removeCallbacks(pollConsole); handler.removeCallbacks(refreshBounds);
        } else if (visible) refreshCurrent();
    }
    void show() {
        if (disposed || visible) return;
        visible = true;
        movePanel();
        if(bubbleFrame!=null)bubbleFrame.setToolsOpen(true);
        view.setVisibility(View.VISIBLE);
        setCompact(false);
        View focused = activity.getCurrentFocus();
        if (focused != null) {
            InputMethodManager ime = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
            if (ime != null) ime.hideSoftInputFromWindow(focused.getWindowToken(),0);
        }
        adjustHost();
        refreshCurrent();
    }
    void hide() {
        if (!visible) return;
        visible = false;
        if(bubbleFrame!=null)bubbleFrame.setToolsOpen(false);
        setPicking(false);
        setCompact(false);
        view.setVisibility(View.GONE);
        resetState();
        loader.clearInspector(new AuroraNativePageLoader.InspectorCallback() {
            @Override public void onResult(String json) {}
            @Override public void onError(String message) {}
        });
        restoreHost();
        if(floating)restoreNormalParent();
    }
    void dispose() {
        if (disposed) return;
        disposed = true; visible = false;
        if(bubbleFrame!=null){bubbleFrame.detachFloatingPanel(view);bubbleFrame.setTools(null);bubbleFrame.setToolsOpen(false);bubbleFrame=null;}
        setPicking(false);
        resetState();
        surface.removeOnLayoutChangeListener(layoutListener);
        loader.setInspectorLifecycle(null);
    }
    private void setPicking(boolean next) {
        picking = next && visible && !disposed;
        pick.setSelected(picking);
        pick.setText(picking ? "✓ Activo" : "Elegir");
        if(android.os.Build.VERSION.SDK_INT>=30)pick.setStateDescription(picking?"Selector activado":"Selector desactivado");
        pick.setBackgroundTintList(ColorStateList.valueOf(picking ? ACCENT : AuroraTheme.PANEL_2));
        pick.setTextColor(picking ? AuroraTheme.ON_ACCENT : INK);
        surface.setInspectorTapListener(picking ? (x,y) -> inspectAt(x,y) : null);
        if (picking) {
            if (tab == 2) selectTab(0);
            setCompact(true);
            status.setText("Toca un elemento. Desactiva el selector para desplazarte y usar la página.");
        } else if (visible) {
            // Keep the viewport large when leaving a compact picker. The user
            // can now scroll to an offscreen element without another reflow;
            // the explicit expand button remains available for details.
            status.setText("Interacción normal · selector desactivado.");
        }
    }
    private void adjustHost() {
        if(!floating&&!hostAdjusted&&visibilityListener!=null){hostAdjusted=true;visibilityListener.onVisibilityChanged(true);}
    }
    private void restoreHost() {
        if(hostAdjusted&&visibilityListener!=null){hostAdjusted=false;visibilityListener.onVisibilityChanged(false);}
    }
    private void rememberNormalParent() {
        if(view.getParent() instanceof LinearLayout) {
            normalParent=(ViewGroup)view.getParent();
            normalIndex=normalParent.indexOfChild(view);
            normalParams=view.getLayoutParams();
        }
    }
    private void restoreNormalParent() {
        if(normalParent==null||view.getParent()==normalParent)return;
        if(bubbleFrame!=null)bubbleFrame.detachFloatingPanel(view);
        if(view.getParent() instanceof ViewGroup)((ViewGroup)view.getParent()).removeView(view);
        normalParent.addView(view,Math.min(normalIndex,normalParent.getChildCount()),normalParams);
        view.setElevation(0);
    }
    private void movePanel() {
        if(floating&&bubbleFrame!=null) {
            rememberNormalParent();
            if(view.getParent()!=bubbleFrame) {
                if(view.getParent() instanceof ViewGroup)((ViewGroup)view.getParent()).removeView(view);
                bubbleFrame.attachFloatingPanel(view,expandedPanel,compact);
            }
        } else {
            floating=false;restoreNormalParent();
        }
    }
    private void setCompact(boolean next) {
        compact=next;
        ViewGroup.LayoutParams raw=view.getLayoutParams();
        if(raw instanceof LinearLayout.LayoutParams) {
            LinearLayout.LayoutParams params=(LinearLayout.LayoutParams)raw;
            params.weight=next?0:(expandedPanel?expandedWeight*1.8f:expandedWeight);
            params.height=next?ViewGroup.LayoutParams.WRAP_CONTENT:0;
            view.setLayoutParams(params);
        }
        collapse.setText(next?"▴":"▾");
        collapse.setContentDescription(next?"Expand DevTools details":"Collapse DevTools details");
        tabRow.setVisibility(next?View.GONE:View.VISIBLE);
        selectedText.setVisibility(next||tab!=1?View.GONE:View.VISIBLE);
        domToolbar.setVisibility(next||tab!=0||selected==null?View.GONE:View.VISIBLE);
        body.setVisibility(next?View.GONE:View.VISIBLE);
        if(floating&&bubbleFrame!=null)bubbleFrame.updateFloatingPanel(expandedPanel,next);
    }

    private void resetState() {
        epoch++; selectionSerial++;
        generation = -1; selected = null; selection = null;
        pages.clear(); expanded.clear(); selectedPath.clear(); treeRequests.clear();
        treeRunning = false; consoleRunning = false; commandRunning=false; editRunning=false; executeCommand.setEnabled(true);
        consoleEntries = new JSONArray(); consoleSnapshot = "";
        handler.removeCallbacks(pollConsole); handler.removeCallbacks(refreshBounds);
        surface.setInspectorBounds(null);
        selectedText.setText("Ningún elemento seleccionado"); renderBreadcrumbs();
        rebuildTree(false); renderStyles(); renderConsole(false);
    }
    private void clearForNavigation() {
        nativeErrors.clear(); commandHistory.clear(); historyCursor=0; command.setText("");
        resetState();
        if (visible) status.setText("Cargando documento nuevo…");
    }
    private void selectTab(int next) {
        tab = next;
        for (int i=0;i<3;i++) {
            tabs[i].setSelected(i==next);
            tabs[i].setTextColor(i==next?AuroraTheme.ON_ACCENT:INK);
            tabs[i].setBackgroundTintList(ColorStateList.valueOf(i==next?ACCENT:AuroraTheme.PANEL_2));
        }
        treeList.setVisibility(next==0?View.VISIBLE:View.GONE);
        stylesScroll.setVisibility(next==1?View.VISIBLE:View.GONE);
        consolePane.setVisibility(next==2?View.VISIBLE:View.GONE);
        selectedText.setVisibility(compact||next!=1?View.GONE:View.VISIBLE);
        domToolbar.setVisibility(compact||next!=0||selected==null?View.GONE:View.VISIBLE);
        handler.removeCallbacks(pollConsole);
        if (!visible) return;
        if (next==0) { rebuildTree(true); if (!pages.containsKey(ROOT_ID)) enqueueTree(ROOT_ID,0); }
        if (next==1) { renderStyles(); if (selected!=null) selectNode(selected); }
        if (next==2) { refreshConsole(); handler.postDelayed(pollConsole,2000); }
    }
    private void refreshCurrent() {
        if (!visible || disposed || !hostActive) return;
        if (tab==2) {
            refreshConsole();
            handler.removeCallbacks(pollConsole);
            handler.postDelayed(pollConsole,2000);
            return;
        }
        // Invalidate pending tree/selection responses, but preserve the selected
        // element ID and expand paths within this document generation.
        epoch++; selectionSerial++; treeRunning=false; consoleRunning=false;
        pages.clear(); treeRequests.clear();
        if (selected != null && generation >= 0) selectNode(selected);
        enqueueTree(ROOT_ID,0);
        status.setText("Actualizando elementos…");
        rebuildTree(true);
    }

    private static final class Node {
        final long id; final int index; final String tag,label,text; final boolean hasChildren,textOnly; final JSONArray attributes; final boolean truncated;
        Node(JSONObject json) {
            id=json.optLong("id",-1); index=Math.max(0,json.optInt("index",0));
            tag=json.optString("tag","element"); label=json.optString("label",tag); text=json.optString("text","");
            attributes=json.optJSONArray("attributes");truncated=json.optBoolean("attributesTruncated",false);
            textOnly=json.optBoolean("textOnly",false);hasChildren=json.optBoolean("hasChildren",false)&&!textOnly;
        }
        String markup() { return textOnly ? label + text + "</" + tag + ">" : label; }
    }
    private static final class TreePage {
        final TreeMap<Integer,Node> nodes = new TreeMap<>();
        final Set<Integer> offsets = new HashSet<>();
        int total = -1;
    }
    private static final class TreeRequest {
        final long parent; final int offset;
        TreeRequest(long parent, int offset) { this.parent=parent; this.offset=offset; }
    }

    private void enqueueTree(long parent, int offset) {
        if (!visible || disposed || !hostActive || offset<0) return;
        TreePage page = pages.get(parent);
        if (page != null && page.offsets.contains(offset)) return;
        for (TreeRequest pending : treeRequests)
            if (pending.parent==parent && pending.offset==offset) return;
        treeRequests.addLast(new TreeRequest(parent,offset));
        drainTree();
    }
    private void drainTree() {
        if (!visible || disposed || !hostActive || treeRunning || treeRequests.isEmpty()) return;
        TreeRequest request=treeRequests.removeFirst();
        TreePage known=pages.get(request.parent);
        if (known!=null && known.offsets.contains(request.offset)) { drainTree(); return; }
        if (request.parent!=ROOT_ID && generation<0) { treeRequests.clear(); enqueueTree(ROOT_ID,0); return; }
        final long token=epoch;
        treeRunning=true;
        AuroraNativePageLoader.InspectorCallback callback = new AuroraNativePageLoader.InspectorCallback() {
            @Override public void onResult(String raw) {
                if (!current(token)) return;
                treeRunning=false;
                try {
                    Object value = new JSONTokener(raw).nextValue();
                    if (!(value instanceof JSONObject)) { staleSelection(); return; }
                    JSONObject json = (JSONObject)value;
                    long next = json.getLong("generation");
                    if (generation>=0 && next!=generation) {
                        pages.clear(); expanded.clear(); selectedPath.clear(); treeRequests.clear();
                        selected=null; selection=null; surface.setInspectorBounds(null);
                        selectedText.setText("Ningún elemento seleccionado"); renderStyles();
                    }
                    generation=next;
                    TreePage page=pages.get(request.parent);
                    if (page==null) { page=new TreePage(); pages.put(request.parent,page); }
                    page.total=json.optInt("total",-1);
                    page.offsets.add(request.offset);
                    JSONArray items=json.getJSONArray("nodes");
                    for(int i=0;i<items.length();i++) {
                        Node node=new Node(items.getJSONObject(i));
                        if (node.id>=0) page.nodes.put(node.index,node);
                    }
                    status.setText(picking ? "Selector activo · toca la vista Aurora." : "Árbol de elementos actualizado.");
                    rebuildTree(selected!=null);
                } catch(Exception error) { status.setText("Inspector: "+error.getMessage()); }
                drainTree();
            }
            @Override public void onError(String message) {
                if (!current(token)) return;
                treeRunning=false; status.setText("Inspector: "+message); drainTree();
            }
        };
        if (request.parent==ROOT_ID) loader.inspectRoot(callback);
        else loader.inspectChildren(generation,request.parent,request.offset,callback);
    }

    private boolean current(long token) { return visible && !disposed && hostActive && token==epoch; }

    void inspectContext(long generation,long id) {
        if(disposed)return;
        show(); selectTab(0); setPicking(false);
        loader.inspectSelect(generation,id,selectionCallback());
    }
    private void inspectAt(float x,float y) {
        if (!visible || disposed || !hostActive) return;
        status.setText("Inspeccionando elemento…");
        surface.setInspectorBounds(null);
        loader.inspectAt(x,y,selectionCallback());
    }
    private void selectNode(Node node){selectNode(node,false);}
    private void selectNode(Node node,boolean context) {
        if (!visible || disposed || !hostActive || generation<0 || node==null) return;
        loader.inspectSelect(generation,node.id,selectionCallback(context));
    }
    private AuroraNativePageLoader.InspectorCallback selectionCallback(){return selectionCallback(false);}
    private AuroraNativePageLoader.InspectorCallback selectionCallback(boolean context) {
        final long token=epoch, order=++selectionSerial;
        return new AuroraNativePageLoader.InspectorCallback() {
            @Override public void onResult(String raw) {
                if (!current(token) || order!=selectionSerial) return;
                try {
                    Object value=new JSONTokener(raw).nextValue();
                    if (!(value instanceof JSONObject)) { staleSelection(); return; }
                    applySelection((JSONObject)value);
                    if(context&&selected!=null)openDomActions(true);
                } catch(Exception error) { status.setText("Inspector: "+error.getMessage()); }
            }
            @Override public void onError(String message) {
                if(current(token)&&order==selectionSerial)status.setText("Inspector: "+message);
            }
        };
    }

    private void staleSelection() {
        selected=null; selection=null; selectedPath.clear(); expanded.clear(); pages.clear(); treeRequests.clear();
        generation=-1; surface.setInspectorBounds(null); selectedText.setText("Ningún elemento seleccionado");
        renderStyles(); rebuildTree(false);
        status.setText("Elemento no disponible. Actualiza para consultar el documento.");
    }
    private void applySelection(JSONObject json) throws Exception {
        long next=json.getLong("generation");
        if(generation!=next) {
            generation=next; pages.clear(); expanded.clear(); treeRequests.clear();
        }
        selected=new Node(json.getJSONObject("selected"));
        selection=json;
        if(compact && picking)setCompact(false);
        selectedText.setText(syntax(selected));
        selectedPath.clear();
        long parent=ROOT_ID;
        JSONArray ancestors=json.optJSONArray("ancestors");
        if(ancestors!=null) for(int i=0;i<ancestors.length();i++) {
            Node ancestor=new Node(ancestors.getJSONObject(i));
            selectedPath.put(parent,ancestor);
            expanded.add(ancestor.id);
            enqueueTree(parent,ancestor.index/PAGE_SIZE*PAGE_SIZE);
            parent=ancestor.id;
        }
        selectedPath.put(parent,selected);
        renderBreadcrumbs();
        enqueueTree(parent,selected.index/PAGE_SIZE*PAGE_SIZE);
        JSONObject bounds=json.optJSONObject("bounds");
        RectF rect=null;
        if(bounds!=null) {
            double x=bounds.optDouble("x",Double.NaN), y=bounds.optDouble("y",Double.NaN),
                   w=bounds.optDouble("width",Double.NaN), h=bounds.optDouble("height",Double.NaN);
            if(Double.isFinite(x)&&Double.isFinite(y)&&Double.isFinite(w)&&Double.isFinite(h)&&w>0&&h>0)
                rect=new RectF((float)x,(float)y,(float)(x+w),(float)(y+h));
        }
        surface.setInspectorBounds(rect);
        status.setText("Elemento seleccionado · "+selected.tag);
        rebuildTree(true); renderStyles();
    }

    private void toggleNode(Node node) {
        if(!node.hasChildren)return;
        if(expanded.remove(node.id)) rebuildTree(false);
        else {
            expanded.add(node.id); enqueueTree(node.id,0); rebuildTree(false);
        }
    }
    private static final class Row {
        final Node node; final int depth; final long parent; final int offset; final String message; final boolean closing;
        Row(Node node,int depth){this.node=node;this.depth=depth;parent=0;offset=-1;message=null;closing=false;}
        Row(long parent,int offset,int depth,String message){node=null;this.depth=depth;this.parent=parent;this.offset=offset;this.message=message;closing=false;}
        Row(String close,int depth){node=null;this.depth=depth;parent=0;offset=-1;message=close;closing=true;}
    }
    private void appendChildren(ArrayList<Row> out,long parent,int depth) {
        if(depth>80||out.size()>5000)return;
        TreePage page=pages.get(parent);
        TreeMap<Integer,Node> items=new TreeMap<>();
        if(page!=null)items.putAll(page.nodes);
        Node pinned=selectedPath.get(parent);
        if(pinned!=null)items.put(pinned.index,pinned);
        if(items.isEmpty()) {
            if(page==null)out.add(new Row(parent,0,depth,"Cargando… / ver elementos"));
            return;
        }
        int previous=-1;
        for(Map.Entry<Integer,Node> entry:items.entrySet()) {
            if(entry.getKey()>previous+1)
                out.add(new Row(parent,(previous+1)/PAGE_SIZE*PAGE_SIZE,depth,"… ver elementos anteriores"));
            Node node=entry.getValue();
            out.add(new Row(node,depth));
            if(expanded.contains(node.id)&&node.hasChildren){
                appendChildren(out,node.id,depth+1);
                if(!node.tag.startsWith("#"))out.add(new Row("</"+node.tag+">",depth));
            }
            previous=entry.getKey();
            if(out.size()>5000)break;
        }
        if(page==null||page.total>previous+1)
            out.add(new Row(parent,(previous+1)/PAGE_SIZE*PAGE_SIZE,depth,"… ver más elementos"));
    }
    private void rebuildTree(boolean reveal) {
        ArrayList<Row> rows=new ArrayList<>();
        appendChildren(rows,ROOT_ID,0);
        treeAdapter.rows=rows; treeAdapter.notifyDataSetChanged();
        if(reveal&&selected!=null&&tab==0) {
            final long id=selected.id;
            // Resolve the anchor against the latest paged rows after layout;
            // anchoring to the previous row left the actual picked element
            // below the bottom on short docked screens.
            treeList.post(()->{
                if(!visible||compact||tab!=0||selected==null||selected.id!=id)return;
                for(int i=0;i<treeAdapter.rows.size();i++){
                    Row row=treeAdapter.rows.get(i);
                    if(row.node!=null&&row.node.id==id){treeList.setSelectionFromTop(i,0);break;}
                }
            });
        }
    }
    private final class TreeAdapter extends BaseAdapter {
        ArrayList<Row> rows=new ArrayList<>();
        @Override public int getCount(){return rows.size();}
        @Override public Object getItem(int position){return rows.get(position);}
        @Override public long getItemId(int position){return position;}
        @Override public View getView(int position,View reused,ViewGroup parent) {
            Row item=rows.get(position);
            LinearLayout line=row();
            line.setMinimumHeight(dp(44));line.setGravity(Gravity.TOP);
            line.setPadding(dp(Math.min(72,item.depth*10)),0,dp(2),0);
            if(item.node==null) {
                TextView more=text(item.message,12,item.closing?MUTED:ACCENT); more.setPadding(dp(item.closing?37:6),dp(7),dp(4),dp(7));
                if(item.closing)more.setTypeface(Typeface.MONOSPACE);
                else more.setOnClickListener(v->enqueueTree(item.parent,item.offset));
                line.addView(more,new LinearLayout.LayoutParams(-1,-2));
                return line;
            }
            Node node=item.node;
            Button arrow=button(node.hasChildren?(expanded.contains(node.id)?"▾":"▸"):" ",
                    (expanded.contains(node.id)?"Collapse ":"Expand ")+node.label);
            arrow.setTextColor(MUTED);
            arrow.setBackgroundTintList(ColorStateList.valueOf(Color.TRANSPARENT));
            arrow.setEnabled(node.hasChildren);
            arrow.setOnClickListener(v->toggleNode(node));
            line.addView(arrow,size(dp(39),dp(44)));
            TextView label=text("",13,INK); label.setText(syntax(node));
            label.setTypeface(Typeface.MONOSPACE); label.setGravity(Gravity.CENTER_VERTICAL);label.setPadding(dp(2),dp(6),dp(4),dp(6));label.setMinHeight(dp(44));
            label.setContentDescription("Inspect "+node.label);
            label.setOnClickListener(v->selectNode(node));
            label.setOnLongClickListener(v->{if(selected!=null&&selected.id==node.id)openDomActions(true);else selectNode(node,true);return true;});
            line.addView(label,new LinearLayout.LayoutParams(0,-2,1));
            if(selected!=null&&node.id==selected.id) { line.setBackgroundColor(AuroraTheme.SELECTED); label.setTypeface(Typeface.MONOSPACE,Typeface.BOLD); }
            return line;
        }
    }

    private void appendSyntax(SpannableStringBuilder out,String value,int color) {
        int start=out.length();out.append(value);
        if(out.length()>start)out.setSpan(new ForegroundColorSpan(color),start,out.length(),Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
    }
    private String quoteHtmlAttribute(String value){
        // Attribute markup is HTML, not JSON: keep slash and ordinary
        // characters, while escaping only characters significant in HTML.
        return "\""+value.replace("&","&amp;").replace("\"","&quot;").replace("<","&lt;").replace(">","&gt;")+"\"";
    }
    private CharSequence syntax(Node node) {
        SpannableStringBuilder out=new SpannableStringBuilder();
        if(node.tag.startsWith("#")){appendSyntax(out,node.markup(),MUTED);return out;}
        // Palette is legible on Aurora's dark inspector surface. Text itself keeps normal contrast.
        appendSyntax(out,"<"+node.tag,ACCENT);
        if(node.attributes!=null)for(int i=0;i<node.attributes.length();i++){
            JSONObject attribute=node.attributes.optJSONObject(i);if(attribute==null)continue;
            appendSyntax(out," "+attribute.optString("name"),AuroraTheme.WARNING);
            appendSyntax(out,"=",MUTED);
            appendSyntax(out,quoteHtmlAttribute(attribute.optString("value"))+(attribute.optBoolean("truncated")?"…":""),INK);
        }
        if(node.truncated)appendSyntax(out," …",MUTED);
        appendSyntax(out,">",ACCENT);
        if(node.textOnly){appendSyntax(out,node.text,INK);appendSyntax(out,"</"+node.tag+">",ACCENT);}
        return out;
    }
    private void renderBreadcrumbs(){
        breadcrumbs.removeAllViews();
        domToolbar.setVisibility(compact||tab!=0||selected==null?View.GONE:View.VISIBLE);
        if(selection==null||selected==null){TextView empty=text("DOM",13,MUTED);empty.setPadding(dp(8),0,dp(8),0);breadcrumbs.addView(empty);editDom.setEnabled(false);return;}
        JSONArray ancestors=selection.optJSONArray("ancestors");
        if(ancestors!=null)for(int i=0;i<ancestors.length();i++){
            JSONObject obj=ancestors.optJSONObject(i);if(obj==null)continue;
            Node ancestor=new Node(obj);Button b=button(ancestor.tag,"Inspect ancestor "+ancestor.tag);
            b.setOnClickListener(v->selectNode(ancestor));breadcrumbs.addView(b,size(-2,dp(34)));
            TextView separator=text("›",13,MUTED);breadcrumbs.addView(separator);
        }
        TextView item=text(selected.tag,13,ACCENT);item.setPadding(dp(8),0,dp(8),0);breadcrumbs.addView(item);
        JSONObject policy=selection.optJSONObject("domPolicy");
        boolean editable=policy!=null&&(policy.optBoolean("canAdd")||policy.optBoolean("canRename")||policy.optBoolean("canDelete"));
        editable=editable||selected.truncated;
        if(!editable&&selected.attributes!=null)for(int i=0;i<selected.attributes.length();i++){
            JSONObject a=selected.attributes.optJSONObject(i);if(a!=null&&a.optBoolean("editable"))editable=true;
        }
        editDom.setEnabled(editable);
        if(breadcrumbs.getParent() instanceof HorizontalScrollView){HorizontalScrollView h=(HorizontalScrollView)breadcrumbs.getParent();h.post(()->h.fullScroll(View.FOCUS_RIGHT));}
    }
    private void openDomActions(){openDomActions(false);}
    private void openDomActions(boolean context){
        if(selected==null||selection==null||editRunning)return;
        Node node=selected;JSONObject policy=selection.optJSONObject("domPolicy");
        if(policy==null)return;
        ArrayList<String> labels=new ArrayList<>();ArrayList<Runnable> actions=new ArrayList<>();
        if(node.attributes!=null)for(int i=0;i<node.attributes.length();i++){
            JSONObject a=node.attributes.optJSONObject(i);if(a==null||!a.optBoolean("editable"))continue;
            labels.add(a.optString("name")+" = "+a.optString("value"));actions.add(()->openDomDialog(node,a,"attribute"));
        }
        if(policy.optBoolean("canAdd")){labels.add("Añadir atributo");actions.add(()->openDomDialog(node,null,"attribute"));}
        if(policy.optBoolean("canRename")){labels.add("Cambiar etiqueta");actions.add(()->openDomDialog(node,null,"rename"));}
        if(policy.optBoolean("canDelete")){labels.add("Eliminar nodo");actions.add(()->openDomDialog(node,null,"delete"));}
        if(context||node.truncated){
            if(node.attributes!=null&&node.attributes.length()>0){labels.add("Ver atributos completos");actions.add(()->openAttributeDetails(node,0,0));}
            if(node.hasChildren){labels.add(expanded.contains(node.id)?"Contraer nodo":"Expandir nodo");actions.add(()->toggleNode(node));}
            if(!node.tag.startsWith("#")&&!node.truncated){labels.add("Copiar etiqueta visible");actions.add(()->{
                android.content.ClipboardManager clipboard=(android.content.ClipboardManager)activity.getSystemService(Context.CLIPBOARD_SERVICE);
                if(clipboard!=null)clipboard.setPrimaryClip(android.content.ClipData.newPlainText("DOM",syntax(node).toString()));
            });}
        }
        if(labels.isEmpty())return;
        new AlertDialog.Builder(activity).setTitle((context?"Nodo · ":"Editar nodo · ")+node.tag)
            .setItems(labels.toArray(new String[0]),(d,index)->actions.get(index).run()).setNegativeButton("Cancelar",null).show();
    }
    private void openAttributeDetails(Node node,int index,int offset){
        if(selected==null||selected.id!=node.id)return;
        final long token=epoch,document=generation;
        loader.inspectAttributeDetails(document,node.id,index,offset,new AuroraNativePageLoader.InspectorCallback(){
            @Override public void onResult(String raw){
                if(!current(token)||generation!=document||selected==null||selected.id!=node.id)return;
                try{
                    JSONObject attr=new JSONObject(raw);
                    LinearLayout fields=column();fields.setPadding(dp(16),dp(8),dp(16),dp(8));
                    TextView name=text(attr.getString("name")+" =",14,AuroraTheme.WARNING);name.setTextIsSelectable(true);fields.addView(name,size(-1,-2));
                    TextView value=text(quoteHtmlAttribute(attr.optString("value")),13,INK);value.setTypeface(Typeface.MONOSPACE);value.setTextIsSelectable(true);fields.addView(value,size(-1,-2));
                    ScrollView scroll=new ScrollView(activity);scroll.addView(fields);
                    int total=attr.optInt("total"),totalValue=attr.optInt("totalValue"),next=attr.optInt("nextOffset",-1);
                    AlertDialog.Builder builder=new AlertDialog.Builder(activity).setTitle("Atributo "+(index+1)+"/"+total+" · "+(offset+1)+"–"+Math.min(totalValue,offset+attr.optString("value").length())).setView(scroll).setNegativeButton("Cerrar",null);
                    if(next>=0)builder.setPositiveButton("Continuar valor",(d,w)->openAttributeDetails(node,index,next));
                    else if(index+1<total)builder.setPositiveButton("Siguiente atributo",(d,w)->openAttributeDetails(node,index+1,0));
                    if(attr.optBoolean("editable"))builder.setNeutralButton("Editar",(d,w)->openDomDialog(node,attr,"attribute"));
                    else if(offset>0||index>0)builder.setNeutralButton("Anterior",(d,w)->openAttributeDetails(node,offset>0?index:index-1,Math.max(0,offset-4096)));
                    builder.show();
                }catch(Exception ex){status.setText("Atributos: "+ex.getMessage());}
            }
            @Override public void onError(String message){if(current(token))status.setText("Atributos: "+message);}
        });
    }

    private void openDomDialog(Node node,JSONObject attribute,String operation){
        if(selected==null||selected.id!=node.id||editRunning)return;
        long token=epoch,document=generation;
        String originalName=attribute==null?"":attribute.optString("name"),originalValue=attribute==null?"":attribute.optString("value");
        LinearLayout fields=column();fields.setPadding(dp(16),dp(8),dp(16),0);
        EditText name=new EditText(activity);name.setSingleLine(true);name.setContentDescription("DOM edit name");
        name.setHint(operation.equals("rename")?"Etiqueta":"Nombre del atributo");name.setText(operation.equals("rename")?node.tag:originalName);
        EditText value=new EditText(activity);value.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);value.setMaxLines(5);value.setContentDescription("DOM edit value");value.setHint("Valor");value.setText(originalValue);
        if(!operation.equals("delete"))fields.addView(name,size(-1,-2));
        if(operation.equals("attribute"))fields.addView(value,size(-1,-2));
        AlertDialog.Builder builder=new AlertDialog.Builder(activity).setTitle(operation.equals("delete")?"¿Eliminar este nodo?":"Editar DOM")
            .setView(fields).setNegativeButton("Cancelar",null).setPositiveButton("Aplicar",null);
        if(attribute!=null)builder.setNeutralButton("Eliminar atributo",null);
        AlertDialog dialog=builder.create();dialog.setOnShowListener(ignored->{
            View.OnClickListener submit=v->{
                if(!current(token)||generation!=document||selected==null||selected.id!=node.id){dialog.dismiss();return;}
                String action=v==dialog.getButton(AlertDialog.BUTTON_NEUTRAL)?"removeAttribute":operation;
                editRunning=true;dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
                if(attribute!=null)dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setEnabled(false);
                loader.editInspectorDom(document,node.id,action,node.tag,originalName,originalValue,name.getText().toString(),value.getText().toString(),new AuroraNativePageLoader.InspectorCallback(){
                    @Override public void onResult(String raw){
                        editRunning=false;if(!current(token)){dialog.dismiss();return;}
                        try{
                            JSONObject updated=new JSONObject(raw).getJSONObject("selection");
                            epoch++;selectionSerial++;pages.clear();treeRequests.clear();treeRunning=false;expanded.clear();
                            applySelection(updated);enqueueTree(ROOT_ID,0);status.setText("DOM actualizado en la página");
                        }catch(Exception ex){status.setText("DOM: "+ex.getMessage());}
                        dialog.dismiss();
                    }
                    @Override public void onError(String message){
                        editRunning=false;if(!current(token)){dialog.dismiss();return;}
                        if(operation.equals("delete")){status.setText("DOM: "+message);dialog.dismiss();return;}
                        name.setError(message);dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                        if(attribute!=null)dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setEnabled(true);
                    }
                });
            };
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(submit);
            if(attribute!=null)dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(submit);
        });dialog.show();
    }

    private void renderStyles() {
        stylesContent.removeAllViews();
        if(selection==null) {
            stylesContent.addView(text("Selecciona un elemento para consultar sus estilos.",13,MUTED)); return;
        }
        JSONObject box=selection.optJSONObject("bounds");
        if(box!=null) {
            heading(stylesContent,"Caja del elemento");
            code(stylesContent,String.format(Locale.ROOT,"x %.1f · y %.1f · %.1f × %.1f CSS px",
                    box.optDouble("x"),box.optDouble("y"),box.optDouble("width"),box.optDouble("height")));
        }
        heading(stylesContent,"Reglas coincidentes");
        JSONArray matched=selection.optJSONArray("matched");
        if(matched==null||matched.length()==0)stylesContent.addView(text("Sin reglas coincidentes.",12,MUTED));
        else for(int i=0;i<matched.length();i++) {
            JSONObject rule=matched.optJSONObject(i); if(rule==null)continue;
            LinearLayout card=column();
            GradientDrawable border=new GradientDrawable();
            border.setColor(AuroraTheme.PANEL_2);border.setCornerRadius(dp(7));border.setStroke(dp(1),AuroraTheme.LINE);
            card.setBackground(border); card.setPadding(dp(8),dp(5),dp(8),dp(7));
            LinearLayout.LayoutParams cardParams=size(-1,-2);
            cardParams.setMargins(dp(2),dp(4),dp(2),dp(4));
            stylesContent.addView(card,cardParams);
            TextView selector=text(rule.optString("selector","")+" {",13,ACCENT);
            selector.setTypeface(Typeface.MONOSPACE,Typeface.BOLD); selector.setTextIsSelectable(true);
            card.addView(selector,size(-1,-2));
            String source=rule.optString("source","");
            TextView origin=text(source,10,MUTED);origin.setTextIsSelectable(true);
            card.addView(origin,size(-1,-2));
            JSONArray declarations=rule.optJSONArray("declarations");
            if(declarations!=null)for(int j=0;j<declarations.length();j++) {
                JSONObject declaration=declarations.optJSONObject(j); if(declaration==null)continue;
                LinearLayout property=row();
                String cascade=declaration.optString("status","unknown");
                boolean overridden="overridden".equals(cascade),invalid="invalid".equals(cascade);
                TextView value=text(declaration.optString("name","")+": "+declaration.optString("value","")
                        +(declaration.optBoolean("important")?" !important":"")+";",12,overridden||invalid?MUTED:INK);
                value.setTypeface(Typeface.MONOSPACE);
                if(overridden||invalid)value.setPaintFlags(value.getPaintFlags()|android.graphics.Paint.STRIKE_THRU_TEXT_FLAG);
                boolean editable=rule.optBoolean("editable")&&declaration.optBoolean("editable");
                String title=declaration.optString("name")+" in "+rule.optString("selector");
                if(editable) {
                    value.setContentDescription("Edit declaration "+title);
                    value.setOnClickListener(v->showDeclarationEditor(rule,declaration));
                }else value.setTextIsSelectable(true);
                LinearLayout propertyText=column();
                propertyText.addView(value,size(-1,-2));
                String badge="partial".equals(cascade)?"Parcial":"rollback".equals(cascade)?"Revert / revert-layer":
                        invalid?"Inválido":"inherited".equals(cascade)?"Heredado":"initial".equals(cascade)?"Inicial":"";
                if(!badge.isEmpty())propertyText.addView(text(badge,10,MUTED),size(-1,-2));
                property.addView(propertyText,new LinearLayout.LayoutParams(0,-2,1));
                if(editable) {
                    Button edit=button("✎","Edit CSS "+title);
                    edit.setOnClickListener(v->showDeclarationEditor(rule,declaration));
                    property.addView(edit,size(dp(34),dp(34)));
                }
                card.addView(property,size(-1,-2));
            }
            if(rule.optBoolean("editable")) {
                Button add=button("+ Propiedad","Add CSS property to "+rule.optString("selector"));
                add.setOnClickListener(v->showDeclarationEditor(rule,null));
                card.addView(add,size(-1,dp(36)));
            }
            code(card,"}");
        }
        heading(stylesContent,"Estilos calculados");
        JSONArray computed=selection.optJSONArray("computed");
        if(computed!=null)for(int i=0;i<computed.length();i++) {
            JSONObject prop=computed.optJSONObject(i); if(prop!=null)code(stylesContent,prop.optString("name","")+": "+prop.optString("value","")+";");
        }
        if(selection.optBoolean("truncated"))code(stylesContent,"Algunos resultados se limitaron.");
    }

    private void showDeclarationEditor(JSONObject rule,JSONObject declaration) {
        if(selected==null||generation<0||editRunning)return;
        final long document=generation, node=selected.id, ruleId=rule.optLong("ruleId",-1), token=epoch;
        LinearLayout fields=column();fields.setPadding(dp(18),dp(8),dp(18),dp(8));
        EditText property=new EditText(activity);
        property.setSingleLine(true);property.setHint("Propiedad CSS");property.setContentDescription("CSS property");
        property.setText(declaration==null?"":declaration.optString("name"));
        fields.addView(property,size(-1,-2));
        EditText value=new EditText(activity);value.setHint("Valor CSS");value.setContentDescription("CSS value");
        value.setText(declaration==null?"":declaration.optString("value"));fields.addView(value,size(-1,-2));
        CheckBox priority=new CheckBox(activity);priority.setText("!important");
        priority.setChecked(declaration!=null&&declaration.optBoolean("important"));
        fields.addView(priority,size(-1,-2));
        AlertDialog dialog=new AlertDialog.Builder(activity).setTitle(rule.optString("selector"))
                .setView(fields).setNegativeButton("Cancelar",null)
                .setPositiveButton("Aplicar",null).create();
        dialog.setOnShowListener(ignored->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            if(!current(token)||selected==null||selected.id!=node||generation!=document) {dialog.dismiss();return;}
            editRunning=true;
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
            loader.editInspectorStyle(document,node,ruleId,property.getText().toString(),value.getText().toString(),
                    priority.isChecked(),declaration,new AuroraNativePageLoader.InspectorCallback(){
                @Override public void onResult(String raw) {
                    editRunning=false;
                    if(!current(token)){dialog.dismiss();return;}
                    try {
                        JSONObject updated=new JSONObject(raw).getJSONObject("selection");
                        if(selected!=null&&selected.id==node) applySelection(updated);
                        status.setText("Estilos actualizados en la página");
                        dialog.dismiss();
                    } catch(Exception error){status.setText("CSS: "+error.getMessage());dialog.dismiss();}
                }
                @Override public void onError(String message) {
                    editRunning=false;
                    if(!current(token)){dialog.dismiss();return;}
                    value.setError(message);
                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                }
            });
        }));
        dialog.show();
    }

    private void navigateHistory(int direction) {
        historyCursor=Math.max(0,Math.min(commandHistory.size(),historyCursor+direction));
        command.setText(historyCursor==commandHistory.size()?"":commandHistory.get(historyCursor));
        command.setSelection(command.length());
    }

    private void submitCommand() {
        if(commandRunning||!visible||disposed||!hostActive)return;
        String source=command.getText().toString();
        if(source.trim().isEmpty())return;
        if(source.length()>16384){command.setError("Comando demasiado largo");return;}
        String mode=language.getSelectedItemPosition()==0?"js":"lua";
        commandHistory.add(source);if(commandHistory.size()>64)commandHistory.remove(0);
        historyCursor=commandHistory.size();
        command.setText("");commandRunning=true;executeCommand.setEnabled(false);
        status.setText("Ejecutando comando…");
        final long token=epoch;
        loader.evaluateInspector(mode,source,new AuroraNativePageLoader.InspectorCallback(){
            @Override public void onResult(String raw) {
                commandRunning=false;executeCommand.setEnabled(true);
                if(!current(token))return;
                try {
                    JSONObject response=new JSONObject(raw);
                    consoleEntries=response.getJSONArray("entries");consoleSnapshot=consoleEntries.toString();
                    renderConsole(true);consoleScroll.post(()->consoleScroll.fullScroll(View.FOCUS_DOWN));
                    status.setText(response.optBoolean("success")?"Comando ejecutado":"El comando produjo un error");
                    // User commands can change the DOM; discard old tree pages, retain selection for refresh.
                    pages.clear();treeRequests.clear();
                } catch(Exception error){status.setText("Consola: "+error.getMessage());}
            }
            @Override public void onError(String message) {
                commandRunning=false;executeCommand.setEnabled(true);
                if(current(token)) {status.setText("Consola: "+message);recordPageError(message);}
            }
        });
    }
    void onLinkedViewportScroll() {
        if(visible&&selected!=null){surface.setInspectorBounds(null);handler.removeCallbacks(refreshBounds);handler.postDelayed(refreshBounds,225);}
    }
    void recordPageError(String message) {
        String safe=AuroraErrorDetails.sanitize(message);
        if(!nativeErrors.isEmpty()&&safe.equals(nativeErrors.get(nativeErrors.size()-1).optString("message")))return;
        JSONObject entry=new JSONObject();
        try {
            entry.put("level","error");entry.put("source","Aurora Android");
            entry.put("message",safe);entry.put("time",System.currentTimeMillis());
        }catch(org.json.JSONException impossible){return;}
        if(nativeErrors.size()>=24)nativeErrors.remove(0);
        nativeErrors.add(entry);
        if(visible&&tab==2)renderConsole(true);
    }
    private void refreshConsole() {
        if(!visible||disposed||!hostActive||consoleRunning||commandRunning)return;
        final long token=epoch;
        consoleRunning=true;
        loader.inspectConsole(new AuroraNativePageLoader.InspectorCallback() {
            @Override public void onResult(String raw) {
                if(!current(token))return;
                consoleRunning=false;
                if(raw.equals(consoleSnapshot))return;
                try {
                    Object value=new JSONTokener(raw).nextValue();
                    if(value instanceof JSONArray)consoleEntries=(JSONArray)value;
                    else if(value instanceof JSONObject)consoleEntries=((JSONObject)value).optJSONArray("entries");
                    if(consoleEntries==null)consoleEntries=new JSONArray();
                    consoleSnapshot=raw; renderConsole(true);
                    status.setText("Consola · "+consoleEntries.length()+" mensajes recientes");
                }catch(Exception error){status.setText("Consola: "+error.getMessage());}
            }
            @Override public void onError(String message) {
                if(current(token)){consoleRunning=false;renderConsole(true);status.setText(nativeErrors.isEmpty()?"Consola: "+message:"Consola nativa · errores de carga disponibles");}
            }
        });
    }
    private boolean severityAllowed(String level) {
        switch(filter) {
            case 1:return "error".equals(level);
            case 2:return "warn".equals(level)||"warning".equals(level);
            case 3:return "log".equals(level)||"info".equals(level);
            case 4:return "debug".equals(level);
            default:return true;
        }
    }
    private void renderConsole(boolean keepScroll) {
        int oldY=consoleScroll.getScrollY();
        boolean bottom=oldY+consoleScroll.getHeight()>=consoleContent.getHeight()-dp(30);
        consoleContent.removeAllViews();
        int shown=0;
        ArrayList<JSONObject> all=new ArrayList<>();
        for(int i=0;i<consoleEntries.length();i++)if(consoleEntries.optJSONObject(i)!=null)all.add(consoleEntries.optJSONObject(i));
        all.addAll(nativeErrors);
        for(JSONObject entry:all) {
            String level=entry.optString("level","log").toLowerCase(Locale.ROOT);
            if(!severityAllowed(level))continue;
            shown++;
            int color="error".equals(level)?AuroraTheme.ERROR:("warn".equals(level)||"warning".equals(level))?AuroraTheme.WARNING:ACCENT;
            long time=entry.optLong("time",0);
            String stamp=time>0?new java.text.SimpleDateFormat("HH:mm:ss",Locale.getDefault()).format(new java.util.Date(time))+"  ":"";
            TextView badge=text(stamp+level.toUpperCase(Locale.ROOT)+"  "+entry.optString("source",""),11,color);
            badge.setTypeface(null,Typeface.BOLD); consoleContent.addView(badge);
            code(consoleContent,entry.optString("message",""));
        }
        if(shown==0)consoleContent.addView(text("Sin mensajes para este filtro.",13,MUTED));
        if(keepScroll)consoleScroll.post(()->consoleScroll.scrollTo(0,bottom?consoleContent.getHeight():oldY));
    }

    private void heading(LinearLayout parent,String label) {
        TextView h=text(label,14,INK);h.setTypeface(null,Typeface.BOLD);h.setPadding(dp(3),dp(8),dp(3),dp(3));
        parent.addView(h);
    }
    private void code(LinearLayout parent,String value) {
        TextView t=text(value,12,INK);t.setTypeface(Typeface.MONOSPACE);t.setTextIsSelectable(true);
        t.setPadding(dp(9),dp(2),dp(4),dp(2));parent.addView(t,size(-1,-2));
    }
    private TextView text(String value,int sp,int color) {
        TextView t=new TextView(activity);t.setText(value);t.setTextSize(sp);t.setTextColor(color);return t;
    }
    /** Explicit selected and popup text palette. The platform spinner's
     * default selected item can inherit an unreadably dark text color. */
    private void configureConsoleSpinner(Spinner spinner,String[] items) {
        spinner.setBackgroundTintList(ColorStateList.valueOf(MUTED));
        spinner.setPopupBackgroundDrawable(new android.graphics.drawable.ColorDrawable(AuroraTheme.PANEL_2));
        ArrayAdapter<String> adapter=new ArrayAdapter<String>(activity,android.R.layout.simple_spinner_item,items){
            private View style(View row,boolean dropdown){
                if(row instanceof TextView){
                    TextView label=(TextView)row;
                    label.setTextColor(INK);label.setTextSize(13);
                    label.setSingleLine(true);label.setEllipsize(android.text.TextUtils.TruncateAt.END);
                    label.setGravity(Gravity.CENTER_VERTICAL|Gravity.START);
                    label.setPadding(dp(dropdown?12:3),0,dp(3),0);
                    if(dropdown)label.setMinHeight(dp(48));
                }
                return row;
            }
            @Override public View getView(int position,View convertView,ViewGroup parent){
                return style(super.getView(position,convertView,parent),false);
            }
            @Override public View getDropDownView(int position,View convertView,ViewGroup parent){
                return style(super.getDropDownView(position,convertView,parent),true);
            }
        };
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        spinner.setAdapter(adapter);
    }

    private Button button(String value,String description) {
        Button b=new Button(activity);b.setText(value);b.setTextSize(12);b.setAllCaps(false);
        b.setContentDescription(description);b.setMinWidth(0);b.setMinimumWidth(0);
        b.setPadding(dp(3),0,dp(3),0);return b;
    }
    private int dp(int value) {return Math.round(value*activity.getResources().getDisplayMetrics().density);}
    private LinearLayout column(){LinearLayout x=new LinearLayout(activity);x.setOrientation(LinearLayout.VERTICAL);return x;}
    private LinearLayout row(){LinearLayout x=new LinearLayout(activity);x.setOrientation(LinearLayout.HORIZONTAL);x.setGravity(Gravity.CENTER_VERTICAL);return x;}
    private static LinearLayout.LayoutParams size(int w,int h){return new LinearLayout.LayoutParams(w,h);}
}
