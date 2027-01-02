package dev.aurora.browser;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.view.PixelCopy;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.view.inputmethod.EditorInfo;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceError;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Spinner;
import android.widget.SeekBar;
import android.widget.AdapterView;
import android.widget.TextView;
import android.content.Context;
import android.text.InputType;
import android.text.TextUtils;

import java.util.ArrayList;

/** Four native comparison modes corresponding to the Pages preview. */
public final class ComparisonActivity extends Activity {
    private static final int SURFACE = AuroraTheme.BG;
    private static final String FIXTURE_URL = "https://aurora-comparison.invalid/";
    private static final String FIXTURE_HTML = "<!doctype html><html><head><meta charset=\"utf-8\">"
            + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
            + "<style>body{margin:0;padding:18px;background:#eaf1fa;color:#16304f;font:16px sans-serif}"
            + "main{padding:18px;background:#fff;border:2px solid #527da4;border-radius:12px}"
            + "h1{font-size:24px} .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}"
            + ".grid div{background:#d3e5f8;padding:10px;border-radius:6px}#scheme-probe{position:fixed;left:0;top:0;width:12px;height:12px;background:#123456;z-index:9999}@media(prefers-color-scheme:dark){#scheme-probe{background:#abcdef}}</style></head>"
            + "<body><div id=\"scheme-probe\"></div><main><h1>Aurora vs WebView</h1><p>Local fixture · same HTML and CSS.</p>"
            + "<div class=\"grid\"><div>Grid A</div><div>Grid B</div><div>Grid C</div><div>Grid D</div></div>"
            + "</main><section id=\"scroll-proof\">" + fixtureRows() + "</section></body></html>";
    private static String fixtureRows() {
        StringBuilder rows=new StringBuilder();
        for(int i=1;i<=30;i++)rows.append("<p style=\"height:52px;margin:0;padding:6px;border-bottom:1px solid #abc\">Scroll row ").append(i).append("</p>");
        return rows.toString();
    }

    private AuroraPreview preview;
    private AuroraDevTools devTools;
    private AuroraViewportFrame viewportFrame;
    private LinkedWebView reference;
    private TextView scrollStatus;
    private AuroraNativePageLoader.RootScrollPosition lastRootScroll;
    private boolean activityResumed,linkAttached,referenceReady,applyingReference,referenceReflowing;
    private int expectedRefX=Integer.MIN_VALUE,expectedRefY=Integer.MIN_VALUE;
    private long referenceSerial,latestRequested,latestApplied;
    private final Runnable referenceAfterLayout=()->{
        referenceReflowing=false;
        if(linkAttached&&referenceReady&&lastRootScroll!=null&&latestRequested<=latestApplied)applyReferencePosition(lastRootScroll);
    };
    private final AuroraNativePageLoader.RootScrollListener rootListener=new AuroraNativePageLoader.RootScrollListener(){
        @Override public void onRootScroll(AuroraNativePageLoader.RootScrollPosition position,long serial){onAuroraRootScroll(position,serial);}
        @Override public void onRootScrollError(String message){latestApplied=latestRequested;updateScrollStatus("No sincronizado: "+message);}
    };
    private ComparisonStage stage;
    private SeekBar divider;
    private Button differenceButton;
    private ImageView differenceImage;
    private Bitmap differenceBitmap;
    private long differenceEpoch;
    private boolean differencePending;
    private final Button[] modeButtons = new Button[4];
    private TextView modeNote;
    private int mode = ComparisonStage.AURORA;
    private String catalogWarning = "";
    private final java.util.Map<String,String> catalogNotices = new java.util.HashMap<>();
    private TextView auroraStatus, referenceStatus;
    private EditText address;
    private Spinner picker;
    private boolean restoringPicker;
    private boolean closed;
    private String loadedUrl = "";
    private String referenceColorScheme="";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(SURFACE);
        getWindow().setNavigationBarColor(SURFACE);
        getWindow().getDecorView().setSystemUiVisibility(
                0);
        LinearLayout root = column(); root.setBackgroundColor(SURFACE);
        root.setPadding(dp(8), dp(4), dp(8), dp(8));
        LinearLayout header = row();
        Button back = button("‹", "Back to Aurora");
        back.setOnClickListener(v -> finish());
        header.addView(back, size(dp(44), dp(46)));
        TextView title = new TextView(this);
        title.setText("Comparison"); title.setTextSize(21); title.setTypeface(null, Typeface.BOLD);
        title.setSingleLine(true);title.setEllipsize(TextUtils.TruncateAt.END);
        header.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        Button tools = button("DevTools", "Open Aurora DevTools");
        tools.setOnClickListener(v -> {
            if (devTools == null) return;
            clearDifference();
            if (mode == ComparisonStage.REFERENCE) setMode(ComparisonStage.AURORA);
            devTools.toggle();
        });
        header.addView(tools,size(dp(80),dp(44)));
        Button overflow=button("⋮","Aurora floating menu");
        overflow.setTextSize(22);
        overflow.setOnClickListener(v->{if(viewportFrame!=null)viewportFrame.showBubbleMenu(overflow);});
        header.addView(overflow,size(dp(40),dp(44)));
        root.addView(header);

