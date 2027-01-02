package dev.aurora.browser;

import android.app.Activity;
import android.content.Context;
import android.graphics.Color;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import org.json.JSONException;

/** Native Canvas page host. Never embeds a WebView. One engine and input pipeline per screen. */
final class AuroraPreview implements AutoCloseable {
    interface Listener {
        void onRendered();
        void onError(String message);
        void onNavigation(String address);
    }

    final AuroraSurfaceView view;
    private final Activity activity;
    private final AuroraNativePageLoader loader;
    private final Listener listener;
    private boolean closed;
    private long generation;
    private boolean pending;
    private String pendingHtml;
    private String pendingUrl;
    private boolean pendingLuaOnly;

    AuroraPreview(Activity activity, Listener listener) {
        this.activity = activity;
        this.listener = listener;
        this.loader = new AuroraNativePageLoader(activity);
        this.view = new AuroraSurfaceView(activity);
        view.setBackgroundColor(Color.WHITE);
        view.setContentDescription("Aurora native renderer");
        view.setViewportListener((w, h, density) -> {
            if (closed || w <= 0 || h <= 0) return;
            if (pending) startPending();
            else loader.setViewport(w, h, callback(false));
        });
        view.setInputListener(new AuroraSurfaceView.InputListener() {
            @Override public void onScroll(float x, float y, float dx, float dy, boolean wheel, String moves) {
                if (!closed) loader.scrollAt(x, y, dx, dy, wheel, moves, callback(false));
            }
            @Override public void onPointerEvent(String type, float x, float y, int buttons, String events) {
                if (!closed) {
                    if ("pointerdown".equals(type) && !view.hasFocus()) view.requestFocus();
                    loader.pointerEvents(type, events, callback(false));
                }
            }
            @Override public void onTap(float x, float y) {
                if (!closed) {
                    // Pointer-down/up callbacks may still be queued. Associate the
                    // tap-specific IME and diagnostics with its own callback rather
                    // than a shared flag that an earlier pointer response can consume.
                    loader.tapAt(x, y, callback(false, true, x, y));
                }
            }
            @Override public void onCommitText(String text) {
                if (!closed) loader.commitText(text, callback(false));
            }
            @Override public void onSetComposingText(String text) {
                if (!closed) loader.setComposingText(text, callback(false));
            }
            @Override public void onFinishComposingText() {
                if (!closed) loader.finishComposingText(callback(false));
            }
            @Override public void onDeleteSurroundingText(int before, int after) {
                if (!closed) loader.deleteSurroundingText(before, after, callback(false));
            }
            @Override public void onSetTextSelection(int start, int end) {
                if (!closed) loader.setTextSelection(start, end, callback(false));
            }
            @Override public void onKey(String key, String code) {
                if (!closed) loader.dispatchKey(key, code, callback(false));
            }
        });
    }

    AuroraNativePageLoader getLoader() { return loader; }

    void loadAddress(String url) { queue(null, url, false); }
    void loadHtml(String html, String url, boolean luaOnly) { queue(html, url, luaOnly); }

    private void queue(String html, String url, boolean luaOnly) {
        if (closed) return;
        generation++;
        pendingHtml = html;
        pendingUrl = url;
        pendingLuaOnly = luaOnly;
        pending = true;
        try { view.setTextInputState("{\"editable\":false}"); }
        catch (JSONException impossible) { throw new AssertionError(impossible); }
        startPending();
    }

    private void startPending() {
        if (!pending || closed || view.getWidth() <= 0 || view.getHeight() <= 0) return;
        pending = false;
        float w = view.getCssViewportWidth(), h = view.getCssViewportHeight();
        if (pendingHtml == null) loader.loadAddress(pendingUrl, w, h, callback(true));
        else loader.loadHtml(pendingHtml, w, h, pendingUrl, pendingLuaOnly, callback(true));
        pendingHtml = null;
    }

    private AuroraNativePageLoader.Callback callback(boolean notifyRendered) {
        return callback(notifyRendered, false, 0, 0);
    }

    private AuroraNativePageLoader.Callback callback(boolean notifyRendered, boolean tap, float tapX, float tapY) {
        final long expected = generation;
        return new AuroraNativePageLoader.Callback() {
            private boolean notified;
            private void ui(Runnable run) {
                activity.runOnUiThread(() -> {
                    if (!closed && generation == expected && !activity.isDestroyed()) run.run();
                });
            }
            @Override public void onDisplayList(DisplayList list) {
                ui(() -> {
                    view.setDisplayList(list);
                    if (notifyRendered && !notified) {
                        notified = true;
                        listener.onRendered();
                    }
                });
            }
            @Override public void onError(String error) { ui(() -> listener.onError(error)); }
            @Override public void onNavigationRequested(String url) { ui(() -> listener.onNavigation(url)); }
            @Override public void onPageErrors(String json) {
                ui(() -> {
                    try {
                        org.json.JSONArray errors = new org.json.JSONArray(json);
                        if (errors.length() > 0) listener.onError(errors.getString(errors.length() - 1));
                    } catch (JSONException error) { listener.onError("Invalid Lua diagnostics: " + error.getMessage()); }
                });
            }
            @Override public void onTextInputState(String json) {
                ui(() -> {
                    boolean was = view.isTextInputActive();
                    if (tap) {
                        try {
                            org.json.JSONObject state = new org.json.JSONObject(json);
                            // Never log field values; only the engine's hit-test target.
                            android.util.Log.d("AuroraPreview", "Native tap x=" + tapX + " y=" + tapY
                                    + " target=" + safeDiagnostic(state.optString("lastTapTargetTag", ""))
                                    + "#" + safeDiagnostic(state.optString("lastTapTargetId", "")));
                        } catch (JSONException ignored) {}
                    }
                    try { view.setTextInputState(json); }
                    catch (JSONException error) { listener.onError(error.getMessage()); return; }
                    boolean editable = view.isTextInputActive();
                    InputMethodManager ime = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
                    if (editable && (!was || tap)) {
                        view.requestFocus();
                        if (ime != null) {
                            ime.restartInput(view);
                            ime.showSoftInput(view, InputMethodManager.SHOW_IMPLICIT);
                        }
                    } else if (!editable && was && ime != null) {
                        ime.hideSoftInputFromWindow(view.getWindowToken(), 0);
                    }
                });
            }
        };
    }

    private static String safeDiagnostic(String value) {
        String bounded = value.substring(0, Math.min(value.length(), 120));
        return bounded.replace('\n', ' ').replace('\r', ' ');
    }

    void updatePageTheme(){if(!closed)loader.applyPageColorScheme(callback(false));}
    void setActive(boolean active) {
        if (!closed){loader.setFrameSchedulingEnabled(active);if(active)updatePageTheme();}
    }

    @Override public void close() {
        if (closed) return;
        closed = true;
        generation++;
        view.setViewportListener(null);
        view.setInputListener(null);
        loader.close();
    }
}
