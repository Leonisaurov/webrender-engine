package dev.aurora.browser;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BlurMaskFilter;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.DashPathEffect;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.os.Build;
import android.text.Editable;
import android.text.SpannableStringBuilder;
import android.view.KeyEvent;
import android.util.AttributeSet;
import android.util.Base64;
import android.view.MotionEvent;
import android.view.ViewConfiguration;
import android.view.View;
import android.view.inputmethod.BaseInputConnection;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.ExtractedText;
import android.view.inputmethod.ExtractedTextRequest;
import android.view.inputmethod.InputConnection;
import android.text.InputType;

import com.aurora.runtime.NativeQuickJsRuntime;

import org.json.JSONException;
import org.json.JSONArray;
import org.json.JSONObject;

/** Native Android Canvas surface for Aurora-compatible JSON display-list batches. */
public final class AuroraSurfaceView extends View {
    public interface ViewportListener {
        void onViewportChanged(float widthCssPx, float heightCssPx, float density);
    }

    public interface InputListener {
        void onScroll(float xCssPx, float yCssPx, float deltaXCssPx, float deltaYCssPx,
                      boolean dispatchWheel, String pointerMovesJson);
        void onPointerEvent(String type, float xCssPx, float yCssPx, int buttons,
                            String pointerEventsJson);
        void onTap(float xCssPx, float yCssPx);
        void onCommitText(String text);
        void onSetComposingText(String text);
        void onFinishComposingText();
        void onDeleteSurroundingText(int beforeLength, int afterLength);
        void onSetTextSelection(int start, int end);
        void onKey(String key, String code);
    }

    interface ContextPressListener { void onContextPress(float xCssPx,float yCssPx); }
    private ContextPressListener contextPressListener;
    void setContextPressListener(ContextPressListener listener){contextPressListener=listener;}
    interface InspectorTapListener { void onInspectTap(float xCssPx, float yCssPx); }
    private InspectorTapListener inspectorTapListener;
    private boolean inspectorGesture, inspectorMoved;
    private float inspectorDownX, inspectorDownY;
    private RectF inspectorBounds;
    private final Paint inspectorPaint = new Paint(Paint.ANTI_ALIAS_FLAG);

    void setInspectorTapListener(InspectorTapListener listener) {
        inspectorTapListener = listener;
        if (listener == null) setInspectorBounds(null);
    }

    void setInspectorBounds(RectF bounds) {
        inspectorBounds = bounds == null ? null : new RectF(bounds);
        postInvalidateOnAnimation();
    }

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
    private final float density;
    private final int touchSlop;
    private volatile DisplayList displayList = emptyDisplayList();
    private ViewportListener viewportListener;
    private volatile InputListener inputListener;
    private float downX;
    private float downY;
    private float lastX;
    private float lastY;
    private boolean touchMoved;
    private boolean multiTouchGesture;
    private int primaryTouchId = -1;
    private volatile boolean textInputEditable;
    private volatile boolean textInputMultiline;
    private volatile String textInputType = "text";
    private volatile String textInputValue = "";
    private volatile int selectionStart;
    private volatile int selectionEnd;
    private volatile AuroraInputConnection inputConnection;

    public AuroraSurfaceView(Context context) {
        this(context, null);
    }

    public AuroraSurfaceView(Context context, AttributeSet attrs) {
        super(context, attrs);
        density = getResources().getDisplayMetrics().density;
        touchSlop = ViewConfiguration.get(context).getScaledTouchSlop();
        setWillNotDraw(false);
        setLayerType(View.LAYER_TYPE_HARDWARE, null);
        setFocusable(true);
        setFocusableInTouchMode(true);
        setClickable(true);
        setContentDescription("Native Android Canvas surface");
    }

    public void setDisplayListJson(String json) throws JSONException {
        setDisplayList(DisplayList.parse(json));
    }

    /** Replacing the whole list is the bridge boundary. Individual commands stay on the UI side. */
    public void setDisplayList(DisplayList next) {
        if (next == null) throw new IllegalArgumentException("Display list cannot be null");
        DisplayList previous = displayList;
        displayList = next;
        if (previous != next) previous.recycleTransientResources();
        postInvalidateOnAnimation();
    }

    public DisplayList getDisplayList() {
        return displayList;
    }

    public float getCssViewportWidth() {
        return density == 0 ? 0 : getWidth() / density;
    }

    public float getCssViewportHeight() {
        return density == 0 ? 0 : getHeight() / density;
    }

    public float getDensity() {
        return density;
    }

    public void setViewportListener(ViewportListener listener) {
        viewportListener = listener;
        notifyViewportChanged();
    }

    public void setInputListener(InputListener listener) {
        inputListener = listener;
        setClickable(listener != null);
    }

    public void setTextInputState(String json) throws JSONException {
        org.json.JSONObject state = new org.json.JSONObject(json);
        textInputEditable = state.optBoolean("editable", false);
        textInputMultiline = state.optBoolean("multiline", false);
        textInputType = state.optString("inputType", "text");
        textInputValue = state.optString("value", "");
        selectionStart = Math.max(0, Math.min(textInputValue.length(), state.optInt("selectionStart", textInputValue.length())));
        selectionEnd = Math.max(selectionStart, Math.min(textInputValue.length(), state.optInt("selectionEnd", selectionStart)));
        if (inputConnection != null) inputConnection.updateSnapshot(textInputValue, selectionStart, selectionEnd);
        if (!textInputEditable) inputConnection = null;
    }

