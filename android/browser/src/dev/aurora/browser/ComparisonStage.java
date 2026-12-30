package dev.aurora.browser;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;

/** Independent renderer surfaces in single, split, or spatially clipped overlay modes. */
final class ComparisonStage extends ViewGroup {
    static final int AURORA = 0, REFERENCE = 1, SIDE = 2, WIPE = 3;
    interface SplitListener { void onSplitChanged(int percent); }

    private final AuroraViewportFrame aurora;
    private View reference;
    private int mode = AURORA, split = 50;
    private SplitListener listener;
    private final Paint handlePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private boolean dragging;
    private View wipeTouchTarget;

    ComparisonStage(Context context, AuroraViewportFrame aurora) {
        super(context);
        this.aurora = aurora;
        setClipChildren(true);
        setBackgroundColor(Color.rgb(234, 232, 241));
        addView(aurora);
    }

    void setReference(View view) {
        if (reference == view) return;
        if (reference != null) removeView(reference);
        reference = view;
        if (reference != null) addView(reference);
        updateVisibility();
        requestLayout();
    }

    void setMode(int next) {
        if (next < AURORA || next > WIPE) throw new IllegalArgumentException("Unknown comparison mode");
        if (mode == next) return;
        dragging = false; wipeTouchTarget = null;
        mode = next;
        updateVisibility();
        applyClip();
        requestLayout();
        invalidate();
    }

    void setSplitListener(SplitListener listener) { this.listener = listener; }
    void setSplit(int percent) {
        int next = Math.max(0, Math.min(100, percent));
        if (next == split) return;
        split = next;
        applyClip();
        invalidate();
    }

    private void updateVisibility() {
        aurora.setVisibility(mode == REFERENCE ? INVISIBLE : VISIBLE);
        if (reference != null) reference.setVisibility(mode == AURORA ? INVISIBLE : VISIBLE);
    }

    private boolean wide() {
        return getResources().getConfiguration().screenWidthDp >= 650;
    }
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private int dividerX() { return Math.round(getWidth() * split / 100f); }
    private void applyClip() {
        aurora.setExposedWidth(mode==REFERENCE?0:mode==WIPE?dividerX():aurora.getWidth());
        if (reference == null) return;
        reference.setClipBounds(mode == WIPE
                ? new Rect(dividerX(), 0, getWidth(), getHeight()) : null);
    }

    @Override protected LayoutParams generateDefaultLayoutParams() {
        return new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT);
    }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        int w = MeasureSpec.getSize(widthSpec), h = MeasureSpec.getSize(heightSpec);
        setMeasuredDimension(w, h);
        int paneW = w, paneH = h;
        if (mode == SIDE) {
            // Exactly the same viewport for both renderers; on narrow devices
            // the equal-height panes are stacked instead of becoming tiny.
            if (wide()) paneW = Math.max(0, (w - dp(6)) / 2);
            else paneH = Math.max(0, (h - dp(6)) / 2);
        }
        final int mw = MeasureSpec.makeMeasureSpec(paneW, MeasureSpec.EXACTLY);
        final int mh = MeasureSpec.makeMeasureSpec(paneH, MeasureSpec.EXACTLY);
        aurora.measure(mw, mh);
        if (reference != null) reference.measure(mw, mh);
    }

    @Override protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
        int w = right - left, h = bottom - top;
        int aw = aurora.getMeasuredWidth(), ah = aurora.getMeasuredHeight();
        aurora.layout(0, 0, aw, ah);
        if (reference != null) {
            int x = mode == SIDE && wide() ? w - reference.getMeasuredWidth() : 0;
            int y = mode == SIDE && !wide() ? h - reference.getMeasuredHeight() : 0;
            reference.layout(x, y, x + reference.getMeasuredWidth(), y + reference.getMeasuredHeight());
        }
        applyClip();
    }

    @Override protected void dispatchDraw(Canvas canvas) {
        super.dispatchDraw(canvas);
        if (mode != WIPE || reference == null) return;
        float divider = dividerX();
        handlePaint.setColor(Color.rgb(28, 32, 46));
        handlePaint.setStrokeWidth(dp(4));
        canvas.drawLine(divider, 0, divider, getHeight(), handlePaint);
        handlePaint.setColor(Color.WHITE);
        handlePaint.setStrokeWidth(dp(2));
        canvas.drawLine(divider, 0, divider, getHeight(), handlePaint);
        float center = Math.max(dp(17), Math.min(getWidth() - dp(17), divider));
        float y = getHeight() / 2f;
        handlePaint.setColor(Color.rgb(28, 32, 46));
        canvas.drawCircle(center, y, dp(17), handlePaint);
        handlePaint.setColor(Color.WHITE);
        handlePaint.setTextSize(dp(18));
        handlePaint.setTextAlign(Paint.Align.CENTER);
        canvas.drawText("↔", center, y - (handlePaint.ascent() + handlePaint.descent()) / 2, handlePaint);
    }

    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        if (mode != WIPE || reference == null) return super.dispatchTouchEvent(event);
        final int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            dragging = Math.abs(event.getX() - dividerX()) <= dp(20);
            wipeTouchTarget = dragging ? null : (event.getX() < dividerX() ? aurora : reference);
            if (dragging && getParent() != null) getParent().requestDisallowInterceptTouchEvent(true);
        }
        if (dragging) {
            // Retain a single divider gesture even if the finger moves beyond
            // the handle. The concealed renderer never receives this event.
            if (action == MotionEvent.ACTION_MOVE || action == MotionEvent.ACTION_UP) {
                if (getWidth() > 0) {
                    setSplit(Math.round(event.getX() * 100f / getWidth()));
                    if (listener != null) listener.onSplitChanged(split);
                }
            }
            if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                dragging = false;
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(false);
            }
            return true;
        }
        View target = wipeTouchTarget;
        if (target == null) return false;
        MotionEvent local = MotionEvent.obtain(event);
        local.offsetLocation(-target.getLeft(), -target.getTop());
        boolean handled;
        try { handled = target.dispatchTouchEvent(local); }
        finally { local.recycle(); }
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) wipeTouchTarget = null;
        return handled;
    }
}
