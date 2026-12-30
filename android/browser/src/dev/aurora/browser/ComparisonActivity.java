package dev.aurora.browser;

import android.app.Activity;
import android.graphics.Color;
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
    private static final int SURFACE = Color.rgb(248, 247, 252);
    private static final String FIXTURE_URL = "https://aurora-comparison.invalid/";
    private static final String FIXTURE_HTML = "<!doctype html><html><head><meta charset=\"utf-8\">"
            + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
            + "<style>body{margin:0;padding:18px;background:#eaf1fa;color:#16304f;font:16px sans-serif}"
            + "main{padding:18px;background:#fff;border:2px solid #527da4;border-radius:12px}"
            + "h1{font-size:24px} .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}"
            + ".grid div{background:#d3e5f8;padding:10px;border-radius:6px}</style></head>"
            + "<body><main><h1>Aurora vs WebView</h1><p>Local fixture · same HTML and CSS.</p>"
            + "<div class=\"grid\"><div>Grid A</div><div>Grid B</div><div>Grid C</div><div>Grid D</div></div>"
            + "</main></body></html>";

    private AuroraPreview preview;
    private AuroraDevTools devTools;
    private AuroraViewportFrame viewportFrame;
    private WebView reference;
    private ComparisonStage stage;
    private SeekBar divider;
    private final Button[] modeButtons = new Button[4];
    private TextView modeNote;
    private int mode = ComparisonStage.AURORA;
    private String catalogWarning = "";
    private TextView auroraStatus, referenceStatus;
    private EditText address;
    private Spinner picker;
    private boolean restoringPicker;
    private boolean closed;
    private String loadedUrl = "";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(SURFACE);
        getWindow().setNavigationBarColor(SURFACE);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        LinearLayout root = column(); root.setBackgroundColor(SURFACE);
        root.setPadding(dp(8), dp(4), dp(8), dp(8));
        LinearLayout header = row();
        Button back = button("‹", "Back to Aurora");
        back.setOnClickListener(v -> finish());
        header.addView(back, size(dp(44), dp(46)));
        TextView title = new TextView(this);
        title.setText("Comparison"); title.setTextSize(21); title.setTypeface(null, Typeface.BOLD);
        header.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        Button tools = button("DevTools", "Open Aurora DevTools");
        tools.setOnClickListener(v -> {
            if (devTools == null) return;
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
        try { demos.addAll(LabCatalog.read(this).demos); }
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
        root.addView(modes, size(-1, -2));
        modeNote = new TextView(this);
        modeNote.setContentDescription("Comparison mode information");
        modeNote.setTextSize(12); modeNote.setPadding(dp(5), 0, dp(5), dp(3));
        root.addView(modeNote, size(-1, -2));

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
            @Override public void onRendered() { auroraStatus.setText("Aurora · Listo"); }
            @Override public void onError(String error) { auroraStatus.setText("Aurora · " + error); }
            @Override public void onNavigation(String url) {
                if (safeAddress(url)) loadAddress(url);
                else auroraStatus.setText("Aurora · dirección no compatible");
            }
        });
        viewportFrame = new AuroraViewportFrame(this,preview.view);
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
        root.addView(stage, new LinearLayout.LayoutParams(-1, 0, 1));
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
            divider.setVisibility(!open&&mode==ComparisonStage.WIPE?View.VISIBLE:View.GONE);
        });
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
        mode = next;
        stage.setMode(next);
        divider.setVisibility(next == ComparisonStage.WIPE ? View.VISIBLE : View.GONE);
        auroraStatus.setVisibility(next == ComparisonStage.REFERENCE ? View.GONE : View.VISIBLE);
        referenceStatus.setVisibility(next == ComparisonStage.AURORA ? View.GONE : View.VISIBLE);
        for (int i = 0; i < modeButtons.length; i++) {
            Button b = modeButtons[i];
            b.setSelected(i == next);
            b.setTextColor(i == next ? Color.WHITE : Color.rgb(45, 38, 65));
            b.setTypeface(null, i == next ? Typeface.BOLD : Typeface.NORMAL);
            b.setBackgroundTintList(android.content.res.ColorStateList.valueOf(
                    i == next ? Color.rgb(103, 80, 164) : Color.rgb(229, 225, 240)));
        }
        preview.setActive(next != ComparisonStage.REFERENCE);
        if (next == ComparisonStage.AURORA) {
            releaseReference();
        } else if (reference == null) {
            createReference();
            if (!loadedUrl.isEmpty()) loadCurrentReference();
        }
        updateModeNote();
    }

    private void updateModeNote() {
        String message;
        switch (mode) {
            case ComparisonStage.REFERENCE:
                message = "Solo Referencia · Android WebView. Aurora no está visible."; break;
            case ComparisonStage.SIDE:
                message = "Dos vistas del mismo documento · desplazamiento independiente."; break;
            case ComparisonStage.WIPE:
                message = "Arrastra la división: Aurora a la izquierda, WebView a la derecha. Desplazamiento independiente."; break;
            default:
                message = "Solo Aurora · Canvas nativo, sin WebView.";
        }
        if (mode != ComparisonStage.AURORA && loadedUrl.contains("/lua-")) {
            message += "\nLa referencia convencional no ejecuta scripts Lua.";
        }
        modeNote.setText(message + catalogWarning);
    }

    private void createReference() {
        reference = new WebView(this);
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
                return !safeAddress(request.getUrl().toString());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return !safeAddress(url);
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (!closed && view == reference && url.equals(view.getUrl())
                        && !referenceStatus.getText().toString().startsWith("WebView · Error"))
                    referenceStatus.setText("WebView · Listo");
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!closed && view == reference && request.isForMainFrame())
                    referenceStatus.setText("WebView · Error " + error.getDescription());
            }
        });
        stage.setReference(reference);
    }

    private void releaseReference() {
        WebView old = reference;
        reference = null;
        if (old == null) return;
        old.stopLoading();
        old.onPause();
        stage.setReference(null);
        old.destroy();
    }

    private void loadCurrentReference() {
        if (reference == null) return;
        referenceStatus.setText("WebView · Cargando…");
        if (FIXTURE_URL.equals(loadedUrl))
            reference.loadDataWithBaseURL(loadedUrl, FIXTURE_HTML, "text/html", "UTF-8", null);
        else reference.loadUrl(loadedUrl);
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
        loadedUrl = FIXTURE_URL;
        address.setText("");
        auroraStatus.setText("Aurora · Cargando…");
        preview.loadHtml(FIXTURE_HTML, loadedUrl, false);
        loadCurrentReference();
        updateModeNote();
    }
    private void loadAddress(String url) {
        loadedUrl = url;
        address.setText(url);
        auroraStatus.setText("Aurora · Cargando…");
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
        if (devTools != null) devTools.setHostActive(true);
        if (preview != null) preview.setActive(mode != ComparisonStage.REFERENCE);
        if (reference != null) reference.onResume();
    }
    @Override protected void onPause() {
        if (viewportFrame != null) viewportFrame.dismissBubbleMenu();
        if (devTools != null) devTools.setHostActive(false);
        if (preview != null) preview.setActive(false);
        if (reference != null) reference.onPause();
        super.onPause();
    }
    @Override protected void onDestroy() {
        closed = true;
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