        final ArrayList<LabCatalog.Demo> demos = new ArrayList<>();
        demos.add(new LabCatalog.Demo("Ejemplo local (sin conexión)", ""));
        try {
            LabCatalog catalog = LabCatalog.read(this);
            demos.addAll(catalog.demos);
            for (LabCatalog.Demo demo : catalog.demos) catalogNotices.put(LabCatalog.PAGES_BASE + demo.path, demo.notice);
            catalogWarning = " · Catálogo " + catalog.sourceCommit.substring(0,12) + " (páginas remotas)";
        }
        catch (Exception error) { catalogWarning = " · Catálogo no disponible: " + error.getMessage(); }
        picker = new Spinner(this);
        picker.setContentDescription("Comparison examples");
        ArrayAdapter<LabCatalog.Demo> adapter = new ArrayAdapter<>(this,
                android.R.layout.simple_spinner_item, demos);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        picker.setAdapter(adapter);
        root.addView(picker, size(-1, dp(44)));
        LinearLayout navigation = row();
        address = new EditText(this);
        address.setSingleLine(true);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setContentDescription("Comparison web address");
        address.setHint("https://example.com/");
        navigation.addView(address, new LinearLayout.LayoutParams(0, dp(48), 1));
        Button load = button("Load", "Compare address");
        navigation.addView(load, size(dp(72), dp(48)));
        root.addView(navigation);

        LinearLayout modes = row();
        String[] labels = {"Aurora", "Referencia", "Lado a lado", "Deslizador"};
        String[] descriptions = {"Comparison mode Aurora", "Comparison mode Reference",
                "Comparison mode Side", "Comparison mode Slider"};
        for (int i = 0; i < labels.length; i++) {
            final int next = i;
            Button b = button(labels[i], descriptions[i]);
            b.setTextSize(12);
            b.setMaxLines(2);
            b.setOnClickListener(v -> setMode(next));
            modeButtons[i] = b;
            modes.addView(b, new LinearLayout.LayoutParams(0, dp(48), 1));
        }
        differenceButton = button("Diferencias", "Capture comparison pixel differences");
        differenceButton.setTextSize(12);
        differenceButton.setOnClickListener(v -> {
            if (differenceImage.isShown()) clearDifference();
            else captureDifference();
        });
        modes.addView(differenceButton, new LinearLayout.LayoutParams(0, dp(48), 1));
        root.addView(modes, size(-1, -2));
        modeNote = new TextView(this);
        modeNote.setContentDescription("Comparison mode information");
        modeNote.setTextSize(12); modeNote.setPadding(dp(5), 0, dp(5), dp(3));
        root.addView(modeNote, size(-1, -2));
        scrollStatus=new TextView(this);
        scrollStatus.setTextSize(11);scrollStatus.setLines(2);scrollStatus.setEllipsize(TextUtils.TruncateAt.END);scrollStatus.setTextColor(AuroraTheme.MUTED);
        scrollStatus.setContentDescription("Linked comparison scroll status");
        scrollStatus.setVisibility(View.GONE);
        root.addView(scrollStatus,size(-1,-2));

        divider = new SeekBar(this);
        divider.setMax(100);
        divider.setProgress(state == null ? 50 : state.getInt("split", 50));
        divider.setContentDescription("Separación Aurora y referencia");
        divider.setVisibility(View.GONE);
        root.addView(divider, size(-1, dp(38)));

        LinearLayout statuses = row();
        auroraStatus = caption("Aurora · Canvas nativo");
        referenceStatus = caption("Referencia · WebView");
        statuses.addView(auroraStatus, new LinearLayout.LayoutParams(0, -2, 1));
        statuses.addView(referenceStatus, new LinearLayout.LayoutParams(0, -2, 1));
        root.addView(statuses, size(-1, -2));