    public boolean isTextInputActive() {
        return textInputEditable;
    }

    @Override
    public boolean onCheckIsTextEditor() {
        return textInputEditable;
    }

    @Override
    public InputConnection onCreateInputConnection(EditorInfo outAttrs) {
        if (!textInputEditable) return null;
        outAttrs.inputType = androidInputType();
        outAttrs.imeOptions = textInputMultiline
                ? EditorInfo.IME_ACTION_NONE
                : EditorInfo.IME_ACTION_DONE | EditorInfo.IME_FLAG_NO_EXTRACT_UI;
        inputConnection = new AuroraInputConnection(this);
        return inputConnection;
    }

    private int androidInputType() {
        if ("number".equals(textInputType)) {
            return InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL | InputType.TYPE_NUMBER_FLAG_SIGNED;
        }
        if ("tel".equals(textInputType)) return InputType.TYPE_CLASS_PHONE;
        int type = InputType.TYPE_CLASS_TEXT;
        if (textInputMultiline) return type | InputType.TYPE_TEXT_FLAG_MULTI_LINE;
        if ("email".equals(textInputType)) return type | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS;
        if ("url".equals(textInputType)) return type | InputType.TYPE_TEXT_VARIATION_URI;
        if ("password".equals(textInputType)) return type | InputType.TYPE_TEXT_VARIATION_PASSWORD;
        if ("search".equals(textInputType)) return type | InputType.TYPE_TEXT_VARIATION_WEB_EDIT_TEXT;
        return type;
    }

    private static final class AuroraInputConnection extends BaseInputConnection {
        private final AuroraSurfaceView surface;
        private final SpannableStringBuilder editable;
        private int start;
        private int end;
        private int composingStart = -1;
        private int composingEnd = -1;

        AuroraInputConnection(AuroraSurfaceView surface) {
            super(surface, true);
            this.surface = surface;
            editable = new SpannableStringBuilder(surface.textInputValue);
            start = surface.selectionStart;
            end = surface.selectionEnd;
        }

        synchronized void updateSnapshot(String value, int selectionStart, int selectionEnd) {
            editable.replace(0, editable.length(), value);
            start = Math.max(0, Math.min(editable.length(), selectionStart));
            end = Math.max(start, Math.min(editable.length(), selectionEnd));
            if (composingStart >= 0 && (composingEnd > editable.length()
                    || composingStart > composingEnd)) {
                composingStart = composingEnd = -1;
            }
        }

        private void replaceRange(int from, int to, CharSequence text) {
            int boundedFrom = Math.max(0, Math.min(editable.length(), from));
            int boundedTo = Math.max(boundedFrom, Math.min(editable.length(), to));
            editable.replace(boundedFrom, boundedTo, text == null ? "" : text);
            start = end = boundedFrom + (text == null ? 0 : text.length());
        }

        @Override
        public synchronized Editable getEditable() {
            return editable;
        }

        @Override
        public synchronized boolean commitText(CharSequence text, int newCursorPosition) {
            int from = composingStart >= 0 ? composingStart : start;
            int to = composingEnd >= 0 ? composingEnd : end;
            replaceRange(from, to, text);
            composingStart = composingEnd = -1;
            InputListener listener = surface.inputListener;
            if (listener != null) listener.onCommitText(text == null ? "" : text.toString());
            return true;
        }

        @Override
        public synchronized boolean setComposingText(CharSequence text, int newCursorPosition) {
            int from = composingStart >= 0 ? composingStart : start;
            int to = composingEnd >= 0 ? composingEnd : end;
            composingStart = from;
            replaceRange(from, to, text);
            composingEnd = end;
            InputListener listener = surface.inputListener;
            if (listener != null) listener.onSetComposingText(text == null ? "" : text.toString());
            return true;
        }

        @Override
        public synchronized boolean finishComposingText() {
            composingStart = composingEnd = -1;
            InputListener listener = surface.inputListener;
            if (listener != null) listener.onFinishComposingText();
            return true;
        }

        @Override
        public synchronized boolean deleteSurroundingText(int beforeLength, int afterLength) {
            int from = Math.max(0, start - Math.max(0, beforeLength));
            int to = Math.min(editable.length(), end + Math.max(0, afterLength));
            replaceRange(from, to, "");
            composingStart = composingEnd = -1;
            InputListener listener = surface.inputListener;
            if (listener != null) listener.onDeleteSurroundingText(beforeLength, afterLength);
            return true;
        }

        @Override
        public synchronized boolean setSelection(int start, int end) {
            this.start = Math.max(0, Math.min(editable.length(), start));
            this.end = Math.max(this.start, Math.min(editable.length(), end));
            InputListener listener = surface.inputListener;
            if (listener != null) listener.onSetTextSelection(this.start, this.end);
            return true;
        }

        @Override
        public synchronized CharSequence getTextBeforeCursor(int length, int flags) {
            int cursor = Math.max(0, start);
            return editable.subSequence(Math.max(0, cursor - Math.max(0, length)), cursor);
        }

        @Override
        public synchronized CharSequence getTextAfterCursor(int length, int flags) {
            return editable.subSequence(end, Math.min(editable.length(), end + Math.max(0, length)));
        }

        @Override
        public synchronized CharSequence getSelectedText(int flags) {
            return start == end ? "" : editable.subSequence(start, end);
        }

        @Override
        public synchronized ExtractedText getExtractedText(ExtractedTextRequest request, int flags) {
            ExtractedText result = new ExtractedText();
            result.text = editable;
            result.startOffset = 0;
            result.selectionStart = start;
            result.selectionEnd = end;
            return result;
        }

