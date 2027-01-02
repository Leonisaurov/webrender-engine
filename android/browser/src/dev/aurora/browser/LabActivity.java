package dev.aurora.browser;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Spinner;
import android.widget.AdapterView;
import android.widget.TextView;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextUtils;

import java.util.ArrayList;
import java.util.Locale;

/** Native HTML/CSS/Lua editors; all guest pixels and script execution are Aurora's. */
public final class LabActivity extends Activity {
    private static final String TAG = "AuroraLab";
    private static final int ACCENT = AuroraTheme.ACCENT;
    private static final int SURFACE = AuroraTheme.BG;
    private static final String[] LANG = {"HTML", "CSS", "Lua"};
    private final EditText[] editors = new EditText[3];
    private final Button[] tabs = new Button[3];
    private ArrayList<LabCatalog.Example> examples;
    private SharedPreferences drafts;
    private LabCatalog.Example active;
    private String[] currentCode;
    private boolean editorsHydrated;
    private Spinner picker;
    private TextView status;
    private LinearLayout editorPanel;
    private Button toggle;
    private AuroraPreview preview;
    private AuroraDevTools devTools;
    private AuroraViewportFrame viewportFrame;
    private boolean editorCollapsedByTools;
    private boolean editorVisible = true;
    private int activeTab;
    private boolean ready;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(SURFACE);
        getWindow().setNavigationBarColor(SURFACE);
        getWindow().getDecorView().setSystemUiVisibility(
                0);
        LinearLayout root = column();
        root.setPadding(dp(12), dp(4), dp(12), dp(8));
        root.setBackgroundColor(SURFACE);
        LinearLayout titleRow = row();
        Button back = button("‹", "Back to Aurora");
        back.setOnClickListener(v -> finish());
        titleRow.addView(back, size(dp(44), dp(44)));
        TextView title = new TextView(this);
        title.setText("Lua Playground"); title.setTextSize(21); title.setTypeface(null, Typeface.BOLD);
        title.setSingleLine(true);title.setEllipsize(TextUtils.TruncateAt.END);
        titleRow.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        toggle = button("Vista", "Expand preview");
        titleRow.addView(toggle, size(dp(70), dp(44)));
        Button overflow=button("⋮","Aurora floating menu");
        overflow.setTextSize(22);
        overflow.setOnClickListener(v->{if(viewportFrame!=null)viewportFrame.showBubbleMenu(overflow);});
        titleRow.addView(overflow,size(dp(40),dp(44)));
        root.addView(titleRow, size(-1, -2));
        status = new TextView(this);
        status.setTextSize(12);
        status.setMaxLines(3);
        status.setEllipsize(TextUtils.TruncateAt.END);
        status.setContentDescription("Playground status");
        status.setPadding(dp(4), dp(4), dp(4), dp(4));
        AuroraTheme.installSafeInsets(this,root);
        setContentView(root);

        final LabCatalog catalog;
        try { catalog = LabCatalog.read(this); }
        catch (Exception error) {
            root.addView(status, size(-1, -2));
            status.setText("No se pudo cargar el catálogo: " + error.getMessage());
            toggle.setEnabled(false);
            return;
        }
        examples = new ArrayList<>(catalog.examples);
        examples.add(new LabCatalog.Example("custom", "Mi código", "<h1>Hola, Aurora</h1>", "", ""));
        drafts = getSharedPreferences("aurora-lab-drafts-v1", MODE_PRIVATE);
        LinearLayout exampleRow = row();
        picker = new Spinner(this);
        picker.setContentDescription("Lua examples");
        ArrayAdapter<LabCatalog.Example> adapter = new ArrayAdapter<>(this,
                android.R.layout.simple_spinner_item, examples);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        picker.setAdapter(adapter);
        exampleRow.addView(picker, new LinearLayout.LayoutParams(0, dp(48), 1));
        Button reset = button("Restaurar", "Restore example source");
        reset.setOnClickListener(v -> {
            if (active == null) return;
            new android.app.AlertDialog.Builder(this).setMessage("¿Restaurar el código original de este ejemplo?")
                    .setNegativeButton("Cancelar", null).setPositiveButton("Restaurar", (d, w) -> restoreOriginal()).show();
        });
        exampleRow.addView(reset, size(dp(100), dp(48)));
        root.addView(exampleRow, size(-1, -2));