        preview = new AuroraPreview(this, new AuroraPreview.Listener() {
            @Override public void onRendered() { AuroraErrorDetails.status(auroraStatus,"Aurora · Listo"); }
            @Override public void onError(String error) {
                AuroraErrorDetails.error(ComparisonActivity.this,auroraStatus,"Aurora · Error",error);
                if(devTools!=null)devTools.recordPageError(error);
            }
            @Override public void onNavigation(String url) {
                if (safeAddress(url)) loadAddress(url);
                else auroraStatus.setText("Aurora · dirección no compatible");
            }
        });
        viewportFrame = new AuroraViewportFrame(this,preview.view);
        viewportFrame.setPageThemeAction(()->AuroraPageTheme.show(this,this::applyPageTheme));
        stage = new ComparisonStage(this, viewportFrame);
        stage.setSplit(divider.getProgress());
        stage.setSplitListener(percent -> divider.setProgress(percent));
        divider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar seekBar, int progress, boolean fromUser) {
                stage.setSplit(progress);
            }
            @Override public void onStartTrackingTouch(SeekBar seekBar) {}
            @Override public void onStopTrackingTouch(SeekBar seekBar) {}
        });
        FrameLayout stageContainer=new FrameLayout(this);
        stageContainer.addView(stage,new FrameLayout.LayoutParams(-1,-1));
        differenceImage=new ImageView(this);
        differenceImage.setBackgroundColor(Color.WHITE);differenceImage.setScaleType(ImageView.ScaleType.FIT_CENTER);
        differenceImage.setContentDescription("Actual red white pixel difference");
        differenceImage.setClickable(true);differenceImage.setVisibility(View.GONE);
        stageContainer.addView(differenceImage,new FrameLayout.LayoutParams(-1,-1));
        root.addView(stageContainer, new LinearLayout.LayoutParams(-1, 0, 1));
        devTools = new AuroraDevTools(this, preview.view, preview.getLoader());
        devTools.attachBubble(viewportFrame);
        root.addView(devTools.view,new LinearLayout.LayoutParams(-1,0,0.9f));
        devTools.setVisibilityListener(open -> {
            // On compact screens preserve room for renderer + DevTools rather
            // than squeezing them below the four comparison controls.
            int visibility=open?View.GONE:View.VISIBLE;
            picker.setVisibility(visibility);
            navigation.setVisibility(visibility);
            modes.setVisibility(visibility);
            modeNote.setVisibility(visibility);
            scrollStatus.setVisibility(!open&&linkedMode()?View.VISIBLE:View.GONE);
            divider.setVisibility(!open&&mode==ComparisonStage.WIPE?View.VISIBLE:View.GONE);
        });
        AuroraTheme.installSafeInsets(this,root);
        setContentView(root);
        root.setFocusableInTouchMode(true); root.requestFocus();

        String oldUrl = state == null ? "" : state.getString("url", "");
        restoringPicker = true;
        int initialPosition = 0;
        for (int i = 1; i < demos.size(); i++) {
            if ((LabCatalog.PAGES_BASE + demos.get(i).path).equals(oldUrl)) initialPosition = i;
        }
        final int restoredPosition = initialPosition;
        picker.setSelection(restoredPosition);
        picker.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onNothingSelected(AdapterView<?> parent) {}
            @Override public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (restoringPicker) { restoringPicker = false; if (position == restoredPosition) return; }
                String path = demos.get(position).path;
                if (path.isEmpty()) loadFixture(); else loadAddress(LabCatalog.PAGES_BASE + path);
            }
        });
        load.setOnClickListener(v -> requestNavigation());
        address.setOnEditorActionListener((v, action, event) -> {
            if (action != EditorInfo.IME_ACTION_GO) return false;
            requestNavigation(); return true;
        });
        int initialMode = state == null ? ComparisonStage.AURORA : state.getInt("mode", ComparisonStage.AURORA);
        setMode(initialMode);
        if (safeAddress(oldUrl) && !oldUrl.equals(FIXTURE_URL)) loadAddress(oldUrl); else loadFixture();
    }
    private void setMode(int next) {
        if (next < ComparisonStage.AURORA || next > ComparisonStage.WIPE) next = ComparisonStage.AURORA;
        if (next == ComparisonStage.REFERENCE && devTools != null) devTools.hide();
        clearDifference();
        mode = next;
        differenceButton.setVisibility(next == ComparisonStage.SIDE ? View.VISIBLE : View.GONE);
        referenceReflowing=true;
        stage.setMode(next);
        divider.setVisibility(next == ComparisonStage.WIPE ? View.VISIBLE : View.GONE);
        auroraStatus.setVisibility(next == ComparisonStage.REFERENCE ? View.GONE : View.VISIBLE);
        referenceStatus.setVisibility(next == ComparisonStage.AURORA ? View.GONE : View.VISIBLE);
        for (int i = 0; i < modeButtons.length; i++) {
            Button b = modeButtons[i];
            b.setSelected(i == next);
            b.setTextColor(i == next ? AuroraTheme.ON_ACCENT : AuroraTheme.TEXT);
            b.setTypeface(null, i == next ? Typeface.BOLD : Typeface.NORMAL);
            b.setBackgroundTintList(android.content.res.ColorStateList.valueOf(
                    i == next ? AuroraTheme.ACCENT : AuroraTheme.PANEL_2));
        }
        preview.setActive(next != ComparisonStage.REFERENCE);
        if (next == ComparisonStage.AURORA) {
            releaseReference();
        } else if (reference == null) {
            createReference();
            if (!loadedUrl.isEmpty()) loadCurrentReference();
        }
        updateScrollLink();
        updateModeNote();
        scheduleReferenceAlignment();
    }

    private void clearDifference() {
        differenceEpoch++;
        if(differenceImage!=null) {
            differenceImage.setVisibility(View.GONE);
            differenceImage.setImageDrawable(null);
        }
        if(differenceBitmap!=null){differenceBitmap.recycle();differenceBitmap=null;}
        if(differenceButton!=null){differenceButton.setText("Diferencias");differenceButton.setEnabled(!differencePending);}
        if(modeNote!=null)updateModeNote();
    }
    private void differenceUnavailable(String message) { modeNote.setText("Diferencias: "+message); }
    private boolean canCaptureDifference() {
        if(closed||!activityResumed||mode!=ComparisonStage.SIDE||!referenceReady||referenceReflowing||
                reference==null||lastRootScroll==null||latestRequested>latestApplied||
                devTools.isVisible()||viewportFrame.isBubbleEnabled()||
                !auroraStatus.getText().toString().contains("Listo"))return false;
        double scale=reference.cssScale(),density=getResources().getDisplayMetrics().density;
        return Math.abs(lastRootScroll.x-reference.getScrollX()/scale)<2&&
                Math.abs(lastRootScroll.y-reference.getScrollY()/scale)<2&&Math.abs(scale-density)<0.05;
    }
    private static Rect windowRect(View view) {
        int[] where=new int[2];view.getLocationInWindow(where);
        return new Rect(where[0],where[1],where[0]+view.getWidth(),where[1]+view.getHeight());
    }
    private void captureDifference() {
        if(differencePending)return;
        if(android.os.Build.VERSION.SDK_INT<26){differenceUnavailable("requiere Android 8 o superior.");return;}
        if(!FIXTURE_URL.equals(loadedUrl)&&!catalogNotices.containsKey(loadedUrl)){
            differenceUnavailable("solo ejemplo local y páginas del catálogo; no capturamos sitios externos.");return;
        }
        if(!canCaptureDifference()){
            differenceUnavailable("espera ambas vistas alineadas y oculta DevTools y su burbuja.");return;
        }
        final Rect area=windowRect(stage), ar=windowRect(preview.view), rr=windowRect(reference);
        final int width=ar.width(),height=ar.height();
        if(width<=0||height<=0||width!=rr.width()||height!=rr.height()||
                !area.contains(ar)||!area.contains(rr)||(long)area.width()*area.height()>4_000_000L){
            differenceUnavailable("los viewports deben ser iguales y estar dentro del límite de captura.");return;
        }
        final LinkedWebView web=reference;
        final AuroraNativePageLoader.RootScrollPosition position=lastRootScroll;
        final long epoch=++differenceEpoch;
        final Bitmap atlas;
        try{atlas=Bitmap.createBitmap(area.width(),area.height(),Bitmap.Config.ARGB_8888);}
        catch(IllegalArgumentException|OutOfMemoryError error){differenceUnavailable("no hay memoria para la captura.");return;}
        differencePending=true;differenceButton.setEnabled(false);
        final Handler main=new Handler(Looper.getMainLooper());
        try {
            PixelCopy.request(getWindow(),area,atlas,status->{
                if(status!=PixelCopy.SUCCESS||epoch!=differenceEpoch||!canCaptureDifference()||
                        reference!=web||!position.same(lastRootScroll)||!ar.equals(windowRect(preview.view))||!rr.equals(windowRect(web))){
                    atlas.recycle();differencePending=false;differenceButton.setEnabled(true);
                    if(epoch==differenceEpoch)differenceUnavailable("captura no disponible o las vistas cambiaron; vuelve a intentarlo.");return;
                }
                new Thread(()->{
                    Bitmap result=null;long count=0;
                    try{
                        result=Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888);
                        int[] a=new int[width],b=new int[width],diff=new int[width];
                        for(int y=0;y<height;y++){
                            atlas.getPixels(a,0,width,ar.left-area.left,ar.top-area.top+y,width,1);
                            atlas.getPixels(b,0,width,rr.left-area.left,rr.top-area.top+y,width,1);
                            for(int i=0;i<width;i++){
                                boolean different=(a[i]&0xffffff)!=(b[i]&0xffffff);
                                diff[i]=different?Color.RED:Color.WHITE;if(different)count++;
                            }
                            result.setPixels(diff,0,width,0,y,width,1);
                        }
                    }catch(IllegalArgumentException|OutOfMemoryError error){
                        if(result!=null)result.recycle();result=null;
                    }finally{atlas.recycle();}
                    final Bitmap image=result;final long changed=count;
                    main.post(()->{
                        differencePending=false;differenceButton.setEnabled(true);
                        if(image==null){if(epoch==differenceEpoch)differenceUnavailable("no se pudo calcular.");return;}
                        if(epoch!=differenceEpoch||!canCaptureDifference()||reference!=web||
                                !position.same(lastRootScroll)||!ar.equals(windowRect(preview.view))||!rr.equals(windowRect(web))){
                            image.recycle();if(epoch==differenceEpoch)differenceUnavailable("las vistas cambiaron; vuelve a intentarlo.");return;
                        }
                        differenceBitmap=image;differenceImage.setImageBitmap(image);differenceImage.setVisibility(View.VISIBLE);
                        differenceButton.setText("Volver");
                        modeNote.setText(changed+"/"+((long)width*height)+" píxeles RGB distintos · una captura del mismo viewport; rojo = distinto, blanco = igual.");
                    });
                },"AuroraPixelDifference").start();
            },main);
        }catch(IllegalArgumentException error){
            atlas.recycle();differencePending=false;differenceButton.setEnabled(true);differenceUnavailable("captura no disponible.");
        }
    }

    private void updateModeNote() {
        String message;
        switch (mode) {
            case ComparisonStage.REFERENCE:
                message = "Solo Referencia · Android WebView. Aurora no está visible."; break;
            case ComparisonStage.SIDE:
                message = "Dos vistas del mismo documento · desplazamiento sincronizado en píxeles CSS."; break;
            case ComparisonStage.WIPE:
                message = "Arrastra la división: Aurora izquierda, WebView derecha. Desplazamiento sincronizado."; break;
            default:
                message = "Solo Aurora · Canvas nativo, sin WebView.";
        }
        if (mode != ComparisonStage.AURORA && loadedUrl.contains("/lua-")) {
            message += "\nLa referencia convencional no ejecuta scripts Lua.";
        }
        String notice = catalogNotices.get(loadedUrl);
        if (notice != null && !notice.isEmpty()) message += "\n" + notice;
        modeNote.setText(message + catalogWarning);
    }

    private void createReference() {
        referenceColorScheme=AuroraPageTheme.effective(this);
        int referenceTheme="dark".equals(referenceColorScheme)
                ? android.R.style.Theme_Material_NoActionBar : android.R.style.Theme_Material_Light_NoActionBar;
        reference = new LinkedWebView(new android.view.ContextThemeWrapper(this,referenceTheme));
        referenceReady=false;
        reference.setContentDescription("Android WebView reference");
        reference.setBackgroundColor(Color.WHITE);
        reference.getSettings().setJavaScriptEnabled(true);
        reference.getSettings().setDomStorageEnabled(true);
        reference.getSettings().setAllowFileAccess(false);
        reference.getSettings().setAllowContentAccess(false);
        reference.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        reference.getSettings().setSupportMultipleWindows(false);
        reference.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        reference.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url=request.getUrl().toString();
                if(!safeAddress(url))return true;
                if(linkedMode()&&request.isForMainFrame()&&request.hasGesture()){loadAddress(url);return true;}
                return false;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return !safeAddress(url);
            }
            @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap icon) {
                if(view==reference){referenceReady=false;updateScrollStatus(null);}
            }
            @Override public void onPageFinished(WebView view, String url) {
                if(view==reference)android.util.Log.d("AuroraComparison","Reference finish currentURLMatches="+url.equals(view.getUrl())+" mode="+mode);
                if (!closed && view == reference && url.equals(view.getUrl())
                        && !referenceStatus.getText().toString().startsWith("WebView · Error")) {
                    AuroraErrorDetails.status(referenceStatus,"WebView · Listo");referenceReady=true;scheduleReferenceAlignment();
                    android.util.Log.d("AuroraComparison","Reference ready; mode="+mode);
                }
            }
            @Override public void onScaleChanged(WebView view,float oldScale,float newScale) {
                if(view==reference)scheduleReferenceAlignment();
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!closed && view == reference && request.isForMainFrame()) {
                    AuroraErrorDetails.error(ComparisonActivity.this,referenceStatus,"WebView · Error",String.valueOf(error.getDescription()));
                    referenceReady=false;updateScrollStatus("Referencia no disponible");
                }
            }
        });
        reference.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{
            if(r-l!=or-ol||b-t!=ob-ot)scheduleReferenceAlignment();
        });
        stage.setReference(reference);
    }

    private void applyPageTheme(){
        if(closed||preview==null)return;
        if(mode!=ComparisonStage.REFERENCE)preview.updatePageTheme();
        if(reference!=null&&!referenceColorScheme.equals(AuroraPageTheme.effective(this))){
            // WebView derives prefers-color-scheme from its actual context theme;
            // replace only the independent reference, never the Aurora document.
            clearDifference();
            String current=reference.getUrl();
            releaseReference();createReference();
            if(!linkedMode()&&safeAddress(current)&&!current.equals(loadedUrl)){
                referenceReady=false;reference.loadUrl(current);
            }else if(!loadedUrl.isEmpty())loadCurrentReference();
        }
    }
    private void releaseReference() {
        WebView old = reference;
        reference = null;referenceReady=false;
        stage.removeCallbacks(referenceAfterLayout);
        if (old == null) return;
        old.stopLoading();
        old.onPause();
        stage.setReference(null);
        old.destroy();
    }

    private void loadCurrentReference() {
        if (reference == null) return;
        referenceReady=false;expectedRefX=expectedRefY=Integer.MIN_VALUE;
        AuroraErrorDetails.status(referenceStatus,"WebView · Cargando…");
        if (FIXTURE_URL.equals(loadedUrl))
            // Keep the synthetic fixture's base and history URL identical. A
            // null history URL can expose about:blank as the current entry,
            // defeating the main-frame completion guard used by scroll linking.
            reference.loadDataWithBaseURL(loadedUrl, FIXTURE_HTML, "text/html", "UTF-8", loadedUrl);
        else reference.loadUrl(loadedUrl);
    }

    private boolean linkedMode(){return mode==ComparisonStage.SIDE||mode==ComparisonStage.WIPE;}

    /** Native WebView reports device-pixel scroll positions; the engine reports CSS pixels. */
    private final class LinkedWebView extends WebView {
        LinkedWebView(Context context){super(context);}
        @Override protected void onScrollChanged(int x,int y,int oldX,int oldY){
            super.onScrollChanged(x,y,oldX,oldY);
            onReferenceScroll(this,x,y);
        }
        int maxX(){return Math.max(0,computeHorizontalScrollRange()-computeHorizontalScrollExtent());}
        int maxY(){return Math.max(0,computeVerticalScrollRange()-computeVerticalScrollExtent());}
        double cssScale(){
            float scale=getScale();
            return Float.isFinite(scale)&&scale>0?scale:Math.max(0.1,getResources().getDisplayMetrics().density);
        }
    }

    private void updateScrollLink() {
        if(preview==null||stage==null)return;
        boolean next=linkedMode()&&activityResumed&&!closed;
        if(next!=linkAttached){
            linkAttached=next;
            lastRootScroll=null;latestApplied=latestRequested=referenceSerial;
            expectedRefX=expectedRefY=Integer.MIN_VALUE;
            preview.getLoader().setRootScrollListener(next?rootListener:null);
        }
        if(scrollStatus!=null)scrollStatus.setVisibility(linkedMode()&&
                (devTools==null||!devTools.isVisible()||devTools.isFloating())?View.VISIBLE:View.GONE);
        updateScrollStatus(null);
    }
    private void resetScrollForNavigation() {
        lastRootScroll=null;latestRequested=latestApplied=referenceSerial;
        expectedRefX=expectedRefY=Integer.MIN_VALUE;referenceReady=false;
        referenceReflowing=true;
        updateScrollStatus(null);
    }
    private void scheduleReferenceAlignment() {
        if(stage==null)return;
        referenceReflowing=true;stage.removeCallbacks(referenceAfterLayout);
        stage.postDelayed(referenceAfterLayout,125);
    }
    private void onAuroraRootScroll(AuroraNativePageLoader.RootScrollPosition position,long serial) {
        if(!linkAttached||!linkedMode()||closed)return;
        AuroraNativePageLoader.RootScrollPosition before=lastRootScroll;
        if(before!=null&&before.generation!=position.generation){
            latestApplied=latestRequested=referenceSerial;expectedRefX=expectedRefY=Integer.MIN_VALUE;
        }
        lastRootScroll=position;
        if(before==null||!position.same(before)||serial>0)
            android.util.Log.d("AuroraComparison","Root scroll Y="+position.y+" max="+position.maxY+" serial="+serial+" refReady="+referenceReady+" reflow="+referenceReflowing);
        if(serial>0)latestApplied=Math.max(latestApplied,serial);
        if(devTools!=null&&before!=null&&(Math.abs(before.x-position.x)>0.1||Math.abs(before.y-position.y)>0.1))
            devTools.onLinkedViewportScroll();
        // Inertial WebView input may submit a newer scroll while Aurora is
        // rendering an older one. Never drag the reference backward.
        if(latestRequested>latestApplied){updateScrollStatus(null);return;}
        if(referenceReady&&!referenceReflowing)applyReferencePosition(position);
        else updateScrollStatus(null);
    }
    private void applyReferencePosition(AuroraNativePageLoader.RootScrollPosition position) {
        LinkedWebView web=reference;
        if(!linkAttached||web==null||!referenceReady||referenceReflowing)return;
        double scale=web.cssScale();
        int targetX=(int)Math.max(0,Math.min(web.maxX(),Math.round(position.x*scale)));
        int targetY=(int)Math.max(0,Math.min(web.maxY(),Math.round(position.y*scale)));
        expectedRefX=targetX;expectedRefY=targetY;
        int oldY=web.getScrollY();
        applyingReference=true;
        try {if(web.getScrollX()!=targetX||web.getScrollY()!=targetY)web.scrollTo(targetX,targetY);}
        finally {applyingReference=false;}
        // A shorter reference clamps at its own end. Its actual position is
        // the expected echo, not a new request to move Aurora backward.
        expectedRefX=web.getScrollX();expectedRefY=web.getScrollY();
        if(oldY!=expectedRefY||targetY!=expectedRefY)
            android.util.Log.d("AuroraComparison","Reference apply targetY="+targetY+" actualY="+expectedRefY+" maxY="+web.maxY()+" scale="+scale);
        updateScrollStatus(null);
    }
    private void onReferenceScroll(LinkedWebView web,int x,int y) {
        if(web!=reference||!linkAttached||!referenceReady||referenceReflowing||lastRootScroll==null)return;
        if(applyingReference||(Math.abs((long)x-expectedRefX)<=1&&Math.abs((long)y-expectedRefY)<=1)){
            updateScrollStatus(null);return;
        }
        expectedRefX=expectedRefY=Integer.MIN_VALUE;
        double scale=web.cssScale();
        long serial=++referenceSerial;latestRequested=serial;
        android.util.Log.d("AuroraComparison","Reference input Y="+y+" CSS="+(y/scale)+" serial="+serial);
        preview.getLoader().setRootScroll(lastRootScroll.generation,x/scale,y/scale,serial);
        updateScrollStatus(null);
    }
    private void updateScrollStatus(String error) {
        if(scrollStatus==null||!linkedMode())return;
        if(error!=null){scrollStatus.setText(error);return;}
        if(lastRootScroll==null||reference==null||!referenceReady){
            scrollStatus.setText("Esperando ambas vistas para sincronizar…");return;
        }
        double scale=reference.cssScale(),ry=reference.getScrollY()/scale,rx=reference.getScrollX()/scale;
        boolean aligned=Math.abs(lastRootScroll.y-ry)<2&&Math.abs(lastRootScroll.x-rx)<2;
        boolean clamped=reference.getScrollY()>=reference.maxY()-1&&lastRootScroll.y>ry+2
                ||reference.getScrollX()>=reference.maxX()-1&&lastRootScroll.x>rx+2;
        scrollStatus.setText((aligned?"Sincronizado":clamped?"Referencia al límite":"Sincronizando")
                +" · Aurora Y: "+Math.round(lastRootScroll.y)+" px · Referencia Y: "+Math.round(ry)+" px");
    }

    private void requestNavigation() {
        String candidate = address.getText().toString().trim();
        if (candidate.isEmpty()) { modeNote.setText("Escribe una dirección HTTP o HTTPS"); return; }
        if (!candidate.matches("(?i)^https?://.*")) candidate = "https://" + candidate;
        if (!safeAddress(candidate)) { modeNote.setText("Dirección HTTP(S) no válida"); return; }
        View current = getCurrentFocus();
        if (current != null) {
            InputMethodManager ime = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (ime != null) ime.hideSoftInputFromWindow(current.getWindowToken(), 0);
            current.clearFocus();
        }
        loadAddress(Uri.parse(candidate).normalizeScheme().toString());
    }
    private void loadFixture() {
        clearDifference();
        loadedUrl = FIXTURE_URL;
        resetScrollForNavigation();
        address.setText("");
        AuroraErrorDetails.status(auroraStatus,"Aurora · Cargando…");
        preview.loadHtml(FIXTURE_HTML, loadedUrl, false);
        loadCurrentReference();
        updateModeNote();
    }
    private void loadAddress(String url) {
        clearDifference();
        loadedUrl = url;
        resetScrollForNavigation();
        address.setText(url);
        AuroraErrorDetails.status(auroraStatus,"Aurora · Cargando…");
        preview.loadAddress(url);
        loadCurrentReference();
        updateModeNote();
    }
    private static boolean safeAddress(String address) {
        if (address == null || address.isEmpty()) return false;
        Uri url = Uri.parse(address);
        return url.getHost() != null && !url.getHost().isEmpty() && url.getUserInfo() == null
                && ("https".equalsIgnoreCase(url.getScheme()) || "http".equalsIgnoreCase(url.getScheme()));
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        state.putString("url", loadedUrl);
        state.putInt("mode", mode);
        state.putInt("split", divider.getProgress());
        super.onSaveInstanceState(state);
    }
    @Override protected void onResume() {
        super.onResume();
        activityResumed=true;
        if (devTools != null) devTools.setHostActive(true);
        if (preview != null) preview.setActive(mode != ComparisonStage.REFERENCE);
        applyPageTheme();
        if (reference != null) reference.onResume();
        updateScrollLink();
    }
    @Override protected void onPause() {
        clearDifference();
        activityResumed=false;updateScrollLink();
        if (viewportFrame != null) viewportFrame.dismissBubbleMenu();
        if (devTools != null) devTools.setHostActive(false);
        if (preview != null) preview.setActive(false);
        if (reference != null) reference.onPause();
        super.onPause();
    }
    @Override protected void onDestroy() {
        closed = true;activityResumed=false;updateScrollLink();
        if (devTools != null) devTools.dispose();
        if (preview != null) preview.close();
        releaseReference();
        super.onDestroy();
    }
    private TextView caption(String label) {
        TextView t = new TextView(this); t.setText(label); t.setTextSize(12);
        t.setMaxLines(2); t.setEllipsize(TextUtils.TruncateAt.END); t.setPadding(dp(5), dp(4), dp(5), dp(4)); return t;
    }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private LinearLayout column() { LinearLayout x = new LinearLayout(this); x.setOrientation(LinearLayout.VERTICAL); return x; }
    private LinearLayout row() { LinearLayout x = new LinearLayout(this); x.setOrientation(LinearLayout.HORIZONTAL); x.setGravity(Gravity.CENTER_VERTICAL); return x; }
    private static LinearLayout.LayoutParams size(int w, int h) { return new LinearLayout.LayoutParams(w, h); }
    private Button button(String text, String description) {
        Button b = new Button(this); b.setText(text); b.setAllCaps(false);
        b.setMinWidth(0); b.setMinimumWidth(0); b.setContentDescription(description);
        b.setPadding(dp(5), 0, dp(5), 0); return b;
    }
}