        @Override
        public boolean sendKeyEvent(KeyEvent event) {
            if (event.getAction() != KeyEvent.ACTION_DOWN) return true;
            String key;
            switch (event.getKeyCode()) {
                case KeyEvent.KEYCODE_DEL: key = "Backspace"; break;
                case KeyEvent.KEYCODE_FORWARD_DEL: key = "Delete"; break;
                case KeyEvent.KEYCODE_DPAD_LEFT: key = "ArrowLeft"; break;
                case KeyEvent.KEYCODE_DPAD_RIGHT: key = "ArrowRight"; break;
                case KeyEvent.KEYCODE_MOVE_HOME: key = "Home"; break;
                case KeyEvent.KEYCODE_MOVE_END: key = "End"; break;
                case KeyEvent.KEYCODE_ENTER: key = "Enter"; break;
                default: return false;
            }
            InputListener listener = surface.inputListener;
            if (listener != null) listener.onKey(key, KeyEvent.keyCodeToString(event.getKeyCode()));
            return true;
        }

        @Override
        public boolean performEditorAction(int actionCode) {
            InputListener listener = surface.inputListener;
            if (listener == null) return false;
            listener.onKey("Enter", "Enter");
            return true;
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        InputListener listener = inputListener;
        if (!textInputEditable && listener != null && inspectorTapListener == null &&
                keyCode == KeyEvent.KEYCODE_SPACE && !event.isCtrlPressed() && !event.isAltPressed() &&
                !event.isMetaPressed()) {
            if (event.getRepeatCount() == 0) listener.onKey(" ", "Space");
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (!textInputEditable && inputListener != null && inspectorTapListener == null &&
                keyCode == KeyEvent.KEYCODE_SPACE && !event.isCtrlPressed() && !event.isAltPressed() &&
                !event.isMetaPressed()) return true;
        return super.onKeyUp(keyCode, event);
    }

    @Override
    public boolean onTouchEvent(MotionEvent event) {
        if (inspectorTapListener != null || inspectorGesture) return inspectTouch(event);
        InputListener listener = inputListener;
        if (listener == null) return super.onTouchEvent(event);
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                if (!hasFocus()) requestFocus();
                int downIndex = event.getActionIndex();
                primaryTouchId = event.getPointerId(downIndex);
                multiTouchGesture = false;
                downX = lastX = event.getX(downIndex);
                downY = lastY = event.getY(downIndex);
                touchMoved = false;
                listener.onPointerEvent("pointerdown", downX / density, downY / density, 1,
                        pointerBatchJson(event, new int[] { downIndex }, new int[] { 1 }));
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(true);
                return true;
            case MotionEvent.ACTION_POINTER_DOWN:
                int addedIndex = event.getActionIndex();
                multiTouchGesture = true;
                listener.onPointerEvent("pointerdown", event.getX(addedIndex) / density,
                        event.getY(addedIndex) / density, 1,
                        pointerBatchJson(event, new int[] { addedIndex }, new int[] { 1 }));
                return true;
            case MotionEvent.ACTION_MOVE:
                int primaryIndex = primaryTouchId < 0 ? 0 : event.findPointerIndex(primaryTouchId);
                if (primaryIndex < 0) primaryIndex = 0;
                float x = event.getX(primaryIndex);
                float y = event.getY(primaryIndex);
                if (!touchMoved && Math.hypot(x - downX, y - downY) > touchSlop) touchMoved = true;
                listener.onScroll(x / density, y / density,
                        touchMoved ? (lastX - x) / density : 0,
                        touchMoved ? (lastY - y) / density : 0, touchMoved,
                        pointerBatchJson(event, allPointerIndexes(event), activePointerButtons(event)));
                lastX = x;
                lastY = y;
                return true;
            case MotionEvent.ACTION_POINTER_UP:
                int liftedIndex = event.getActionIndex();
                listener.onPointerEvent("pointerup", event.getX(liftedIndex) / density,
                        event.getY(liftedIndex) / density, 0,
                        pointerBatchJson(event, new int[] { liftedIndex }, new int[] { 0 }));
                return true;
            case MotionEvent.ACTION_UP:
                int upIndex = event.getActionIndex();
                float upX = event.getX(upIndex);
                float upY = event.getY(upIndex);
                boolean contextPress=contextPressListener!=null&&!touchMoved&&!multiTouchGesture
                        &&Math.hypot(upX-downX,upY-downY)<=touchSlop
                        &&event.getEventTime()-event.getDownTime()>=ViewConfiguration.getLongPressTimeout();
                listener.onPointerEvent(contextPress?"pointercancel":"pointerup", upX / density, upY / density, 0,
                        pointerBatchJson(event, new int[] { upIndex }, new int[] { 0 }));
                if(contextPress){ contextPressListener.onContextPress(upX/density,upY/density); }
                else if (!touchMoved && !multiTouchGesture && Math.hypot(upX - downX, upY - downY) <= touchSlop) {
                    listener.onTap(upX / density, upY / density);
                    performClick();
                }
                touchMoved = false;
                primaryTouchId = -1;
                multiTouchGesture = false;
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(false);
                return true;
            case MotionEvent.ACTION_CANCEL:
                listener.onPointerEvent("pointercancel", event.getX() / density, event.getY() / density, 0,
                        pointerBatchJson(event, allPointerIndexes(event), zeroPointerButtons(event)));
                touchMoved = false;
                primaryTouchId = -1;
                multiTouchGesture = false;
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(false);
                return true;
            default:
                return true;
        }
    }