        editorPanel = column();
        LinearLayout controls = row();
        for (int i = 0; i < LANG.length; i++) {
            final int index = i;
            tabs[i] = button(LANG[i], "Edit " + LANG[i]);
            tabs[i].setOnClickListener(v -> selectTab(index));
            controls.addView(tabs[i], new LinearLayout.LayoutParams(0, dp(44), 1));
        }
        editorPanel.addView(controls, size(-1, -2));
        for (int i = 0; i < LANG.length; i++) {
            EditText edit = new EditText(this);
            edit.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                    | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
            edit.setTypeface(Typeface.MONOSPACE);
            edit.setBackgroundColor(AuroraTheme.EDITOR);edit.setTextColor(AuroraTheme.EDITOR_TEXT);
            edit.setTextSize(13); edit.setGravity(Gravity.TOP | Gravity.START);
            edit.setContentDescription(LANG[i] + " editor");
            edit.setFilters(new InputFilter[] {new InputFilter.LengthFilter(LabCatalog.MAX_EDITOR_CHARS)});
            edit.setHorizontallyScrolling(true);
            edit.setSingleLine(false);
            edit.setPadding(dp(8), dp(8), dp(8), dp(8));
            editors[i] = edit;
            editorPanel.addView(edit, new LinearLayout.LayoutParams(-1, 0, 1));
        }
        root.addView(editorPanel, new LinearLayout.LayoutParams(-1, 0, 0.9f));
        LinearLayout actions = row();
        String shortRevision = catalog.sourceCommit.substring(0, 12);
        TextView revision = new TextView(this);
        revision.setText("Aurora nativo · " + shortRevision);
        revision.setTextSize(11); revision.setTextColor(AuroraTheme.MUTED);
        actions.addView(revision, new LinearLayout.LayoutParams(0, -2, 1));
        Button tools = button("DevTools", "Open Aurora DevTools");
        tools.setOnClickListener(v -> { if (devTools != null) devTools.toggle(); });
        actions.addView(tools, size(dp(82), dp(48)));
        Button run = button("▶ Ejecutar", "Run Lua example");
        run.setTextColor(AuroraTheme.ON_ACCENT);
        run.setBackgroundTintList(android.content.res.ColorStateList.valueOf(ACCENT));
        actions.addView(run, size(dp(120), dp(48)));
        root.addView(actions, size(-1, -2));
        root.addView(status, size(-1, -2));

        preview = new AuroraPreview(this, new AuroraPreview.Listener() {
            @Override public void onRendered() {
                AuroraErrorDetails.status(status,active!=null&&!active.notice.isEmpty()?active.notice:"Listo · HTML, CSS y Lua en Aurora");
                android.util.Log.i(TAG, "AURORA_LAB_RENDERED " + active.id);
            }
            @Override public void onError(String message) {
                AuroraErrorDetails.error(LabActivity.this,status,active!=null&&!active.notice.isEmpty()?"API pendiente · "+active.notice:"Aurora · Error",message);
                if(devTools!=null)devTools.recordPageError(message);
            }
            @Override public void onNavigation(String url) {
                status.setText("El laboratorio no navega a páginas externas. Usa el navegador.");
            }
        });
        viewportFrame=new AuroraViewportFrame(this,preview.view);
        viewportFrame.setPageThemeAction(()->AuroraPageTheme.show(this,preview::updatePageTheme));
        root.addView(viewportFrame, new LinearLayout.LayoutParams(-1, 0, 1.1f));
        devTools = new AuroraDevTools(this, preview.view, preview.getLoader());
        devTools.attachBubble(viewportFrame);
        root.addView(devTools.view,new LinearLayout.LayoutParams(-1,0,0.9f));
        devTools.setVisibilityListener(open -> {
            if (open) {
                editorCollapsedByTools = editorVisible;
                if (editorVisible) setEditorVisible(false);
            } else {
                if (editorCollapsedByTools && !editorVisible) setEditorVisible(true);
                editorCollapsedByTools = false;
            }
        });
        toggle.setOnClickListener(v -> setEditorVisible(!editorVisible));
        run.setOnClickListener(v -> execute());
        root.setFocusableInTouchMode(true);
        root.requestFocus();

