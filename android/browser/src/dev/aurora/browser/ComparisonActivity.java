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
import android.widget.AdapterView;
import android.widget.TextView;
import android.content.Context;
import android.text.InputType;
import android.text.TextUtils;

import java.util.ArrayList;

/** Side-by-side/stacked native Aurora and Android WebView reference; neither renders the other's pixels. */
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
    private WebView reference;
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
        root.addView(header);
        TextView note = new TextView(this);
        note.setText("Aurora · Canvas nativo | Referencia · Android WebView\nMisma dirección y vista disponible; desplazamiento independiente.");
        note.setTextSize(12); note.setPadding(dp(5), 0, dp(5), dp(3));
        root.addView(note);
        final ArrayList<LabCatalog.Demo> demos = new ArrayList<>();
        demos.add(new LabCatalog.Demo("Ejemplo local (sin conexión)", ""));
        try { demos.addAll(LabCatalog.read(this).demos); }
        catch (Exception error) { note.append("\nCatálogo no disponible: " + error.getMessage()); }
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

        LinearLayout panes = new LinearLayout(this);
        boolean wide = getResources().getConfiguration().screenWidthDp >= 650;
        panes.setOrientation(wide ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
        LinearLayout auroraPane = column(), referencePane = column();
        auroraStatus = caption("Aurora · Canvas nativo");
        referenceStatus = caption("Referencia · WebView");
        auroraPane.addView(auroraStatus, size(-1, -2));
        referencePane.addView(referenceStatus, size(-1, -2));
        preview = new AuroraPreview(this, new AuroraPreview.Listener() {
            @Override public void onRendered() { auroraStatus.setText("Aurora · Listo"); }
            @Override public void onError(String error) { auroraStatus.setText("Aurora · " + error); }
            @Override public void onNavigation(String url) {
                if (safeAddress(url)) loadAddress(url);
                else auroraStatus.setText("Aurora · dirección no compatible");
            }
        });
        auroraPane.addView(preview.view, new LinearLayout.LayoutParams(-1, 0, 1));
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
                if (!closed && url.equals(view.getUrl()) && !referenceStatus.getText().toString().startsWith("WebView · Error"))
                    referenceStatus.setText("WebView · Listo");
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!closed && request.isForMainFrame()) referenceStatus.setText("WebView · Error " + error.getDescription());
            }
        });
        referencePane.addView(reference, new LinearLayout.LayoutParams(-1, 0, 1));
        LinearLayout.LayoutParams first = wide ? new LinearLayout.LayoutParams(0, -1, 1)
                : new LinearLayout.LayoutParams(-1, 0, 1);
        LinearLayout.LayoutParams second = wide ? new LinearLayout.LayoutParams(0, -1, 1)
                : new LinearLayout.LayoutParams(-1, 0, 1);
        if (wide) second.leftMargin = dp(6); else second.topMargin = dp(6);
        panes.addView(auroraPane, first);
        panes.addView(referencePane, second);
        root.addView(panes, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
        root.setFocusableInTouchMode(true); root.requestFocus();

        String oldUrl = state == null ? "" : state.getString("url", "");
        restoringPicker = true;
        picker.setSelection(0);
        picker.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onNothingSelected(AdapterView<?> parent) {}
            @Override public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (restoringPicker) { restoringPicker = false; if (position == 0) return; }
                String path = demos.get(position).path;
                if (path.isEmpty()) loadFixture(); else loadAddress(LabCatalog.PAGES_BASE + path);
            }
        });
        load.setOnClickListener(v -> requestNavigation());
        address.setOnEditorActionListener((v, action, event) -> {
            if (action != EditorInfo.IME_ACTION_GO) return false;
            requestNavigation(); return true;
        });
        if (safeAddress(oldUrl) && !oldUrl.equals(FIXTURE_URL)) loadAddress(oldUrl); else loadFixture();
    }
    private void requestNavigation() {
        String candidate = address.getText().toString().trim();
        if (candidate.isEmpty()) { auroraStatus.setText("Escribe una dirección HTTP o HTTPS"); return; }
        if (!candidate.matches("(?i)^https?://.*")) candidate = "https://" + candidate;
        if (!safeAddress(candidate)) { auroraStatus.setText("Dirección HTTP(S) no válida"); return; }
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
        referenceStatus.setText("WebView · Cargando…");
        preview.loadHtml(FIXTURE_HTML, loadedUrl, false);
        reference.loadDataWithBaseURL(loadedUrl, FIXTURE_HTML, "text/html", "UTF-8", null);
    }
    private void loadAddress(String url) {
        loadedUrl = url;
        address.setText(url);
        auroraStatus.setText("Aurora · Cargando…");
        referenceStatus.setText("WebView · Cargando…");
        preview.loadAddress(url);
        reference.loadUrl(url);
    }
    private static boolean safeAddress(String address) {
        if (address == null || address.isEmpty()) return false;
        Uri url = Uri.parse(address);
        return url.getHost() != null && !url.getHost().isEmpty() && url.getUserInfo() == null
                && ("https".equalsIgnoreCase(url.getScheme()) || "http".equalsIgnoreCase(url.getScheme()));
    }
    @Override protected void onSaveInstanceState(Bundle state) { state.putString("url", loadedUrl); super.onSaveInstanceState(state); }
    @Override protected void onResume() {
        super.onResume();
        if (preview != null) preview.setActive(true);
        if (reference != null) reference.onResume();
    }
    @Override protected void onPause() {
        if (preview != null) preview.setActive(false);
        if (reference != null) reference.onPause();
        super.onPause();
    }
    @Override protected void onDestroy() {
        closed = true;
        if (preview != null) preview.close();
        if (reference != null) {
            reference.stopLoading();
            android.view.ViewGroup parent = (android.view.ViewGroup) reference.getParent();
            if (parent != null) parent.removeView(reference);
            reference.destroy();
        }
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