    /** Inspector mode deliberately consumes the whole touch sequence: no guest
     * pointer, touch, mouse, click or default activation is dispatched. */
    private boolean inspectTouch(MotionEvent event) {
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                inspectorGesture = true;
                inspectorMoved = false;
                inspectorDownX = event.getX();
                inspectorDownY = event.getY();
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(true);
                return true;
            case MotionEvent.ACTION_POINTER_DOWN:
                inspectorMoved = true;
                return true;
            case MotionEvent.ACTION_MOVE:
                if (Math.hypot(event.getX() - inspectorDownX, event.getY() - inspectorDownY) > touchSlop)
                    inspectorMoved = true;
                return true;
            case MotionEvent.ACTION_UP:
                InspectorTapListener listener = inspectorTapListener;
                if (inspectorGesture && !inspectorMoved && listener != null
                        && Math.hypot(event.getX() - inspectorDownX, event.getY() - inspectorDownY) <= touchSlop) {
                    listener.onInspectTap(event.getX() / density, event.getY() / density);
                }
                inspectorGesture = false;
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(false);
                return true;
            case MotionEvent.ACTION_CANCEL:
                inspectorGesture = false;
                inspectorMoved = false;
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(false);
                return true;
            default:
                return true;
        }
    }

    private int[] allPointerIndexes(MotionEvent event) {
        int[] indexes = new int[event.getPointerCount()];
        for (int i = 0; i < indexes.length; i++) indexes[i] = i;
        return indexes;
    }

    private int[] activePointerButtons(MotionEvent event) {
        int[] buttons = new int[event.getPointerCount()];
        for (int i = 0; i < buttons.length; i++) buttons[i] = 1;
        return buttons;
    }

    private int[] zeroPointerButtons(MotionEvent event) {
        return new int[event.getPointerCount()];
    }

    private String pointerBatchJson(MotionEvent event, int[] indexes, int[] buttons) {
        JSONArray events = new JSONArray();
        int[] screenLocation = new int[2];
        getLocationOnScreen(screenLocation);
        for (int i = 0; i < indexes.length; i++) {
            int index = indexes[i];
            JSONObject pointer = new JSONObject();
            try {
                pointer.put("clientX", event.getX(index) / density);
                pointer.put("clientY", event.getY(index) / density);
                pointer.put("screenX", (screenLocation[0] + event.getX(index)) / density);
                pointer.put("screenY", (screenLocation[1] + event.getY(index)) / density);
                pointer.put("pointerId", event.getPointerId(index) + 1);
                pointer.put("pointerType", "touch");
                pointer.put("isPrimary", event.getPointerId(index) == primaryTouchId);
                pointer.put("width", Math.max(1f, event.getTouchMajor(index) / density));
                pointer.put("height", Math.max(1f, event.getTouchMinor(index) / density));
                pointer.put("pressure", Math.max(0f, Math.min(1f, event.getPressure(index))));
                pointer.put("button", 0);
                pointer.put("buttons", buttons[i]);
            } catch (JSONException invalidPointer) {
                throw new IllegalStateException("Could not encode Android touch input", invalidPointer);
            }
            events.put(pointer);
        }
        return events.toString();
    }

    @Override
    public boolean performClick() {
        super.performClick();
        return true;
    }