        String restored = drafts.getString("selected", "runes");
        int initial = 0;
        for (int i = 0; i < examples.size(); i++) if (examples.get(i).id.equals(restored)) initial = i;
        if (state != null) {
            activeTab = Math.max(0, Math.min(2, state.getInt("tab", 0)));
            editorVisible = state.getBoolean("editorVisible", true);
        }
        selectTab(activeTab);
        editorPanel.setVisibility(editorVisible ? View.VISIBLE : View.GONE);
        toggle.setText(editorVisible ? "Vista" : "Editar");
        toggle.setContentDescription(editorVisible ? "Expand preview" : "Show editor");
        selectExample(examples.get(initial));
        picker.setSelection(initial);
        picker.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onNothingSelected(AdapterView<?> parent) {}
            @Override public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                LabCatalog.Example next = examples.get(position);
                if (ready && active != next) {
                    saveDraft();
                    selectExample(next);
                    execute();
                }
            }
        });
        ready = true;
        execute();
    }

    private void setEditorVisible(boolean show) {
        if(show)hydrateEditors();else collectEditorCode();
        editorVisible = show;
        editorPanel.setVisibility(show ? View.VISIBLE : View.GONE);
        toggle.setText(show ? "Vista" : "Editar");
        toggle.setContentDescription(show ? "Expand preview" : "Show editor");
        if (!show) hideKeyboard();
    }

    private void selectTab(int index) {
        activeTab = index;
        for (int i = 0; i < LANG.length; i++) {
            editors[i].setVisibility(i == index ? View.VISIBLE : View.GONE);
            tabs[i].setSelected(i == index);
            tabs[i].setTextColor(i == index ? AuroraTheme.EDITOR_TEXT : AuroraTheme.MUTED);
            tabs[i].setBackgroundTintList(android.content.res.ColorStateList.valueOf(i==index?AuroraTheme.SELECTED:AuroraTheme.PANEL_2));
            tabs[i].setTypeface(null, i == index ? Typeface.BOLD : Typeface.NORMAL);
        }
    }
    private String key(int index) { return active.id + "." + LANG[index]; }
    private void selectExample(LabCatalog.Example next) {
        android.util.Log.d(TAG,"AURORA_LAB_SELECT_START "+next.id+" editorVisible="+editorVisible);
        active = next;
        String[] original = {next.html,next.css,next.lua};
        currentCode=new String[LANG.length];
        for(int i=0;i<LANG.length;i++)currentCode[i]=drafts.getString(key(i),original[i]);
        editorsHydrated=false;
        // Do not lay out tens of thousands of characters in three hidden native
        // editors when the user is playing. The exact draft source still runs.
        if(editorVisible)hydrateEditors();
        drafts.edit().putString("selected",active.id).apply();
        android.util.Log.d(TAG,"AURORA_LAB_SELECT_READY "+next.id+" sourceChars="+
                (currentCode[0].length()+currentCode[1].length()+currentCode[2].length()));
    }
    private void hydrateEditors() {
        if(editorsHydrated||currentCode==null)return;
        for(int i=0;i<LANG.length;i++) {
            editors[i].setText(currentCode[i]);
            editors[i].setSelection(0);
        }
        editorsHydrated=true;
    }
    private void collectEditorCode() {
        if(currentCode==null||!editorsHydrated)return;
        for(int i=0;i<LANG.length;i++)currentCode[i]=editors[i].getText().toString();
    }
    private void restoreOriginal() {
        SharedPreferences.Editor changes = drafts.edit();
        for (int i = 0; i < LANG.length; i++) changes.remove(key(i));
        changes.apply();
        selectExample(active);
        execute();
    }
    private void saveDraft() {
        if (active == null || drafts == null) return;
        collectEditorCode();
        SharedPreferences.Editor changes = drafts.edit().putString("selected", active.id);
        String[] original = {active.html, active.css, active.lua};
        for (int i = 0; i < LANG.length; i++) {
            String code = currentCode[i];
            if (code.equals(original[i])) changes.remove(key(i));
            else changes.putString(key(i), code);
        }
        changes.apply();
    }
    private void execute() {
        if (preview == null || active == null) return;
        saveDraft();
        hideKeyboard();
        try {
            String html = LabCatalog.compose(currentCode[0],currentCode[1],currentCode[2]);
            android.util.Log.d(TAG,"AURORA_LAB_EXECUTE "+active.id+" documentChars="+html.length());
            // Separate guest localStorage origins, including between two example games.
            String url = "https://" + active.id.toLowerCase(Locale.ROOT) + ".aurora-playground.invalid/";
            AuroraErrorDetails.status(status,"Ejecutando " + active.label + "…");
            preview.loadHtml(html, url, true);
        } catch (IllegalArgumentException error) {
            AuroraErrorDetails.error(this,status,"Código no válido",error.getMessage());
            if(devTools!=null)devTools.recordPageError(error.getMessage());
        }
    }
    @Override protected void onPause() {
        if (viewportFrame != null) viewportFrame.dismissBubbleMenu();
        if (devTools != null) devTools.setHostActive(false);
        saveDraft();
        if (preview != null) preview.setActive(false);
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        if (devTools != null) devTools.setHostActive(true);
        if (preview != null) preview.setActive(true);
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        saveDraft();
        state.putInt("tab", activeTab);
        state.putBoolean("editorVisible", editorVisible);
        super.onSaveInstanceState(state);
    }
    @Override protected void onDestroy() {
        if (devTools != null) devTools.dispose();
        if (preview != null) preview.close();
        super.onDestroy();
    }

    private void hideKeyboard() {
        View focused = getCurrentFocus();
        if (focused != null) {
            InputMethodManager ime = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (ime != null) ime.hideSoftInputFromWindow(focused.getWindowToken(), 0);
            focused.clearFocus();
        }
    }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private LinearLayout column() { LinearLayout x = new LinearLayout(this); x.setOrientation(LinearLayout.VERTICAL); return x; }
    private LinearLayout row() { LinearLayout x = new LinearLayout(this); x.setOrientation(LinearLayout.HORIZONTAL); x.setGravity(Gravity.CENTER_VERTICAL); return x; }
    private static LinearLayout.LayoutParams size(int w, int h) { return new LinearLayout.LayoutParams(w, h); }
    private Button button(String text, String description) {
        Button b = new Button(this); b.setText(text); b.setAllCaps(false); b.setMinWidth(0);
        b.setMinimumWidth(0); b.setPadding(dp(3), 0, dp(3), 0);
        b.setContentDescription(description); return b;
    }
}