    @Override
    protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
        super.onSizeChanged(width, height, oldWidth, oldHeight);
        notifyViewportChanged();
    }

    private void notifyViewportChanged() {
        ViewportListener listener = viewportListener;
        if (listener != null) {
            listener.onViewportChanged(getCssViewportWidth(), getCssViewportHeight(), density);
        }
    }

    private NativeMediaLabFrameRegistry nativeMediaLabRegistry;
    void setNativeMediaLabRegistry(NativeMediaLabFrameRegistry registry){nativeMediaLabRegistry=registry;invalidate();}
    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int save = canvas.save();
        canvas.scale(density, density);
        NativeMediaLabFrameRegistry.drawScope(this,nativeMediaLabRegistry,()->drawCommands(canvas,displayList,paint));
        RectF highlight = inspectorBounds;
        if (highlight != null && !highlight.isEmpty()) {
            inspectorPaint.setStyle(Paint.Style.FILL);
            inspectorPaint.setColor(0x403B82F6);
            canvas.drawRect(highlight, inspectorPaint);
            inspectorPaint.setStyle(Paint.Style.STROKE);
            inspectorPaint.setStrokeWidth(1.5f);
            inspectorPaint.setColor(0xFF2563EB);
            canvas.drawRect(highlight, inspectorPaint);
        }
        canvas.restoreToCount(save);
    }

    private static void drawCommands(Canvas canvas, DisplayList list, Paint paint) {
        int frameSave = canvas.save();
        Matrix commandMatrix = new Matrix();
        for (DisplayList.Command command : list.commands()) {
            if (command.operation == DisplayList.Operation.SAVE) {
                canvas.save();
                continue;
            }
            if (command.operation == DisplayList.Operation.RESTORE) {
                canvas.restore();
                continue;
            }
            if (command.operation == DisplayList.Operation.CLIP) {
                canvas.clipPath(buildPath(command));
                continue;
            }
            int commandSave = canvas.save();
            try {
                if (command.operation != DisplayList.Operation.PIXEL_DATA) {
                    float[] transform = command.transform;
                    if (transform[0] != 1f || transform[1] != 0f || transform[2] != 0f
                            || transform[3] != 1f || transform[4] != 0f || transform[5] != 0f) {
                        commandMatrix.setValues(new float[]{transform[0], transform[2], transform[4],
                                transform[1], transform[3], transform[5], 0f, 0f, 1f});
                        canvas.concat(commandMatrix);
                    }
                }
                drawHardShadow(canvas, command);
                switch (command.operation) {
                case CLEAR:
                    if (command.transparentClear) {
                        if (command.clearHasBounds) {
                            int clearSave = canvas.save();
                            canvas.clipRect(command.x, command.y,
                                    command.x + command.width, command.y + command.height);
                            canvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR);
                            canvas.restoreToCount(clearSave);
                        } else {
                            canvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR);
                        }
                    } else {
                        canvas.drawColor(withOpacity(command.color, command.alpha), PorterDuff.Mode.SRC);
                    }
                    break;
                case RECT:
                    configureCommandPaint(paint, command);
                    paint.setStyle(Paint.Style.FILL);
                    canvas.drawRect(command.x, command.y, command.x + command.width,
                            command.y + command.height, paint);
                    break;
                case TEXT:
                    configureCommandPaint(paint, command);
                    paint.setStyle(command.textStroke ? Paint.Style.STROKE : Paint.Style.FILL);
                    if (command.textStroke) {
                        paint.setStrokeWidth(command.width);
                        paint.setStrokeJoin(Paint.Join.MITER);
                        paint.setStrokeMiter(command.miterLimit);
                    }
                    configureTextPaint(paint, command);
                    applyTextWidth(paint, command);
                    canvas.drawText(command.text, command.x, textBaseline(command, paint), paint);
                    break;
                case LINE:
                    configureCommandPaint(paint, command);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(command.width);
                    paint.setStrokeCap(Paint.Cap.BUTT);
                    paint.setStrokeJoin(Paint.Join.MITER);
                    paint.setStrokeMiter(command.miterLimit);
                    configureLineDash(paint, command);
                    canvas.drawLine(command.x, command.y, command.x2, command.y2, paint);
                    break;
                case PATH:
                    configureCommandPaint(paint, command);
                    Path path = buildPath(command);
                    if (command.pathStroke) {
                        paint.setStyle(Paint.Style.STROKE);
                        paint.setStrokeWidth(command.width);
                        paint.setStrokeCap(command.lineCap);
                        paint.setStrokeJoin(command.lineJoin);
                        paint.setStrokeMiter(command.miterLimit);
                        configureLineDash(paint, command);
                    } else {
                        paint.setStyle(Paint.Style.FILL);
                    }
                    canvas.drawPath(path, paint);
                    break;
                case SAVE:
                case RESTORE:
                    break;
                case CLIP:
                    canvas.clipPath(buildPath(command));
                    break;
                case IMAGE:
                    drawOffscreenImage(canvas, command, paint);
                    break;
                case PIXEL_DATA:
                    drawPixelData(canvas, command, paint);
                    break;
                }
            } finally {
                canvas.restoreToCount(commandSave);
            }
        }
        canvas.restoreToCount(frameSave);
    }

    private static void drawOffscreenImage(Canvas canvas, DisplayList.Command command, Paint paint) {
        if (command.sourceWidth <= 0 || command.sourceHeight <= 0) return;
        if (command.imageId != null) {
            Bitmap bitmap = NativeMediaLabFrameRegistry.reserved(command.imageId) ? NativeMediaLabFrameRegistry.lookup(command) : NativeQuickJsRuntime.imageBitmap(command.imageId);
            if (bitmap == null || bitmap.isRecycled()) return;
            float sourceLeft = Math.max(0, command.sourceX);
            float sourceTop = Math.max(0, command.sourceY);
            float sourceRight = Math.min(command.canvasWidth, command.sourceX + command.sourceWidth);
            float sourceBottom = Math.min(command.canvasHeight, command.sourceY + command.sourceHeight);
            if (sourceRight <= sourceLeft || sourceBottom <= sourceTop) return;
            float scaleX = bitmap.getWidth() / command.canvasWidth;
            float scaleY = bitmap.getHeight() / command.canvasHeight;
            int left = Math.max(0, Math.min(bitmap.getWidth(), Math.round(sourceLeft * scaleX)));
            int top = Math.max(0, Math.min(bitmap.getHeight(), Math.round(sourceTop * scaleY)));
            int right = Math.max(left, Math.min(bitmap.getWidth(), Math.round(sourceRight * scaleX)));
            int bottom = Math.max(top, Math.min(bitmap.getHeight(), Math.round(sourceBottom * scaleY)));
            if (right <= left || bottom <= top) return;
            float destinationLeft = command.x
                    + (sourceLeft - command.sourceX) / command.sourceWidth * command.width;
            float destinationTop = command.y
                    + (sourceTop - command.sourceY) / command.sourceHeight * command.height;
            float destinationRight = command.x
                    + (sourceRight - command.sourceX) / command.sourceWidth * command.width;
            float destinationBottom = command.y
                    + (sourceBottom - command.sourceY) / command.sourceHeight * command.height;
            configureCommandPaint(paint, Color.WHITE, command);
            paint.setFilterBitmap(command.imageSmoothingEnabled);
            canvas.drawBitmap(bitmap, new Rect(left, top, right, bottom),
                    new RectF(destinationLeft, destinationTop, destinationRight, destinationBottom), paint);
            return;
        }
        if (command.imageCommands == null) return;
        int frameSave = canvas.save();
        RectF bounds = new RectF(command.x, command.y,
                command.x + command.width, command.y + command.height);
        if (command.alpha < 1f || command.gradient.compositeMode != PorterDuff.Mode.SRC_OVER
                || hasCanvasEffects(command)
                || requiresIsolatedLayer(command.imageCommands)) {
            configureCommandPaint(paint, Color.WHITE, command);
            canvas.saveLayer(bounds, paint);
        } else {
            canvas.save();
        }
        canvas.translate(command.x, command.y);
        canvas.scale(command.width / command.sourceWidth, command.height / command.sourceHeight);
        canvas.translate(-command.sourceX, -command.sourceY);
        canvas.clipRect(0, 0, command.canvasWidth, command.canvasHeight);
        canvas.clipRect(command.sourceX, command.sourceY,
                command.sourceX + command.sourceWidth, command.sourceY + command.sourceHeight);
        drawCommands(canvas, command.imageCommands, paint);
        canvas.restoreToCount(frameSave);
    }

    private static void drawPixelData(Canvas canvas, DisplayList.Command command, Paint paint) {
        Bitmap bitmap = command.pixelDataBitmap;
        if (bitmap == null || bitmap.isRecycled() || command.width <= 0 || command.height <= 0) return;
        int sourceX = command.pixelSourceX;
        int sourceY = command.pixelSourceY;
        int sourceWidth = Math.round(command.width);
        int sourceHeight = Math.round(command.height);
        configurePaint(paint, Color.WHITE, 1f);
        paint.setFilterBitmap(false);
        paint.setAntiAlias(false);
        canvas.drawBitmap(bitmap, new Rect(sourceX, sourceY, sourceX + sourceWidth, sourceY + sourceHeight),
                new RectF(command.x, command.y, command.x + command.width, command.y + command.height), paint);
    }

    private static boolean requiresIsolatedLayer(DisplayList list) {
        for (DisplayList.Command command : list.commands()) {
            if (command.operation == DisplayList.Operation.CLEAR) return true;
            if (command.gradient != null && command.gradient.compositeMode != PorterDuff.Mode.SRC_OVER) return true;
            if (command.operation == DisplayList.Operation.IMAGE && command.imageCommands != null
                    && (command.alpha < 1f || (command.gradient != null
                    && command.gradient.compositeMode != PorterDuff.Mode.SRC_OVER)
                    || requiresIsolatedLayer(command.imageCommands))) return true;
        }
        return false;
    }

    private static Path buildPath(DisplayList.Command command) {
        Path path = new Path();
        path.setFillType(command.pathFillType);
        for (DisplayList.PathSegment segment : command.pathSegments) {
            switch (segment.verb) {
                case "M": path.moveTo(segment.x1, segment.y1); break;
                case "L": path.lineTo(segment.x1, segment.y1); break;
                case "Q": path.quadTo(segment.x1, segment.y1, segment.x2, segment.y2); break;
                case "C": path.cubicTo(segment.x1, segment.y1, segment.x2, segment.y2,
                        segment.x3, segment.y3); break;
                case "Z": path.close(); break;
                default: throw new IllegalStateException("Unsupported path verb: " + segment.verb);
            }
        }
        return path;
    }

    private static void configurePaint(Paint paint, int color, float opacity) {
        configurePaint(paint, color, opacity, null);
    }

    private static void configurePaint(Paint paint, int color, float opacity, DisplayList.Gradient gradient) {
        configurePaint(paint, color, opacity, gradient, null);
    }

    private static void configurePaint(Paint paint, int color, float opacity, DisplayList.Gradient gradient,
                                       DisplayList.Pattern pattern) {
        configurePaint(paint, color, opacity, gradient, pattern, null);
    }

    private static void configurePaint(Paint paint, int color, float opacity, DisplayList.Gradient gradient,
                                       DisplayList.Pattern pattern, float[] commandTransform) {
        int alpha = Math.round((color >>> 24) * opacity);
        paint.reset();
        paint.setAntiAlias(true);
        paint.setSubpixelText(true);
        paint.setColor((color & 0x00ffffff) | (alpha << 24));
        android.graphics.Shader patternShader = pattern == null ? null : pattern.createShader();
        if (patternShader != null) {
            paint.setAlpha(Math.round(opacity * 255f));
            paint.setShader(patternShader);
        }
        if (gradient != null) {
            android.graphics.Shader shader = patternShader == null ? gradient.createShader(commandTransform) : null;
            if (shader != null) {
                paint.setAlpha(Math.round(opacity * 255f));
                paint.setShader(shader);
            }
            paint.setXfermode(gradient.compositeMode == PorterDuff.Mode.SRC_OVER
                    ? null : new PorterDuffXfermode(gradient.compositeMode));
        }
    }

    private static void configureCommandPaint(Paint paint, DisplayList.Command command) {
        configurePaint(paint, command.color, command.alpha, command.gradient, command.pattern, command.transform);
        applyCanvasEffects(paint, command);
    }

    private static void configureCommandPaint(Paint paint, int color, DisplayList.Command command) {
        configurePaint(paint, color, command.alpha, command.gradient, null, command.transform);
        applyCanvasEffects(paint, command);
    }

    private static boolean hasCanvasEffects(DisplayList.Command command) {
        DisplayList.CanvasFilter filter = command.canvasFilter;
        return (filter != null && (filter.colorFilter != null || filter.blurRadius > 0f))
                || (Color.alpha(command.shadowColor) > 0 && (command.shadowBlur > 0f
                || command.shadowOffsetX != 0f || command.shadowOffsetY != 0f));
    }

    private static void applyCanvasEffects(Paint paint, DisplayList.Command command) {
        DisplayList.CanvasFilter filter = command.canvasFilter;
        if (filter != null) {
            if (filter.colorFilter != null) paint.setColorFilter(filter.colorFilter);
            if (filter.blurRadius > 0f) {
                paint.setMaskFilter(new BlurMaskFilter(filter.blurRadius, BlurMaskFilter.Blur.NORMAL));
            }
        }
        if (Color.alpha(command.shadowColor) > 0 && command.shadowBlur > 0f) {
            paint.setShadowLayer(command.shadowBlur, command.shadowOffsetX,
                    command.shadowOffsetY, command.shadowColor);
        }
    }

    /** Android ignores zero-radius shadow layers; draw the hard shadow as its own shape. */
    private static void drawHardShadow(Canvas canvas, DisplayList.Command command) {
        if (command.shadowBlur > 0f || Color.alpha(command.shadowColor) == 0
                || (command.shadowOffsetX == 0f && command.shadowOffsetY == 0f)) return;
        if (command.operation != DisplayList.Operation.RECT
                && command.operation != DisplayList.Operation.TEXT
                && command.operation != DisplayList.Operation.LINE
                && command.operation != DisplayList.Operation.PATH) return;
        Paint shadow = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        configurePaint(shadow, command.shadowColor, command.alpha);
        int save = canvas.save();
        canvas.translate(command.shadowOffsetX, command.shadowOffsetY);
        switch (command.operation) {
            case RECT:
                shadow.setStyle(Paint.Style.FILL);
                canvas.drawRect(command.x, command.y, command.x + command.width,
                        command.y + command.height, shadow);
                break;
            case TEXT:
                shadow.setStyle(command.textStroke ? Paint.Style.STROKE : Paint.Style.FILL);
                if (command.textStroke) {
                    shadow.setStrokeWidth(command.width);
                    shadow.setStrokeJoin(Paint.Join.MITER);
                    shadow.setStrokeMiter(command.miterLimit);
                }
                configureTextPaint(shadow, command);
                applyTextWidth(shadow, command);
                canvas.drawText(command.text, command.x, textBaseline(command, shadow), shadow);
                break;
            case LINE:
                shadow.setStyle(Paint.Style.STROKE);
                shadow.setStrokeWidth(command.width);
                shadow.setStrokeCap(Paint.Cap.BUTT);
                shadow.setStrokeJoin(Paint.Join.MITER);
                shadow.setStrokeMiter(command.miterLimit);
                configureLineDash(shadow, command);
                canvas.drawLine(command.x, command.y, command.x2, command.y2, shadow);
                break;
            case PATH:
                Path path = buildPath(command);
                if (command.pathStroke) {
                    shadow.setStyle(Paint.Style.STROKE);
                    shadow.setStrokeWidth(command.width);
                    shadow.setStrokeCap(command.lineCap);
                    shadow.setStrokeJoin(command.lineJoin);
                    shadow.setStrokeMiter(command.miterLimit);
                    configureLineDash(shadow, command);
                } else {
                    shadow.setStyle(Paint.Style.FILL);
                }
                canvas.drawPath(path, shadow);
                break;
            default:
                break;
        }
        canvas.restoreToCount(save);
    }

    private static void configureLineDash(Paint paint, DisplayList.Command command) {
        paint.setPathEffect(command.lineDash.length == 0
                ? null : new DashPathEffect(command.lineDash, command.lineDashOffset));
    }

    private static void configureTextPaint(Paint paint, DisplayList.Command command) {
        paint.setTextSize(command.fontSize);
        paint.setTextAlign(command.align);
        paint.setTypeface(createTypeface(command));
        paint.setTextScaleX(command.fontStretch);
        paint.setLetterSpacing(command.fontSize > 0f
                ? command.letterSpacing / command.fontSize : 0f);
    }

    private static void applyTextWidth(Paint paint, DisplayList.Command command) {
        if (command.maxTextWidth <= 0f) return;
        float naturalWidth = paint.measureText(command.text);
        if (naturalWidth > command.maxTextWidth && naturalWidth > 0f) {
            paint.setTextScaleX(paint.getTextScaleX() * command.maxTextWidth / naturalWidth);
        }
    }

    static float measureTextForFixtureTest(DisplayList.Command command) {
        Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        configurePaint(textPaint, command.color, command.alpha, command.gradient);
        configureTextPaint(textPaint, command);
        applyTextWidth(textPaint, command);
        return textPaint.measureText(command.text);
    }

    static boolean bitmapContainsTextColor(Bitmap bitmap, DisplayList.Command command) {
        Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        configurePaint(textPaint, command.color, command.alpha);
        textPaint.setStyle(command.textStroke ? Paint.Style.STROKE : Paint.Style.FILL);
        if (command.textStroke) textPaint.setStrokeWidth(command.width);
        configureTextPaint(textPaint, command);
        applyTextWidth(textPaint, command);

        Rect glyphBounds = new Rect();
        textPaint.getTextBounds(command.text, 0, command.text.length(), glyphBounds);
        float textWidth = textPaint.measureText(command.text);
        float alignedLeft = command.align == Paint.Align.CENTER ? command.x - textWidth / 2f
                : command.align == Paint.Align.RIGHT ? command.x - textWidth : command.x;
        float baseline = textBaseline(command, textPaint);
        int left = Math.max(0, (int) Math.floor(alignedLeft + glyphBounds.left) - 2);
        int right = Math.min(bitmap.getWidth(), (int) Math.ceil(alignedLeft + glyphBounds.right) + 2);
        int top = Math.max(0, (int) Math.floor(baseline + glyphBounds.top) - 2);
        int bottom = Math.min(bitmap.getHeight(), (int) Math.ceil(baseline + glyphBounds.bottom) + 2);

        int expectedRed = Color.red(command.color);
        int expectedGreen = Color.green(command.color);
        int expectedBlue = Color.blue(command.color);
        for (int y = top; y < bottom; y++) {
            for (int x = left; x < right; x++) {
                int pixel = bitmap.getPixel(x, y);
                if (Color.alpha(pixel) >= 200
                        && Math.abs(Color.red(pixel) - expectedRed) <= 24
                        && Math.abs(Color.green(pixel) - expectedGreen) <= 24
                        && Math.abs(Color.blue(pixel) - expectedBlue) <= 24) {
                    return true;
                }
            }
        }
        return false;
    }

    private static Typeface createTypeface(DisplayList.Command command) {
        Typeface webFont = NativeQuickJsRuntime.typefaceFor(command.fontFamily, command.fontWeight, command.italic);
        if (webFont != null) return webFont;
        int legacyStyle = (command.fontWeight >= 600 ? Typeface.BOLD : Typeface.NORMAL)
                | (command.italic ? Typeface.ITALIC : Typeface.NORMAL);
        Typeface family = Typeface.create(command.fontFamily, legacyStyle);
        if (Build.VERSION.SDK_INT >= 28) {
            return Typeface.create(family, command.fontWeight, command.italic);
        }
        return family;
    }

    private static float textBaseline(DisplayList.Command command, Paint paint) {
        Paint.FontMetrics metrics = paint.getFontMetrics();
        switch (command.baseline) {
            case "top": return command.y - metrics.ascent;
            case "middle": return command.y - (metrics.ascent + metrics.descent) / 2f;
            case "bottom": return command.y - metrics.descent;
            default: return command.y;
        }
    }

    private static int withOpacity(int color, float opacity) {
        int alpha = Math.round((color >>> 24) * opacity);
        return (color & 0x00ffffff) | (alpha << 24);
    }

    private static DisplayList emptyDisplayList() {
        try {
            return DisplayList.parse("[]");
        } catch (JSONException impossible) {
            throw new AssertionError(impossible);
        }
    }

    static Bitmap renderForFixtureTest(DisplayList list, int width, int height) {
        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Paint testPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        drawCommands(canvas, list, testPaint);
        return bitmap;
    }

    /** Renders a bounded Canvas region and returns its sRGB RGBA bytes as base64. */
    public static String readCanvasPixels(String displayListJson, double x, double y,
                                          int width, int height, double canvasWidth,
                                          double canvasHeight) {
        if (displayListJson == null || Double.isNaN(x) || Double.isInfinite(x)
                || Double.isNaN(y) || Double.isInfinite(y)
                || width <= 0 || height <= 0 || width > 4096 || height > 4096
                || (long) width * (long) height > 8192L
                || Double.isNaN(canvasWidth) || Double.isInfinite(canvasWidth)
                || Double.isNaN(canvasHeight) || Double.isInfinite(canvasHeight)
                || canvasWidth < 0 || canvasHeight < 0 || canvasWidth > 16384 || canvasHeight > 16384) {
            throw new IllegalArgumentException("Canvas readback dimensions exceed the Android limit");
        }
        byte[] rgba = new byte[width * height * 4];
        if (x + width <= 0 || y + height <= 0 || x >= canvasWidth || y >= canvasHeight
                || canvasWidth == 0 || canvasHeight == 0) {
            return Base64.encodeToString(rgba, Base64.NO_WRAP);
        }

        DisplayList list = null;
        Bitmap bitmap = null;
        try {
            list = DisplayList.parse(displayListJson);
            bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            canvas.translate((float) -x, (float) -y);
            canvas.clipRect(0, 0, (float) canvasWidth, (float) canvasHeight);
            drawCommands(canvas, list, new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG));
            int[] argb = new int[width * height];
            bitmap.getPixels(argb, 0, width, 0, 0, width, height);
            for (int index = 0, offset = 0; index < argb.length; index++, offset += 4) {
                int pixel = argb[index];
                rgba[offset] = (byte) Color.red(pixel);
                rgba[offset + 1] = (byte) Color.green(pixel);
                rgba[offset + 2] = (byte) Color.blue(pixel);
                rgba[offset + 3] = (byte) Color.alpha(pixel);
            }
            return Base64.encodeToString(rgba, Base64.NO_WRAP);
        } catch (org.json.JSONException error) {
            throw new IllegalArgumentException("Canvas readback received an invalid display list", error);
        } finally {
            if (bitmap != null && !bitmap.isRecycled()) bitmap.recycle();
            if (list != null) list.recycleTransientResources();
        }
    }

    static Bitmap renderPatternTile(DisplayList list, int width, int height) {
        if (width <= 0 || height <= 0 || width > 4096 || height > 4096
                || (long) width * (long) height > 1_250_000L) {
            throw new IllegalArgumentException("Canvas pattern bitmap exceeds the Android limit");
        }
        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        try {
            Canvas tile = new Canvas(bitmap);
            tile.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR);
            drawCommands(tile, list, new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG));
            list.recycleTransientResources();
            return bitmap;
        } catch (RuntimeException | Error failure) {
            if (!bitmap.isRecycled()) bitmap.recycle();
            throw failure;
        }
    }
}
