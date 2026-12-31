package dev.aurora.browser;

import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.graphics.SweepGradient;
import android.graphics.Typeface;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.util.ArrayList;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.nio.charset.StandardCharsets;
import android.os.Build;

/** Immutable, versioned draw commands that a native surface can consume as one frame. */
public final class DisplayList {
    private static final int MAX_JSON_CHARS = 1_048_576;
    private static final int MAX_COMMANDS = 10_000;
    private static final int MAX_NESTED_DEPTH = 12;
    private static final int MAX_SAVE_DEPTH = 128;
    private static final int MAX_LINE_DASH_SEGMENTS = 256;
    private static final long MAX_PATTERN_TILE_PIXELS = 1_250_000L;
    private static final float MAX_COORDINATE = 1_000_000f;
    private static final float MAX_LINE_DASH_OFFSET = MAX_COORDINATE * MAX_LINE_DASH_SEGMENTS;

    public static final class CanvasFilter {
        private static final CanvasFilter NONE = new CanvasFilter(null, 0f);
        public final ColorFilter colorFilter;
        public final float blurRadius;

        private CanvasFilter(ColorFilter colorFilter, float blurRadius) {
            this.colorFilter = colorFilter;
            this.blurRadius = blurRadius;
        }
    }

    public enum Operation { CLEAR, RECT, TEXT, LINE, PATH, SAVE, RESTORE, CLIP, IMAGE, PIXEL_DATA }

    public static final class PathSegment {
        public final String verb;
        public final float x1;
        public final float y1;
        public final float x2;
        public final float y2;
        public final float x3;
        public final float y3;

        private PathSegment(String verb, float x1, float y1, float x2, float y2, float x3, float y3) {
            this.verb = verb;
            this.x1 = x1;
            this.y1 = y1;
            this.x2 = x2;
            this.y2 = y2;
            this.x3 = x3;
            this.y3 = y3;
        }
    }

    public static final class Gradient {
        public final String type;
        public final float[] args;
        public final int[] colors;
        public final float[] positions;
        public final PorterDuff.Mode compositeMode;

        private Gradient(String type, float[] args, int[] colors, float[] positions,
                         PorterDuff.Mode compositeMode) {
            this.type = type;
            this.args = args;
            this.colors = colors;
            this.positions = positions;
            this.compositeMode = compositeMode;
        }

        Shader createShader(float[] cancelCanvasTransform) {
            if (colors.length == 0) return null;
            int[] shaderColors = colors.length == 1 ? new int[]{colors[0], colors[0]} : colors;
            float[] shaderPositions = colors.length == 1 ? new float[]{0f, 1f} : positions;
            Shader shader;
            switch (type) {
                case "none":
                    return null;
                case "linear":
                    shader = new LinearGradient(args[0], args[1], args[2], args[3],
                            shaderColors, shaderPositions, Shader.TileMode.CLAMP);
                    break;
                case "radial": {
                    float innerRadius = Math.max(0f, args[2]);
                    float outerRadius = Math.max(0f, args[5]);
                    if (outerRadius == 0) return null;
                    float[] radialPositions = shaderPositions;
                    if (colors.length > 1 && innerRadius > 0 && outerRadius > innerRadius) {
                        radialPositions = new float[positions.length];
                        float span = outerRadius - innerRadius;
                        for (int index = 0; index < positions.length; index++) {
                            radialPositions[index] = Math.max(0f, Math.min(1f,
                                    (innerRadius + positions[index] * span) / outerRadius));
                        }
                    }
                    shader = new RadialGradient(args[3], args[4], outerRadius,
                            shaderColors, radialPositions, Shader.TileMode.CLAMP);
                    break;
                }
                case "conic": {
                    SweepGradient sweep = new SweepGradient(args[1], args[2],
                            shaderColors, shaderPositions);
                    Matrix matrix = new Matrix();
                    matrix.setRotate((float) Math.toDegrees(args[0]), args[1], args[2]);
                    sweep.setLocalMatrix(matrix);
                    shader = sweep;
                    break;
                }
                default:
                    return null;
            }
            if (cancelCanvasTransform != null && !isIdentity(cancelCanvasTransform)) {
                Matrix canvas = new Matrix();
                canvas.setValues(new float[]{cancelCanvasTransform[0], cancelCanvasTransform[2], cancelCanvasTransform[4],
                        cancelCanvasTransform[1], cancelCanvasTransform[3], cancelCanvasTransform[5], 0f, 0f, 1f});
                Matrix inverse = new Matrix();
                if (canvas.invert(inverse)) {
                    Matrix shaderMatrix = new Matrix();
                    if (!shader.getLocalMatrix(shaderMatrix)) shaderMatrix.reset();
                    Matrix combined = new Matrix();
                    combined.setConcat(inverse, shaderMatrix);
                    shader.setLocalMatrix(combined);
                }
            }
            return shader;
        }

        private static boolean isIdentity(float[] transform) {
            return transform[0] == 1f && transform[1] == 0f && transform[2] == 0f
                    && transform[3] == 1f && transform[4] == 0f && transform[5] == 0f;
        }
    }

    /** CanvasPattern metadata backed by either a decoded Android bitmap or an offscreen Canvas list. */
    public static final class Pattern {
        public final String imageId;
        public final float width;
        public final float height;
        public final String repetition;
        public final float[] transform;
        private final DisplayList sourceCommands;
        private Bitmap renderedSource;

        private Pattern(String imageId, float width, float height, String repetition,
                        float[] transform, DisplayList sourceCommands) {
            this.imageId = imageId;
            this.width = width;
            this.height = height;
            this.repetition = repetition;
            this.transform = transform;
            this.sourceCommands = sourceCommands;
        }

        Shader createShader() {
            Bitmap bitmap = imageId == null ? renderedSource : com.aurora.runtime.NativeQuickJsRuntime.imageBitmap(imageId);
            if (bitmap == null && sourceCommands != null) {
                int bitmapWidth = Math.max(1, (int) Math.ceil(width));
                int bitmapHeight = Math.max(1, (int) Math.ceil(height));
                try {
                    renderedSource = AuroraSurfaceView.renderPatternTile(sourceCommands, bitmapWidth, bitmapHeight);
                    bitmap = renderedSource;
                } catch (RuntimeException ignored) {
                    return null;
                }
            }
            if (bitmap == null || bitmap.isRecycled()) return null;
            Shader.TileMode xMode = repeatsX() ? Shader.TileMode.REPEAT : nonRepeatingTileMode();
            Shader.TileMode yMode = repeatsY() ? Shader.TileMode.REPEAT : nonRepeatingTileMode();
            BitmapShader shader = new BitmapShader(bitmap, xMode, yMode);
            Matrix matrix = new Matrix();
            matrix.setValues(new float[]{transform[0], transform[2], transform[4],
                    transform[1], transform[3], transform[5], 0f, 0f, 1f});
            shader.setLocalMatrix(matrix);
            return shader;
        }

        private boolean repeatsX() { return "repeat".equals(repetition) || "repeat-x".equals(repetition); }
        private boolean repeatsY() { return "repeat".equals(repetition) || "repeat-y".equals(repetition); }
        private static Shader.TileMode nonRepeatingTileMode() {
            return Build.VERSION.SDK_INT >= 31 ? Shader.TileMode.DECAL : Shader.TileMode.CLAMP;
        }

        void recycle() {
            if (renderedSource != null && !renderedSource.isRecycled()) renderedSource.recycle();
            renderedSource = null;
            if (sourceCommands != null) sourceCommands.recycleTransientResources();
        }
    }

    public static final class Command {
        public final Operation operation;
        public final float x;
        public final float y;
        public final float width;
        public final float height;
        public final float x2;
        public final float y2;
        public final float alpha;
        public final int color;
        public final String text;
        public final float fontSize;
        public final String fontFamily;
        public final int fontWeight;
        public final boolean italic;
        public final Paint.Align align;
        public final String baseline;
        public boolean textStroke;
        public float maxTextWidth;
        public final float letterSpacing;
        /** Android Paint horizontal text scale parsed from the Canvas stretch value. */
        public final float fontStretch;
        public final boolean transparentClear;
        public final boolean clearHasBounds;
        public final List<PathSegment> pathSegments;
        public final boolean pathStroke;
        public final Path.FillType pathFillType;
        public final Paint.Cap lineCap;
        public final Paint.Join lineJoin;
        /** Canvas 2D affine transform carried by immediate drawing commands. */
        public float[] transform = new float[]{1f, 0f, 0f, 1f, 0f, 0f};
        public float miterLimit = 10f;
        public final float[] lineDash;
        public final float lineDashOffset;
        public final DisplayList imageCommands;
        public final String imageId;
        public final float sourceX;
        public final float sourceY;
        public final float sourceWidth;
        public final float sourceHeight;
        public final float canvasWidth;
        public final float canvasHeight;
        public final Gradient gradient;
        public final boolean imageSmoothingEnabled;
        public Pattern pattern;
        public CanvasFilter canvasFilter;
        public float shadowBlur;
        public int shadowColor = Color.TRANSPARENT;
        public float shadowOffsetX;
        public float shadowOffsetY;
        public Bitmap pixelDataBitmap;
        public int pixelSourceX;
        public int pixelSourceY;

        private Command(Operation operation, float x, float y, float width, float height,
                        float x2, float y2, float alpha, int color, String text,
                        float fontSize, String fontFamily, int fontWeight,
                        boolean italic, Paint.Align align, String baseline,
                        boolean transparentClear, boolean clearHasBounds) {
            this(operation, x, y, width, height, x2, y2, alpha, color, text,
                    fontSize, fontFamily, fontWeight, italic, align, baseline,
                    transparentClear, clearHasBounds, Collections.emptyList(), false,
                    Path.FillType.WINDING, Paint.Cap.BUTT, Paint.Join.MITER,
                    null, 0, 0, 0, 0, 0, 0, null);
        }

        private Command(Operation operation, float x, float y, float width, float height,
                        float x2, float y2, float alpha, int color, String text,
                        float fontSize, String fontFamily, int fontWeight,
                        boolean italic, Paint.Align align, String baseline,
                        boolean transparentClear, boolean clearHasBounds,
                        List<PathSegment> pathSegments, boolean pathStroke,
                        Path.FillType pathFillType, Paint.Cap lineCap, Paint.Join lineJoin,
                        DisplayList imageCommands, float sourceX, float sourceY,
                        float sourceWidth, float sourceHeight, float canvasWidth, float canvasHeight,
                        Gradient gradient) {
            this(operation, x, y, width, height, x2, y2, alpha, color, text,
                    fontSize, fontFamily, fontWeight, italic, align, baseline,
                    transparentClear, clearHasBounds, pathSegments, pathStroke,
                    pathFillType, lineCap, lineJoin, imageCommands, sourceX, sourceY,
                    sourceWidth, sourceHeight, canvasWidth, canvasHeight, gradient, null,
                    new float[0], 0f);
        }

        private Command(Operation operation, float x, float y, float width, float height,
                        float x2, float y2, float alpha, int color, String text,
                        float fontSize, String fontFamily, int fontWeight,
                        boolean italic, Paint.Align align, String baseline,
                        boolean transparentClear, boolean clearHasBounds,
                        List<PathSegment> pathSegments, boolean pathStroke,
                        Path.FillType pathFillType, Paint.Cap lineCap, Paint.Join lineJoin,
                        DisplayList imageCommands, float sourceX, float sourceY,
                        float sourceWidth, float sourceHeight, float canvasWidth, float canvasHeight,
                        Gradient gradient, String imageId) {
            this(operation, x, y, width, height, x2, y2, alpha, color, text,
                    fontSize, fontFamily, fontWeight, italic, align, baseline,
                    transparentClear, clearHasBounds, pathSegments, pathStroke,
                    pathFillType, lineCap, lineJoin, imageCommands, sourceX, sourceY,
                    sourceWidth, sourceHeight, canvasWidth, canvasHeight, gradient, imageId,
                    new float[0], 0f);
        }

        private Command(Operation operation, float x, float y, float width, float height,
                        float x2, float y2, float alpha, int color, String text,
                        float fontSize, String fontFamily, int fontWeight,
                        boolean italic, Paint.Align align, String baseline,
                        boolean transparentClear, boolean clearHasBounds,
                        List<PathSegment> pathSegments, boolean pathStroke,
                        Path.FillType pathFillType, Paint.Cap lineCap, Paint.Join lineJoin,
                        DisplayList imageCommands, float sourceX, float sourceY,
                        float sourceWidth, float sourceHeight, float canvasWidth, float canvasHeight,
                        Gradient gradient, String imageId, float[] lineDash, float lineDashOffset) {
            this(operation, x, y, width, height, x2, y2, alpha, color, text,
                    fontSize, fontFamily, fontWeight, italic, align, baseline,
                    transparentClear, clearHasBounds, pathSegments, pathStroke,
                    pathFillType, lineCap, lineJoin, imageCommands, sourceX, sourceY,
                    sourceWidth, sourceHeight, canvasWidth, canvasHeight, gradient, imageId,
                    lineDash, lineDashOffset, 0f, 1f);
        }

        private Command(Operation operation, float x, float y, float width, float height,
                        float x2, float y2, float alpha, int color, String text,
                        float fontSize, String fontFamily, int fontWeight,
                        boolean italic, Paint.Align align, String baseline,
                        boolean transparentClear, boolean clearHasBounds,
                        List<PathSegment> pathSegments, boolean pathStroke,
                        Path.FillType pathFillType, Paint.Cap lineCap, Paint.Join lineJoin,
                        DisplayList imageCommands, float sourceX, float sourceY,
                        float sourceWidth, float sourceHeight, float canvasWidth, float canvasHeight,
                        Gradient gradient, String imageId, float[] lineDash, float lineDashOffset,
                        float letterSpacing, float fontStretch) {
            this(operation, x, y, width, height, x2, y2, alpha, color, text,
                    fontSize, fontFamily, fontWeight, italic, align, baseline,
                    transparentClear, clearHasBounds, pathSegments, pathStroke,
                    pathFillType, lineCap, lineJoin, imageCommands, sourceX, sourceY,
                    sourceWidth, sourceHeight, canvasWidth, canvasHeight, gradient, imageId,
                    lineDash, lineDashOffset, letterSpacing, fontStretch, true);
        }

        private Command(Operation operation, float x, float y, float width, float height,
                        float x2, float y2, float alpha, int color, String text,
                        float fontSize, String fontFamily, int fontWeight,
                        boolean italic, Paint.Align align, String baseline,
                        boolean transparentClear, boolean clearHasBounds,
                        List<PathSegment> pathSegments, boolean pathStroke,
                        Path.FillType pathFillType, Paint.Cap lineCap, Paint.Join lineJoin,
                        DisplayList imageCommands, float sourceX, float sourceY,
                        float sourceWidth, float sourceHeight, float canvasWidth, float canvasHeight,
                        Gradient gradient, String imageId, float[] lineDash, float lineDashOffset,
                        float letterSpacing, float fontStretch, boolean imageSmoothingEnabled) {
            this.operation = operation;
            this.x = x;
            this.y = y;
            this.width = width;
            this.height = height;
            this.x2 = x2;
            this.y2 = y2;
            this.alpha = alpha;
            this.color = color;
            this.text = text;
            this.fontSize = fontSize;
            this.fontFamily = fontFamily;
            this.fontWeight = fontWeight;
            this.italic = italic;
            this.align = align;
            this.baseline = baseline;
            this.letterSpacing = letterSpacing;
            this.fontStretch = fontStretch;
            this.transparentClear = transparentClear;
            this.clearHasBounds = clearHasBounds;
            this.pathSegments = Collections.unmodifiableList(new ArrayList<>(pathSegments));
            this.pathStroke = pathStroke;
            this.pathFillType = pathFillType;
            this.lineCap = lineCap;
            this.lineJoin = lineJoin;
            this.lineDash = lineDash.clone();
            this.lineDashOffset = lineDashOffset;
            this.imageCommands = imageCommands;
            this.imageId = imageId;
            this.sourceX = sourceX;
            this.sourceY = sourceY;
            this.sourceWidth = sourceWidth;
            this.sourceHeight = sourceHeight;
            this.canvasWidth = canvasWidth;
            this.canvasHeight = canvasHeight;
            this.gradient = gradient;
            this.imageSmoothingEnabled = imageSmoothingEnabled;
            this.pattern = null;
        }
    }

    private final List<Command> commands;
    public final long frameId;
    public final long layoutNs;
    public final long paintNs;
    public final long encodeNs;
    public volatile long serializedCommandsNs = -1;
    public volatile long sceneListAppendNs = -1;
    public volatile long sceneListAppendCount = -1;
    public final int payloadBytes;
    public volatile long bridgeNs = -1;
    public volatile long parseNs = -1;
    public volatile long drawNs = -1;
    public volatile long quickJsEvaluationNs = -1;
    public volatile long quickJsResidualNs = -1;
    public volatile long nativeResultExtractionNs = -1;
    public volatile long jniAllocationTransferNs = -1;
    public volatile long javaCallStartMonotonicNs = -1;
    public volatile long javaReceiptMonotonicNs = -1;
    public volatile long nativeReturnMonotonicNs = -1;
    public volatile String nativeResultConversionKind = "unavailable";
    public volatile long javaParseStartMonotonicNs = -1;
    public volatile long javaParseEndMonotonicNs = -1;
    public volatile long nativeEvaluationStartMonotonicNs = -1;
    public volatile long nativeEvaluationEndMonotonicNs = -1;
    public volatile long nativeExtractionStartMonotonicNs = -1;
    public volatile long nativeExtractionEndMonotonicNs = -1;
    public volatile long jniTransferStartMonotonicNs = -1;
    public volatile long jniTransferEndMonotonicNs = -1;
    public volatile int portableGuardRejections;
    public volatile long bridgeStartMonotonicNs = -1;
    public volatile long bridgeEndMonotonicNs = -1;
    public volatile long parseStartMonotonicNs = -1;
    public volatile long parseEndMonotonicNs = -1;
    public volatile long drawStartMonotonicNs = -1;
    public volatile long drawEndMonotonicNs = -1;
    public volatile boolean reachedCanvas;

    private DisplayList(List<Command> commands) {
        this(commands, 0, -1, -1, -1, -1);
    }

    private DisplayList(List<Command> commands, long frameId, long layoutNs, long paintNs,
                        long encodeNs, int payloadBytes) {
        this.commands = Collections.unmodifiableList(new ArrayList<>(commands));
        this.frameId = frameId;
        this.layoutNs = layoutNs;
        this.paintNs = paintNs;
        this.encodeNs = encodeNs;
        this.payloadBytes = payloadBytes;
    }

    public List<Command> commands() {
        return commands;
    }

    void recycleTransientResources() {
        for (Command command : commands) {
            if (command.pattern != null) command.pattern.recycle();
            if (command.pixelDataBitmap != null && !command.pixelDataBitmap.isRecycled()) {
                command.pixelDataBitmap.recycle();
                command.pixelDataBitmap = null;
            }
            if (command.imageCommands != null) command.imageCommands.recycleTransientResources();
        }
    }

    /**
     * Experimental test-only AGDL/1 admission. Preflight completes before any native draw
     * command is constructed. The normal frame bridge remains the JSON implementation.
     */
    static DisplayList parsePortableForTest(byte[] bytes, int generation, int width, int height) {
        List<PortableDisplayListFormat.Record> records =
                PortableDisplayListFormat.decode(bytes, generation, width, height);
        return buildPortableList(records, 0, -1, -1, -1, bytes.length);
    }

    /** Query-gated AGBF timing metadata followed by a bounded AGDL/1 or AGDL/2 command frame. */
    static DisplayList parsePortableFrame(byte[] bytes, int expectedWidth, int expectedHeight) {
        if (bytes == null || bytes.length < 64 || bytes.length > 1_048_608) {
            throw new IllegalArgumentException("AGBF: bounded frame size");
        }
        ByteBuffer header = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        if (header.getInt() != 0x46424741 || header.getInt() != 1 || header.getInt() != bytes.length) {
            throw new IllegalArgumentException("AGBF: header/version/length");
        }
        int frameId = header.getInt();
        long layoutNs = Integer.toUnsignedLong(header.getInt());
        long paintNs = Integer.toUnsignedLong(header.getInt());
        long encodeNs = Integer.toUnsignedLong(header.getInt());
        int expectedCommands = header.getInt();
        if (frameId <= 0 || layoutNs <= 0 || paintNs <= 0 || encodeNs <= 0 || expectedCommands < 0) {
            throw new IllegalArgumentException("AGBF: invalid frame metadata");
        }
        List<PortableDisplayListFormat.Record> records = PortableDisplayListFormat.decode(bytes, 32,
                bytes.length - 32, frameId, expectedWidth, expectedHeight);
        DisplayList parsed = buildPortableList(records, frameId, layoutNs, paintNs, encodeNs, bytes.length);
        if (parsed.commands().size() != expectedCommands) {
            parsed.recycleTransientResources();
            throw new IllegalArgumentException("AGBF: command count mismatch");
        }
        return parsed;
    }

    /** Instrumentation-only malformed transport probes against the exact Activity payload. */
    static int verifyPortableFrameRejections(byte[] bytes, int width, int height) {
        if (bytes == null || bytes.length < 64) throw new AssertionError("Missing live AGDL frame for guard probes");
        int rejected = 0;
        byte[] truncated = Arrays.copyOf(bytes, bytes.length - 1);
        if (portableRejects(truncated, width, height)) rejected++; else throw new AssertionError("Truncated AGBF admitted");
        byte[] stale = bytes.clone();
        ByteBuffer.wrap(stale).order(ByteOrder.LITTLE_ENDIAN).putInt(12, 0x7ffffffe);
        if (portableRejects(stale, width, height)) rejected++; else throw new AssertionError("Stale AGBF/AGDL generation admitted");
        byte[] duplicateResource = bytes.clone();
        ByteBuffer duplicateView = ByteBuffer.wrap(duplicateResource).order(ByteOrder.LITTLE_ENDIAN);
        int recordCount = duplicateView.getInt(44);
        int cursor = 64;
        int firstResourceId = -1;
        boolean changed = false;
        for (int index = 0; index < recordCount; index++) {
            int operation = duplicateView.getInt(cursor);
            int payloadWords = duplicateView.getInt(cursor + 4);
            if ((operation == PortableDisplayListFormat.DEFINE && payloadWords == 3)
                    || (operation == PortableDisplayListFormat.SURFACE && payloadWords >= 12)) {
                if (firstResourceId < 0) firstResourceId = duplicateView.getInt(cursor + 8);
                else {
                    duplicateView.putInt(cursor + 8, firstResourceId);
                    changed = true;
                    break;
                }
            }
            cursor += 8 + payloadWords * 4;
        }
        if (changed && portableRejects(duplicateResource, width, height)) rejected++;
        else throw new AssertionError("Duplicate AGDL resource ID admitted");
        return rejected;
    }

    private static boolean portableRejects(byte[] bytes, int width, int height) {
        try {
            DisplayList parsed = parsePortableFrame(bytes, width, height);
            parsed.recycleTransientResources();
            return false;
        } catch (IllegalArgumentException expected) {
            return true;
        }
    }

    private static DisplayList buildPortableList(List<PortableDisplayListFormat.Record> records, int frameId,
                                                  long layoutNs, long paintNs, long encodeNs, int payloadBytes) {
        List<Command> output = new ArrayList<>();
        Map<Integer, Integer> colors = new HashMap<>();
        Map<Integer, DisplayList> surfaces = new HashMap<>();
        Map<Integer, int[]> surfaceDimensions = new HashMap<>();
        String[] verbs = {"M", "L", "Q", "C", "Z"};
        for (PortableDisplayListFormat.Record r : records) {
            Command command;
            switch (r.op) {
                case PortableDisplayListFormat.DEFINE:
                    colors.put(r.u(0), r.u(2)); continue;
                case PortableDisplayListFormat.RELEASE:
                    colors.remove(r.u(0)); surfaces.remove(r.u(0)); surfaceDimensions.remove(r.u(0)); continue;
                case PortableDisplayListFormat.SAVE:
                case PortableDisplayListFormat.RESTORE:
                    command = command(r.op == PortableDisplayListFormat.SAVE ? Operation.SAVE : Operation.RESTORE,
                            0, 0, 0, 0, 0, 0, 1, Color.BLACK, null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic");
                    break;
                case PortableDisplayListFormat.CLEAR:
                case PortableDisplayListFormat.RECT:
                    boolean clear = r.op == PortableDisplayListFormat.CLEAR;
                    int at = clear ? 0 : 2;
                    command = new Command(clear ? Operation.CLEAR : Operation.RECT,
                            r.f(at), r.f(at+1), r.f(at+2), r.f(at+3), 0, 0, 1,
                            clear ? Color.TRANSPARENT : colors.get(r.u(0)), null, 0, null, 400, false,
                            Paint.Align.LEFT, "alphabetic", clear, clear);
                    command.transform = new float[] {r.f(at+4), r.f(at+5), r.f(at+6), r.f(at+7), r.f(at+8), r.f(at+9)};
                    break;
                case PortableDisplayListFormat.FILL:
                case PortableDisplayListFormat.CLIP:
                    boolean clip = r.op == PortableDisplayListFormat.CLIP;
                    int start = clip ? 0 : 2;
                    List<PathSegment> path = new ArrayList<>();
                    for (int i = 0; i < r.u(start + 1); i++) {
                        int p = start + 2 + i * 7;
                        path.add(new PathSegment(verbs[r.u(p)], r.f(p+1), r.f(p+2), r.f(p+3), r.f(p+4), r.f(p+5), r.f(p+6)));
                    }
                    command = new Command(clip ? Operation.CLIP : Operation.PATH, 0, 0, 0, 0, 0, 0, 1,
                            clip ? Color.BLACK : colors.get(r.u(0)), null, 0, null, 400, false, Paint.Align.LEFT,
                            "alphabetic", false, false, path, false,
                            r.u(start) == 1 ? Path.FillType.EVEN_ODD : Path.FillType.WINDING,
                            Paint.Cap.BUTT, Paint.Join.MITER, null, 0, 0, 0, 0, 0, 0, null);
                    break;
                case PortableDisplayListFormat.STROKE: {
                    int dashCount = r.u(7), pathAt = 8 + dashCount;
                    List<PathSegment> strokePath = new ArrayList<>();
                    for (int i = 0; i < r.u(pathAt); i++) {
                        int p = pathAt + 1 + i * 7;
                        strokePath.add(new PathSegment(verbs[r.u(p)], r.f(p+1), r.f(p+2), r.f(p+3),
                                r.f(p+4), r.f(p+5), r.f(p+6)));
                    }
                    float[] dash = new float[dashCount];
                    for (int i = 0; i < dashCount; i++) dash[i] = r.f(8 + i);
                    Paint.Cap cap = r.u(3) == 1 ? Paint.Cap.ROUND : r.u(3) == 2 ? Paint.Cap.SQUARE : Paint.Cap.BUTT;
                    Paint.Join join = r.u(4) == 1 ? Paint.Join.ROUND : r.u(4) == 2 ? Paint.Join.BEVEL : Paint.Join.MITER;
                    command = new Command(Operation.PATH, 0, 0, r.f(2), 0, 0, 0, 1, colors.get(r.u(0)),
                            null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic", false, false, strokePath, true,
                            Path.FillType.WINDING, cap, join, null, 0, 0, 0, 0, 0, 0, null, null,
                            dash, r.f(6));
                    command.miterLimit = r.f(5);
                    break;
                }
                case 9: {
                    DisplayList nested = buildPortableList(r.nested, 0, -1, -1, -1, 0);
                    surfaces.put(r.u(0), nested);
                    surfaceDimensions.put(r.u(0), new int[] {r.u(2), r.u(3)});
                    continue;
                }
                case 10: {
                    DisplayList nested = surfaces.get(r.u(0));
                    int[] dimensions = surfaceDimensions.get(r.u(0));
                    if (nested == null || dimensions == null) throw new IllegalArgumentException("AGDL/2 image references a missing surface");
                    float sourceX = r.f(2), sourceY = r.f(3), sourceWidth = r.f(4), sourceHeight = r.f(5);
                    float destX = r.f(6), destY = r.f(7), destWidth = r.f(8), destHeight = r.f(9);
                    float[] transform = new float[] {r.f(10), r.f(11), r.f(12), r.f(13), r.f(14), r.f(15)};
                    float alpha = r.f(16);
                    command = new Command(Operation.IMAGE, destX, destY, destWidth, destHeight, 0, 0, alpha,
                            Color.WHITE, null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic", false, false,
                            Collections.emptyList(), false, Path.FillType.WINDING, Paint.Cap.BUTT, Paint.Join.MITER,
                            nested, sourceX, sourceY, sourceWidth, sourceHeight, dimensions[0], dimensions[1],
                            new Gradient("none", new float[0], new int[0], new float[0], PorterDuff.Mode.SRC_OVER),
                            null, new float[0], 0f, 0f, 1f, r.u(17) != 0);
                    command.transform = transform;
                    break;
                }
                default: throw new AssertionError("validated AGDL opcode");
            }
            output.add(command);
        }
        return new DisplayList(output, frameId, layoutNs, paintNs, encodeNs, payloadBytes);
    }

    /** Parse one JSON array. The bridge should call this once per frame, not per command. */
    public static DisplayList parse(String json) throws JSONException {
        if (json == null || json.length() > MAX_JSON_CHARS) {
            throw new JSONException("Display list is missing or exceeds the size limit");
        }

        JSONTokener tokener = new JSONTokener(json);
        Object value = tokener.nextValue();
        if (value instanceof JSONObject) {
            JSONObject envelope = (JSONObject) value;
            JSONObject timing = envelope.optJSONObject("__auroraGraphicsFrame");
            JSONArray commands = envelope.optJSONArray("commands");
            if (timing == null || commands == null || tokener.nextClean() != 0) {
                throw new JSONException("Measured frame envelope is invalid");
            }
            DisplayList parsed = parseArray(commands, 0, new ParseBudget());
            DisplayList measured = new DisplayList(parsed.commands, timing.optLong("id", 0),
                    timing.optLong("layoutNs", -1), timing.optLong("paintNs", -1),
                    timing.optLong("encodeNs", -1), json.getBytes(StandardCharsets.UTF_8).length);
            measured.serializedCommandsNs = timing.optLong("serializedCommandsNs", -1);
            measured.sceneListAppendNs = timing.optLong("sceneListAppendNs", -1);
            measured.sceneListAppendCount = timing.optLong("sceneListAppendCount", -1);
            return measured;
        }
        if (!(value instanceof JSONArray) || tokener.nextClean() != 0) {
            throw new JSONException("Display list must be a single JSON array");
        }

        JSONArray source = (JSONArray) value;
        return parseArray(source, 0, new ParseBudget());
    }

    private static final class ParseBudget {
        int commands;
        long patternTilePixels;
        long pixelDataBytes;
        final Map<String, Pattern> patterns = new HashMap<>();
        final Map<String, CanvasFilter> canvasFilters = new HashMap<>();
    }

    private static final class DashPattern {
        final float[] intervals;
        final float offset;

        DashPattern(float[] intervals, float offset) {
            this.intervals = intervals;
            this.offset = offset;
        }
    }

    private static DisplayList parseArray(JSONArray source, int depth, ParseBudget budget) throws JSONException {
        if (depth > MAX_NESTED_DEPTH) throw new JSONException("Display list nesting exceeds the depth limit");
        if (source.length() > MAX_COMMANDS) {
            throw new JSONException("Display list contains too many commands");
        }
        budget.commands += source.length();
        if (budget.commands > MAX_COMMANDS) throw new JSONException("Display list contains too many commands across layers");

        List<Command> commands = new ArrayList<>(source.length());
        int saveDepth = 0;
        for (int i = 0; i < source.length(); i++) {
            JSONObject sourceCommand = source.getJSONObject(i);
            Command command = parseCommand(sourceCommand, depth, budget);
            command.transform = parseCanvasTransform(sourceCommand);
            JSONObject patternSource = sourceCommand.optJSONObject("pattern");
            if (patternSource != null) {
                String patternKey = patternSource.toString();
                command.pattern = budget.patterns.get(patternKey);
                if (command.pattern == null) {
                    command.pattern = parsePattern(patternSource, depth, budget);
                    budget.patterns.put(patternKey, command.pattern);
                }
            }
            if (command.operation == Operation.SAVE && ++saveDepth > MAX_SAVE_DEPTH) {
                throw new JSONException("Display list save stack exceeds the depth limit");
            }
            if (command.operation == Operation.RESTORE) {
                if (saveDepth == 0) throw new JSONException("Display list restore has no matching save");
                saveDepth--;
            }
            commands.add(command);
        }
        return new DisplayList(commands);
    }

    private static float[] parseCanvasTransform(JSONObject source) throws JSONException {
        if (!source.has("transform")) return new float[]{1f, 0f, 0f, 1f, 0f, 0f};
        JSONArray values = source.optJSONArray("transform");
        if (values == null || values.length() != 6) {
            throw new JSONException("Canvas command transform must contain six numbers");
        }
        float[] transform = new float[6];
        for (int index = 0; index < transform.length; index++) {
            double value = values.optDouble(index, Double.NaN);
            if (Double.isNaN(value) || Double.isInfinite(value) || Math.abs(value) > MAX_COORDINATE) {
                throw new JSONException("Canvas command transform is out of range");
            }
            transform[index] = (float) value;
        }
        return transform;
    }

    private static Pattern parsePattern(JSONObject source, int depth, ParseBudget budget) throws JSONException {
        if (source == null) return null;
        JSONArray nested = source.optJSONArray("commands");
        String imageId = source.optString("imageId", null);
        if ((nested == null) == (imageId == null)) {
            throw new JSONException("Canvas pattern must contain either native image data or offscreen commands");
        }
        if (imageId != null && !imageId.matches("[0-9a-f]{64}")) {
            throw new JSONException("Canvas pattern image ID is invalid");
        }
        float width = dimension(source, "width");
        float height = dimension(source, "height");
        long tilePixels = (long) Math.ceil(width) * (long) Math.ceil(height);
        if (width <= 0 || height <= 0 || width > 4096 || height > 4096 || tilePixels > MAX_PATTERN_TILE_PIXELS) {
            throw new JSONException("Canvas pattern dimensions exceed the Android bitmap limit");
        }
        String repetition = source.optString("repetition", "repeat");
        if (!("repeat".equals(repetition) || "repeat-x".equals(repetition)
                || "repeat-y".equals(repetition) || "no-repeat".equals(repetition))) {
            throw new JSONException("Canvas pattern repetition is invalid");
        }
        JSONArray sourceTransform = source.optJSONArray("transform");
        if (sourceTransform == null || sourceTransform.length() != 6) {
            throw new JSONException("Canvas pattern transform must contain six numbers");
        }
        float[] transform = new float[6];
        for (int index = 0; index < transform.length; index++) {
            double value = sourceTransform.optDouble(index, Double.NaN);
            if (Double.isNaN(value) || Double.isInfinite(value) || Math.abs(value) > MAX_COORDINATE) {
                throw new JSONException("Canvas pattern transform is out of range");
            }
            transform[index] = (float) value;
        }
        if (nested != null && (budget.patternTilePixels += tilePixels) > MAX_PATTERN_TILE_PIXELS) {
            throw new JSONException("Canvas offscreen pattern tiles exceed the aggregate Android bitmap limit");
        }
        DisplayList commands = nested == null ? null : parseArray(nested, depth + 1, budget);
        return new Pattern(imageId, width, height, repetition, transform, commands);
    }

    private static Command parseCommand(JSONObject source, int depth, ParseBudget budget) throws JSONException {
        String op = source.getString("op").toLowerCase(Locale.ROOT);
        if ("save".equals(op)) return command(Operation.SAVE, 0, 0, 0, 0, 0, 0, 1,
                Color.BLACK, null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic");
        if ("restore".equals(op)) return command(Operation.RESTORE, 0, 0, 0, 0, 0, 0, 1,
                Color.BLACK, null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic");
        if ("clip".equals(op)) return parseClip(source);
        if ("image".equals(op)) return withCanvasEffects(source, parseImage(source, depth, budget), budget);
        if ("pixeldata".equals(op)) return parsePixelData(source, budget);
        int color = parseColor(source.getString("color"));
        float alpha = optionalAlpha(source);
        Gradient gradient = parseGradient(source.optJSONObject("gradient"),
                source.optString("compositeOperation", "source-over"));

        switch (op) {
            case "clear":
                return parseClear(source, color, alpha);
            case "rect": {
                float x = coordinate(source, "x");
                float y = coordinate(source, "y");
                float width = dimension(source, "width");
                float height = dimension(source, "height");
                return withCanvasEffects(source, command(Operation.RECT, x, y, width, height, 0, 0, alpha,
                        color, null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic", gradient), budget);
            }
            case "text": {
                float x = coordinate(source, "x");
                float y = coordinate(source, "y");
                String text = source.getString("text");
                if (text.length() > 16_384) throw new JSONException("Text command is too long");
                float fontSize = dimension(source, "fontSize");
                String family = source.optString("fontFamily", "sans-serif");
                if (family.length() > 128) throw new JSONException("Font family is too long");
                int weight = source.optInt("fontWeight", 400);
                if (weight < 100 || weight > 900 || weight % 100 != 0) {
                    throw new JSONException("fontWeight must be a multiple of 100 from 100 to 900");
                }
                String style = source.optString("fontStyle", "normal");
                if (!"normal".equals(style) && !"italic".equals(style)) {
                    throw new JSONException("fontStyle must be normal or italic");
                }
                Paint.Align align = parseAlign(source.optString("align", "left"));
                String baseline = source.optString("baseline", "alphabetic");
                if (!"alphabetic".equals(baseline) && !"top".equals(baseline)
                        && !"middle".equals(baseline) && !"bottom".equals(baseline)) {
                    throw new JSONException("Unsupported text baseline");
                }
                Object rawTextStroke = source.opt("textStroke");
                if (rawTextStroke != null && !(rawTextStroke instanceof Boolean)) {
                    throw new JSONException("textStroke must be a boolean");
                }
                boolean textStroke = source.optBoolean("textStroke", false);
                float strokeWidth = textStroke ? dimension(source, "strokeWidth") : 0f;
                float maxTextWidth = source.has("maxWidth") ? dimension(source, "maxWidth") : 0f;
                float letterSpacing = source.has("letterSpacing") ? finiteFloat(source, "letterSpacing") : 0f;
                if (Math.abs(letterSpacing) > MAX_COORDINATE) {
                    throw new JSONException("letterSpacing is out of range");
                }
                float letterSpacingEm = fontSize > 0f ? letterSpacing / fontSize : 0f;
                if (Float.isNaN(letterSpacingEm) || Float.isInfinite(letterSpacingEm)
                        || Math.abs(letterSpacingEm) > MAX_COORDINATE) {
                    throw new JSONException("letterSpacing is out of range for the text size");
                }
                float fontStretch = parseFontStretch(source.optString("fontStretch", "normal"));
                Command textCommand = withCanvasEffects(source, command(Operation.TEXT, x, y, strokeWidth, 0, 0, 0, alpha, color,
                        text, fontSize, family, weight, "italic".equals(style), align, baseline,
                        gradient, new float[0], 0f, letterSpacing, fontStretch), budget);
                textCommand.textStroke = textStroke;
                textCommand.maxTextWidth = maxTextWidth;
                return textCommand;
            }
            case "line": {
                float x1 = coordinate(source, "x1");
                float y1 = coordinate(source, "y1");
                float x2 = coordinate(source, "x2");
                float y2 = coordinate(source, "y2");
                float width = dimension(source, "width");
                if (width == 0) throw new JSONException("Line width must be positive");
                DashPattern dash = parseLineDash(source);
                return withCanvasEffects(source, command(Operation.LINE, x1, y1, width, 0, x2, y2, alpha,
                        color, null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic",
                        gradient, dash.intervals, dash.offset), budget);
            }
            case "path":
                return withCanvasEffects(source, parsePath(source, color, alpha, gradient), budget);
            default:
                throw new JSONException("Unsupported display operation: " + op);
        }
    }

    private static Command withCanvasEffects(JSONObject source, Command command, ParseBudget budget) throws JSONException {
        Object rawFilter = source.opt("canvasFilter");
        if (rawFilter != null && !(rawFilter instanceof String)) {
            throw new JSONException("canvasFilter must be a string");
        }
        String filterText = rawFilter == null ? "none" : (String) rawFilter;
        CanvasFilter filter = budget.canvasFilters.get(filterText);
        if (filter == null) {
            filter = parseCanvasFilter(filterText);
            if (budget.canvasFilters.size() < 128) budget.canvasFilters.put(filterText, filter);
        }
        command.canvasFilter = filter;
        if (source.has("miterLimit")) {
            command.miterLimit = finiteFloat(source, "miterLimit");
            if (command.miterLimit <= 0f || command.miterLimit > 1_000_000f) {
                throw new JSONException("miterLimit must be positive and within the Android rendering limit");
            }
        }
        command.shadowBlur = source.has("shadowBlur") ? finiteFloat(source, "shadowBlur") : 0f;
        command.shadowOffsetX = source.has("shadowOffsetX") ? finiteFloat(source, "shadowOffsetX") : 0f;
        command.shadowOffsetY = source.has("shadowOffsetY") ? finiteFloat(source, "shadowOffsetY") : 0f;
        if (command.shadowBlur < 0 || command.shadowBlur > 128
                || Math.abs(command.shadowOffsetX) > 16_384
                || Math.abs(command.shadowOffsetY) > 16_384) {
            throw new JSONException("Canvas shadow exceeds the Android rendering limit");
        }
        String shadowColor = source.optString("shadowColor", "rgba(0,0,0,0)");
        if (shadowColor.length() > 128) throw new JSONException("Canvas shadow color is too long");
        command.shadowColor = parseColor(shadowColor);
        return command;
    }

    private static Command parsePixelData(JSONObject source, ParseBudget budget) throws JSONException {
        float rawWidth = dimension(source, "dataWidth");
        float rawHeight = dimension(source, "dataHeight");
        if (rawWidth <= 0 || rawHeight <= 0 || rawWidth > 4096 || rawHeight > 4096
                || rawWidth != Math.floor(rawWidth) || rawHeight != Math.floor(rawHeight)) {
            throw new JSONException("Canvas ImageData dimensions must be positive integers up to 4096");
        }
        int dataWidth = (int) rawWidth;
        int dataHeight = (int) rawHeight;
        long byteCount = (long) dataWidth * dataHeight * 4L;
        if (byteCount > 512L * 1024L || (budget.pixelDataBytes += byteCount) > 512L * 1024L) {
            throw new JSONException("Canvas ImageData exceeds the aggregate Android pixel buffer limit");
        }
        String encoded = source.getString("pixels");
        int expectedLength = (int) (((byteCount + 2L) / 3L) * 4L);
        if (encoded.length() != expectedLength || !encoded.matches("[A-Za-z0-9+/]*={0,2}")) {
            throw new JSONException("Canvas ImageData base64 payload is invalid");
        }
        byte[] rgba;
        try {
            rgba = Base64.decode(encoded, Base64.NO_WRAP);
        } catch (IllegalArgumentException error) {
            throw new JSONException("Canvas ImageData base64 payload is invalid");
        }
        if (rgba.length != byteCount) throw new JSONException("Canvas ImageData byte length does not match its dimensions");
        float rawSourceX = dimension(source, "sourceX");
        float rawSourceY = dimension(source, "sourceY");
        float sourceWidth = dimension(source, "sourceWidth");
        float sourceHeight = dimension(source, "sourceHeight");
        if (rawSourceX != Math.floor(rawSourceX) || rawSourceY != Math.floor(rawSourceY)
                || sourceWidth <= 0 || sourceHeight <= 0
                || sourceWidth != Math.floor(sourceWidth) || sourceHeight != Math.floor(sourceHeight)
                || rawSourceX + sourceWidth > dataWidth || rawSourceY + sourceHeight > dataHeight) {
            throw new JSONException("Canvas ImageData source rectangle is out of range");
        }
        float x = coordinate(source, "x");
        float y = coordinate(source, "y");
        int[] argb = new int[dataWidth * dataHeight];
        for (int pixel = 0, offset = 0; pixel < argb.length; pixel++, offset += 4) {
            int red = rgba[offset] & 255;
            int green = rgba[offset + 1] & 255;
            int blue = rgba[offset + 2] & 255;
            int alpha = rgba[offset + 3] & 255;
            argb[pixel] = Color.argb(alpha, red, green, blue);
        }
        Bitmap bitmap = Bitmap.createBitmap(dataWidth, dataHeight, Bitmap.Config.ARGB_8888);
        bitmap.setPixels(argb, 0, dataWidth, 0, 0, dataWidth, dataHeight);
        Command command = command(Operation.PIXEL_DATA, x, y, sourceWidth, sourceHeight, 0, 0, 1f,
                Color.WHITE, null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic");
        command.pixelDataBitmap = bitmap;
        command.pixelSourceX = (int) rawSourceX;
        command.pixelSourceY = (int) rawSourceY;
        return command;
    }

    private static CanvasFilter parseCanvasFilter(String raw) throws JSONException {
        if (raw.length() > 512) throw new JSONException("Canvas filter is too long");
        if ("none".equalsIgnoreCase(raw.trim())) return CanvasFilter.NONE;
        java.util.regex.Matcher matcher = java.util.regex.Pattern.compile("([a-z-]+)\\(([^()]*)\\)",
                java.util.regex.Pattern.CASE_INSENSITIVE).matcher(raw);
        float[] matrix = identityColorMatrix();
        float blurSquared = 0f;
        int count = 0;
        int cursor = 0;
        while (matcher.find()) {
            if (!raw.substring(cursor, matcher.start()).trim().isEmpty()) {
                throw new JSONException("Invalid Canvas filter syntax");
            }
            if (++count > 16) throw new JSONException("Canvas filter has too many operations");
            String name = matcher.group(1).toLowerCase(Locale.ROOT);
            String argument = matcher.group(2).trim().toLowerCase(Locale.ROOT);
            if ("blur".equals(name)) {
                float blur;
                try {
                    String number = argument.endsWith("px")
                            ? argument.substring(0, argument.length() - 2).trim() : argument;
                    blur = Float.parseFloat(number);
                    if (!argument.endsWith("px") && blur != 0f) throw new NumberFormatException();
                } catch (NumberFormatException error) {
                    throw new JSONException("Canvas blur filter requires a bounded pixel radius");
                }
                if (Float.isNaN(blur) || Float.isInfinite(blur) || blur < 0 || blur > 128) {
                    throw new JSONException("Canvas blur filter exceeds the Android rendering limit");
                }
                blurSquared += blur * blur;
                cursor = matcher.end();
                continue;
            }
            float amount;
            switch (name) {
                case "grayscale": case "sepia": case "invert": case "opacity":
                    amount = parseFilterAmount(argument, 1f, true);
                    break;
                case "brightness": case "contrast": case "saturate":
                    amount = parseFilterAmount(argument, 80f, true);
                    break;
                case "hue-rotate":
                    amount = parseFilterAngle(argument);
                    break;
                default:
                    throw new JSONException("Unsupported Android Canvas filter: " + name);
            }
            matrix = multiplyColorMatrices(filterMatrix(name, amount), matrix);
            cursor = matcher.end();
        }
        if (count == 0 || !raw.substring(cursor).trim().isEmpty()) {
            throw new JSONException("Invalid Canvas filter syntax");
        }
        ColorFilter colorFilter = isIdentityColorMatrix(matrix) ? null
                : new ColorMatrixColorFilter(new ColorMatrix(matrix));
        return new CanvasFilter(colorFilter, (float) Math.min(128, Math.sqrt(blurSquared)));
    }

    private static float parseFilterAmount(String raw, float maximum, boolean allowPercent) throws JSONException {
        boolean percent = raw.endsWith("%");
        String number = percent ? raw.substring(0, raw.length() - 1).trim() : raw;
        if (percent && !allowPercent) throw new JSONException("Canvas filter percentage is unsupported");
        try {
            float value = Float.parseFloat(number);
            if (percent) value /= 100f;
            if (Float.isNaN(value) || Float.isInfinite(value) || value < 0 || value > maximum) {
                throw new NumberFormatException();
            }
            return value;
        } catch (NumberFormatException error) {
            throw new JSONException("Canvas filter amount is out of range");
        }
    }

    private static float parseFilterAngle(String raw) throws JSONException {
        try {
            String value = raw.trim();
            float amount;
            if (value.endsWith("deg")) amount = Float.parseFloat(value.substring(0, value.length() - 3));
            else if (value.endsWith("rad")) amount = (float) Math.toDegrees(Float.parseFloat(value.substring(0, value.length() - 3)));
            else if (value.endsWith("turn")) amount = Float.parseFloat(value.substring(0, value.length() - 4)) * 360f;
            else if (value.endsWith("grad")) amount = Float.parseFloat(value.substring(0, value.length() - 4)) * 0.9f;
            else throw new NumberFormatException();
            if (Float.isNaN(amount) || Float.isInfinite(amount)) throw new NumberFormatException();
            return amount;
        } catch (NumberFormatException error) {
            throw new JSONException("Canvas hue-rotate requires a valid CSS angle");
        }
    }

    private static float[] filterMatrix(String name, float amount) {
        float[] result = identityColorMatrix();
        if ("brightness".equals(name)) {
            result[0] = result[6] = result[12] = amount;
        } else if ("contrast".equals(name)) {
            float offset = 128f * (1f - amount);
            result[0] = result[6] = result[12] = amount;
            result[4] = result[9] = result[14] = offset;
        } else if ("opacity".equals(name)) {
            result[18] = amount;
        } else if ("invert".equals(name)) {
            float scale = 1f - 2f * amount;
            result[0] = result[6] = result[12] = scale;
            result[4] = result[9] = result[14] = amount * 255f;
        } else if ("grayscale".equals(name)) {
            result[0] = 1f - amount * 0.787f; result[1] = amount * 0.715f; result[2] = amount * 0.072f;
            result[5] = amount * 0.213f; result[6] = 1f - amount * 0.285f; result[7] = amount * 0.072f;
            result[10] = amount * 0.213f; result[11] = amount * 0.715f; result[12] = 1f - amount * 0.928f;
        } else if ("sepia".equals(name)) {
            float[] target = {0.393f,0.769f,0.189f,0,0, 0.349f,0.686f,0.168f,0,0,
                    0.272f,0.534f,0.131f,0,0, 0,0,0,1,0};
            result = blendColorMatrices(identityColorMatrix(), target, amount);
        } else if ("saturate".equals(name)) {
            float[] target = {0.213f + 0.787f*amount,0.715f - 0.715f*amount,0.072f - 0.072f*amount,0,0,
                    0.213f - 0.213f*amount,0.715f + 0.285f*amount,0.072f - 0.072f*amount,0,0,
                    0.213f - 0.213f*amount,0.715f - 0.715f*amount,0.072f + 0.928f*amount,0,0,
                    0,0,0,1,0};
            result = target;
        } else if ("hue-rotate".equals(name)) {
            double radians = Math.toRadians(amount);
            float cos = (float) Math.cos(radians), sin = (float) Math.sin(radians);
            result = new float[]{0.213f+cos*0.787f-sin*0.213f,0.715f-cos*0.715f-sin*0.715f,0.072f-cos*0.072f+sin*0.928f,0,0,
                    0.213f-cos*0.213f+sin*0.143f,0.715f+cos*0.285f+sin*0.140f,0.072f-cos*0.072f-sin*0.283f,0,0,
                    0.213f-cos*0.213f-sin*0.787f,0.715f-cos*0.715f+sin*0.715f,0.072f+cos*0.928f+sin*0.072f,0,0,
                    0,0,0,1,0};
        }
        return result;
    }

    private static float[] identityColorMatrix() {
        return new float[]{1,0,0,0,0, 0,1,0,0,0, 0,0,1,0,0, 0,0,0,1,0};
    }

    private static float[] multiplyColorMatrices(float[] after, float[] before) {
        float[] result = new float[20];
        for (int row = 0; row < 4; row++) {
            for (int column = 0; column < 4; column++) {
                for (int index = 0; index < 4; index++) result[row * 5 + column] += after[row * 5 + index] * before[index * 5 + column];
            }
            result[row * 5 + 4] = after[row * 5 + 4];
            for (int index = 0; index < 4; index++) result[row * 5 + 4] += after[row * 5 + index] * before[index * 5 + 4];
        }
        return result;
    }

    private static float[] blendColorMatrices(float[] from, float[] to, float amount) {
        float[] result = new float[20];
        for (int index = 0; index < result.length; index++) result[index] = from[index] + (to[index] - from[index]) * amount;
        return result;
    }

    private static boolean isIdentityColorMatrix(float[] matrix) {
        float[] identity = identityColorMatrix();
        for (int index = 0; index < matrix.length; index++) if (Math.abs(matrix[index] - identity[index]) > 0.00001f) return false;
        return true;
    }

    private static Command parseClip(JSONObject source) throws JSONException {
        Command pathCommand = parsePathLike(source, false, Color.BLACK, 1f);
        return new Command(Operation.CLIP, 0, 0, 0, 0, 0, 0, 1f, Color.BLACK,
                null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic", false, false,
                pathCommand.pathSegments, false, pathCommand.pathFillType, Paint.Cap.BUTT, Paint.Join.MITER,
                null, 0, 0, 0, 0, 0, 0, null);
    }

    private static Command parseImage(JSONObject source, int depth, ParseBudget budget) throws JSONException {
        JSONArray nested = source.optJSONArray("commands");
        String imageId = source.optString("imageId", null);
        if ((nested == null) == (imageId == null)) {
            throw new JSONException("Image command must contain either offscreen commands or a native image ID");
        }
        if (imageId != null && !imageId.matches("[0-9a-f]{64}")) {
            throw new JSONException("Native image ID is invalid");
        }
        DisplayList image = nested == null ? null : parseArray(nested, depth + 1, budget);
        float sourceX = coordinate(source, "sourceX");
        float sourceY = coordinate(source, "sourceY");
        float sourceWidth = dimension(source, "sourceWidth");
        float sourceHeight = dimension(source, "sourceHeight");
        float canvasWidth = dimension(source, "canvasWidth");
        float canvasHeight = dimension(source, "canvasHeight");
        if (sourceWidth == 0 || sourceHeight == 0 || canvasWidth == 0 || canvasHeight == 0) {
            throw new JSONException("Offscreen image dimensions must be positive");
        }
        float x = coordinate(source, "x");
        float y = coordinate(source, "y");
        float width = dimension(source, "width");
        float height = dimension(source, "height");
        if (width == 0 || height == 0) throw new JSONException("Offscreen image destination must be positive");
        float alpha = optionalAlpha(source);
        Gradient compositeStyle = parseGradient(null,
                source.optString("compositeOperation", "source-over"));
        return new Command(Operation.IMAGE, x, y, width, height, 0, 0, alpha, Color.WHITE,
                null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic", false, false,
                Collections.emptyList(), false, Path.FillType.WINDING, Paint.Cap.BUTT, Paint.Join.MITER,
                image, sourceX, sourceY, sourceWidth, sourceHeight, canvasWidth, canvasHeight, compositeStyle, imageId,
                new float[0], 0f, 0f, 1f, source.optBoolean("imageSmoothingEnabled", true));
    }

    private static Command parsePathLike(JSONObject source, boolean stroke, int color, float alpha) throws JSONException {
        JSONArray sourceSegments = source.optJSONArray("segments");
        if (sourceSegments == null || sourceSegments.length() > 4096) {
            throw new JSONException("clip path cannot exceed 4096 segments");
        }
        List<PathSegment> segments = new ArrayList<>(sourceSegments.length());
        for (int index = 0; index < sourceSegments.length(); index++) {
            JSONArray raw = sourceSegments.optJSONArray(index);
            if (raw == null || raw.length() == 0) throw new JSONException("Invalid path segment at index " + index);
            String verb = raw.optString(0, "").toUpperCase(Locale.ROOT);
            int count;
            switch (verb) {
                case "M": case "L": count = 2; break;
                case "Q": count = 4; break;
                case "C": count = 6; break;
                case "Z": count = 0; break;
                default: throw new JSONException("Unsupported path segment: " + verb);
            }
            if (raw.length() != count + 1 || (index == 0 && !"M".equals(verb))) {
                throw new JSONException("Invalid path segment: " + verb);
            }
            float[] values = new float[count];
            for (int coordinate = 0; coordinate < count; coordinate++) values[coordinate] = finiteCoordinate(raw, coordinate + 1);
            segments.add(new PathSegment(verb, values.length > 0 ? values[0] : 0,
                    values.length > 1 ? values[1] : 0, values.length > 2 ? values[2] : 0,
                    values.length > 3 ? values[3] : 0, values.length > 4 ? values[4] : 0,
                    values.length > 5 ? values[5] : 0));
        }
        String rule = source.optString("fillRule", "nonzero");
        if (!"nonzero".equals(rule) && !"evenodd".equals(rule)) throw new JSONException("Invalid clip fill rule");
        return new Command(Operation.PATH, 0, 0, 0, 0, 0, 0, alpha, color, null, 0, null,
                400, false, Paint.Align.LEFT, "alphabetic", false, false, segments, stroke,
                "evenodd".equals(rule) ? Path.FillType.EVEN_ODD : Path.FillType.WINDING,
                Paint.Cap.BUTT, Paint.Join.MITER, null, 0, 0, 0, 0, 0, 0, null);
    }

    private static Gradient parseGradient(JSONObject source, String compositeOperation) throws JSONException {
        PorterDuff.Mode compositeMode;
        switch (compositeOperation) {
            case "source-over": compositeMode = PorterDuff.Mode.SRC_OVER; break;
            case "source-in": compositeMode = PorterDuff.Mode.SRC_IN; break;
            case "source-out": compositeMode = PorterDuff.Mode.SRC_OUT; break;
            case "source-atop": compositeMode = PorterDuff.Mode.SRC_ATOP; break;
            case "destination-over": compositeMode = PorterDuff.Mode.DST_OVER; break;
            case "destination-in": compositeMode = PorterDuff.Mode.DST_IN; break;
            case "destination-out": compositeMode = PorterDuff.Mode.DST_OUT; break;
            case "destination-atop": compositeMode = PorterDuff.Mode.DST_ATOP; break;
            case "copy": compositeMode = PorterDuff.Mode.SRC; break;
            case "lighter": compositeMode = PorterDuff.Mode.ADD; break;
            case "xor": compositeMode = PorterDuff.Mode.XOR; break;
            case "multiply": compositeMode = PorterDuff.Mode.MULTIPLY; break;
            case "screen": compositeMode = PorterDuff.Mode.SCREEN; break;
            case "overlay": compositeMode = PorterDuff.Mode.OVERLAY; break;
            case "darken": compositeMode = PorterDuff.Mode.DARKEN; break;
            case "lighten": compositeMode = PorterDuff.Mode.LIGHTEN; break;
            default: throw new JSONException("Unsupported Canvas composite operation");
        }
        if (source == null) return new Gradient("none", new float[0], new int[0], new float[0], compositeMode);
        String type = source.getString("type");
        int expectedArgs;
        switch (type) {
            case "linear": expectedArgs = 4; break;
            case "radial": expectedArgs = 6; break;
            case "conic": expectedArgs = 3; break;
            default: throw new JSONException("Unsupported Canvas gradient type");
        }
        JSONArray sourceArgs = source.optJSONArray("args");
        if (sourceArgs == null || sourceArgs.length() != expectedArgs) {
            throw new JSONException("Invalid Canvas gradient arguments");
        }
        float[] args = new float[expectedArgs];
        for (int index = 0; index < expectedArgs; index++) args[index] = finiteCoordinate(sourceArgs, index);
        if ("radial".equals(type) && (args[2] < 0 || args[5] < 0)) {
            throw new JSONException("Canvas radial gradient radii cannot be negative");
        }

        JSONArray sourceStops = source.optJSONArray("stops");
        if (sourceStops == null || sourceStops.length() > 256) {
            throw new JSONException("Canvas gradients support at most 256 color stops");
        }
        int[] colors = new int[sourceStops.length()];
        float[] positions = new float[sourceStops.length()];
        float previousOffset = -1;
        for (int index = 0; index < sourceStops.length(); index++) {
            JSONObject stop = sourceStops.getJSONObject(index);
            float offset = finiteFloat(stop, "offset");
            if (offset < 0 || offset > 1 || offset < previousOffset) {
                throw new JSONException("Canvas gradient stops must be ordered from 0 to 1");
            }
            previousOffset = offset;
            positions[index] = offset;
            colors[index] = parseColor(stop.getString("color"));
        }
        return new Gradient(type, args, colors, positions, compositeMode);
    }

    private static Command parsePath(JSONObject source, int color, float alpha, Gradient gradient) throws JSONException {
        String mode = source.optString("mode", "fill");
        if (!"fill".equals(mode) && !"stroke".equals(mode)) {
            throw new JSONException("path mode must be fill or stroke");
        }
        JSONArray sourceSegments = source.optJSONArray("segments");
        if (sourceSegments == null || sourceSegments.length() == 0 || sourceSegments.length() > 4096) {
            throw new JSONException("path must contain between 1 and 4096 segments");
        }
        List<PathSegment> segments = new ArrayList<>(sourceSegments.length());
        for (int index = 0; index < sourceSegments.length(); index++) {
            JSONArray raw = sourceSegments.optJSONArray(index);
            if (raw == null || raw.length() == 0) throw new JSONException("Invalid path segment at index " + index);
            String verb = raw.optString(0, "").toUpperCase(Locale.ROOT);
            int coordinateCount;
            switch (verb) {
                case "M":
                case "L": coordinateCount = 2; break;
                case "Q": coordinateCount = 4; break;
                case "C": coordinateCount = 6; break;
                case "Z": coordinateCount = 0; break;
                default: throw new JSONException("Unsupported path segment: " + verb);
            }
            if (raw.length() != coordinateCount + 1) throw new JSONException("Invalid coordinate count for path segment " + verb);
            if (index == 0 && !"M".equals(verb)) throw new JSONException("A path must start with moveTo");
            float[] values = new float[coordinateCount];
            for (int coordinate = 0; coordinate < coordinateCount; coordinate++) {
                values[coordinate] = finiteCoordinate(raw, coordinate + 1);
            }
            segments.add(new PathSegment(verb,
                    values.length > 0 ? values[0] : 0,
                    values.length > 1 ? values[1] : 0,
                    values.length > 2 ? values[2] : 0,
                    values.length > 3 ? values[3] : 0,
                    values.length > 4 ? values[4] : 0,
                    values.length > 5 ? values[5] : 0));
        }

        boolean stroke = "stroke".equals(mode);
        float width = stroke ? dimension(source, "width") : 0;
        if (stroke && width == 0) throw new JSONException("Stroke path width must be positive");
        String rule = source.optString("fillRule", "nonzero");
        if (!"nonzero".equals(rule) && !"evenodd".equals(rule)) {
            throw new JSONException("path fillRule must be nonzero or evenodd");
        }
        Paint.Cap cap = parseLineCap(source.optString("lineCap", "butt"));
        Paint.Join join = parseLineJoin(source.optString("lineJoin", "miter"));
        DashPattern dash = stroke ? parseLineDash(source) : new DashPattern(new float[0], 0f);
        return new Command(Operation.PATH, 0, 0, width, 0, 0, 0, alpha, color,
                null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic",
                false, false, segments, stroke,
                "evenodd".equals(rule) ? Path.FillType.EVEN_ODD : Path.FillType.WINDING, cap, join,
                null, 0, 0, 0, 0, 0, 0, gradient, null, dash.intervals, dash.offset);
    }

    private static DashPattern parseLineDash(JSONObject source) throws JSONException {
        JSONArray raw = source.optJSONArray("lineDash");
        if (source.has("lineDash") && raw == null) throw new JSONException("lineDash must be an array");
        if (raw == null || raw.length() == 0) {
            float offset = source.has("lineDashOffset") ? finiteFloat(source, "lineDashOffset") : 0f;
            if (Math.abs(offset) > MAX_LINE_DASH_OFFSET) throw new JSONException("lineDashOffset is out of range");
            return new DashPattern(new float[0], offset);
        }
        if (raw.length() > MAX_LINE_DASH_SEGMENTS) {
            throw new JSONException("lineDash exceeds the entry limit");
        }
        int normalizedLength = raw.length() % 2 == 0 ? raw.length() : raw.length() * 2;
        if (normalizedLength > MAX_LINE_DASH_SEGMENTS) {
            throw new JSONException("normalized lineDash exceeds the entry limit");
        }
        float[] intervals = new float[normalizedLength];
        double total = 0;
        for (int index = 0; index < raw.length(); index++) {
            Object item = raw.get(index);
            if (!(item instanceof Number)) throw new JSONException("lineDash entries must be numeric");
            float value = ((Number) item).floatValue();
            if (Float.isNaN(value) || Float.isInfinite(value) || value < 0 || value > MAX_COORDINATE) {
                throw new JSONException("lineDash entries must be finite, nonnegative, and in range");
            }
            intervals[index] = value;
            if (normalizedLength != raw.length()) intervals[index + raw.length()] = value;
            total += value;
        }
        if (Double.isInfinite(total) || Double.isNaN(total)) {
            throw new JSONException("lineDash total must be finite");
        }
        float offset = source.has("lineDashOffset") ? finiteFloat(source, "lineDashOffset") : 0f;
        if (Math.abs(offset) > MAX_LINE_DASH_OFFSET) throw new JSONException("lineDashOffset is out of range");
        if (total == 0) return new DashPattern(new float[0], offset);
        return new DashPattern(intervals, offset);
    }

    private static float finiteCoordinate(JSONArray source, int index) throws JSONException {
        Object raw = source.get(index);
        if (!(raw instanceof Number)) throw new JSONException("Path coordinates must be numeric");
        float value = ((Number) raw).floatValue();
        if (Float.isNaN(value) || Float.isInfinite(value) || Math.abs(value) > MAX_COORDINATE) {
            throw new JSONException("Path coordinate is out of range");
        }
        return value;
    }

    private static Paint.Cap parseLineCap(String value) throws JSONException {
        switch (value) {
            case "butt": return Paint.Cap.BUTT;
            case "round": return Paint.Cap.ROUND;
            case "square": return Paint.Cap.SQUARE;
            default: throw new JSONException("path lineCap must be butt, round, or square");
        }
    }

    private static Paint.Join parseLineJoin(String value) throws JSONException {
        switch (value) {
            case "miter": return Paint.Join.MITER;
            case "round": return Paint.Join.ROUND;
            case "bevel": return Paint.Join.BEVEL;
            default: throw new JSONException("path lineJoin must be miter, round, or bevel");
        }
    }

    private static Command parseClear(JSONObject source, int color, float alpha) throws JSONException {
        boolean hasBounds = source.has("x") || source.has("y")
                || source.has("width") || source.has("height");
        String mode = source.optString("mode", hasBounds ? "clear" : "color");
        if (!"color".equals(mode) && !"clear".equals(mode)) {
            throw new JSONException("clear mode must be color or clear");
        }
        if (!hasBounds) {
            return command(Operation.CLEAR, 0, 0, 0, 0, 0, 0, alpha,
                    color, null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic",
                    "clear".equals(mode), false);
        }
        float x = coordinate(source, "x");
        float y = coordinate(source, "y");
        float width = dimension(source, "width");
        float height = dimension(source, "height");
        if (!"clear".equals(mode)) {
            throw new JSONException("bounded clear commands require mode clear");
        }
        return command(Operation.CLEAR, x, y, width, height, 0, 0, alpha,
                color, null, 0, null, 400, false, Paint.Align.LEFT, "alphabetic", true, true);
    }

    private static Command command(Operation operation, float x, float y, float width,
                                   float height, float x2, float y2, float alpha, int color,
                                   String text, float fontSize, String fontFamily, int fontWeight,
                                   boolean italic, Paint.Align align, String baseline) {
        return command(operation, x, y, width, height, x2, y2, alpha, color, text,
                fontSize, fontFamily, fontWeight, italic, align, baseline, null);
    }

    private static Command command(Operation operation, float x, float y, float width,
                                   float height, float x2, float y2, float alpha, int color,
                                   String text, float fontSize, String fontFamily, int fontWeight,
                                   boolean italic, Paint.Align align, String baseline, Gradient gradient) {
        return command(operation, x, y, width, height, x2, y2, alpha, color, text,
                fontSize, fontFamily, fontWeight, italic, align, baseline, gradient,
                new float[0], 0f);
    }

    private static Command command(Operation operation, float x, float y, float width,
                                   float height, float x2, float y2, float alpha, int color,
                                   String text, float fontSize, String fontFamily, int fontWeight,
                                   boolean italic, Paint.Align align, String baseline, Gradient gradient,
                                   float[] lineDash, float lineDashOffset) {
        return command(operation, x, y, width, height, x2, y2, alpha, color, text,
                fontSize, fontFamily, fontWeight, italic, align, baseline, gradient,
                lineDash, lineDashOffset, 0f, 1f);
    }

    private static Command command(Operation operation, float x, float y, float width,
                                   float height, float x2, float y2, float alpha, int color,
                                   String text, float fontSize, String fontFamily, int fontWeight,
                                   boolean italic, Paint.Align align, String baseline, Gradient gradient,
                                   float[] lineDash, float lineDashOffset,
                                   float letterSpacing, float fontStretch) {
        return new Command(operation, x, y, width, height, x2, y2, alpha, color, text,
                fontSize, fontFamily, fontWeight, italic, align, baseline, false, false,
                Collections.emptyList(), false, Path.FillType.WINDING, Paint.Cap.BUTT,
                Paint.Join.MITER, null, 0, 0, 0, 0, 0, 0, gradient, null,
                lineDash, lineDashOffset, letterSpacing, fontStretch);
    }

    private static float parseFontStretch(String value) throws JSONException {
        switch (value.toLowerCase(Locale.ROOT)) {
            case "ultra-condensed": return 0.5f;
            case "extra-condensed": return 0.625f;
            case "condensed": return 0.75f;
            case "semi-condensed": return 0.875f;
            case "normal": return 1f;
            case "semi-expanded": return 1.125f;
            case "expanded": return 1.25f;
            case "extra-expanded": return 1.5f;
            case "ultra-expanded": return 2f;
            default:
                if (!value.endsWith("%")) throw new JSONException("Unsupported fontStretch");
                try {
                    float percentage = Float.parseFloat(value.substring(0, value.length() - 1).trim());
                    if (Float.isNaN(percentage) || Float.isInfinite(percentage)) {
                        throw new NumberFormatException();
                    }
                    return Math.max(0.5f, Math.min(2f, percentage / 100f));
                } catch (NumberFormatException error) {
                    throw new JSONException("fontStretch must be finite");
                }
        }
    }

    private static Command command(Operation operation, float x, float y, float width,
                                   float height, float x2, float y2, float alpha, int color,
                                   String text, float fontSize, String fontFamily, int fontWeight,
                                   boolean italic, Paint.Align align, String baseline,
                                   boolean transparentClear, boolean clearHasBounds) {
        return new Command(operation, x, y, width, height, x2, y2, alpha, color, text,
                fontSize, fontFamily, fontWeight, italic, align, baseline,
                transparentClear, clearHasBounds);
    }

    private static float coordinate(JSONObject source, String key) throws JSONException {
        float value = finiteFloat(source, key);
        if (Math.abs(value) > MAX_COORDINATE) throw new JSONException(key + " is out of range");
        return value;
    }

    private static float dimension(JSONObject source, String key) throws JSONException {
        float value = finiteFloat(source, key);
        if (value < 0 || value > MAX_COORDINATE) throw new JSONException(key + " is out of range");
        return value;
    }

    private static float finiteFloat(JSONObject source, String key) throws JSONException {
        Object raw = source.get(key);
        if (!(raw instanceof Number)) throw new JSONException(key + " must be numeric");
        float value = ((Number) raw).floatValue();
        if (Float.isNaN(value) || Float.isInfinite(value)) {
            throw new JSONException(key + " must be finite");
        }
        return value;
    }

    private static float optionalAlpha(JSONObject source) throws JSONException {
        if (!source.has("alpha")) return 1f;
        float alpha = finiteFloat(source, "alpha");
        if (alpha < 0 || alpha > 1) throw new JSONException("alpha must be between 0 and 1");
        return alpha;
    }

    private static Paint.Align parseAlign(String value) throws JSONException {
        switch (value) {
            case "left": return Paint.Align.LEFT;
            case "center": return Paint.Align.CENTER;
            case "right": return Paint.Align.RIGHT;
            default: throw new JSONException("align must be left, center, or right");
        }
    }

    /** CSS hex colors are RGB(A)/RRGGBB(RRGGBBAA); alpha may also be supplied separately. */
    private static int parseColor(String value) throws JSONException {
        if (value.startsWith("#")) {
            String hex = value.substring(1);
            try {
                if (hex.length() == 3 || hex.length() == 4) {
                    int r = Integer.parseInt(hex.substring(0, 1), 16) * 17;
                    int g = Integer.parseInt(hex.substring(1, 2), 16) * 17;
                    int b = Integer.parseInt(hex.substring(2, 3), 16) * 17;
                    int a = hex.length() == 4 ? Integer.parseInt(hex.substring(3, 4), 16) * 17 : 255;
                    return Color.argb(a, r, g, b);
                }
                if (hex.length() == 6 || hex.length() == 8) {
                    int r = Integer.parseInt(hex.substring(0, 2), 16);
                    int g = Integer.parseInt(hex.substring(2, 4), 16);
                    int b = Integer.parseInt(hex.substring(4, 6), 16);
                    int a = hex.length() == 8 ? Integer.parseInt(hex.substring(6, 8), 16) : 255;
                    return Color.argb(a, r, g, b);
                }
            } catch (NumberFormatException error) {
                throw new JSONException("Invalid CSS hex color: " + value);
            }
            throw new JSONException("Invalid CSS hex color: " + value);
        }

        String lower = value.toLowerCase(Locale.ROOT);
        if ("transparent".equals(lower)) return Color.TRANSPARENT;
        if (lower.startsWith("rgb(") || lower.startsWith("rgba(")) return parseRgbColor(value);
        try {
            return Color.parseColor(value);
        } catch (IllegalArgumentException error) {
            throw new JSONException("Unsupported color: " + value);
        }
    }

    private static int parseRgbColor(String value) throws JSONException {
        int open = value.indexOf('(');
        if (!value.endsWith(")")) throw new JSONException("Invalid RGB color: " + value);
        String[] parts = value.substring(open + 1, value.length() - 1).split(",");
        boolean hasAlpha = value.substring(0, open).equalsIgnoreCase("rgba");
        if (parts.length != (hasAlpha ? 4 : 3)) throw new JSONException("Invalid RGB color: " + value);
        int red = parseRgbChannel(parts[0]);
        int green = parseRgbChannel(parts[1]);
        int blue = parseRgbChannel(parts[2]);
        int alpha = hasAlpha ? Math.round(parseAlpha(parts[3]) * 255f) : 255;
        return Color.argb(alpha, red, green, blue);
    }

    private static int parseRgbChannel(String raw) throws JSONException {
        String value = raw.trim();
        try {
            if (value.endsWith("%")) {
                return clampColor(Math.round(Float.parseFloat(value.substring(0, value.length() - 1)) * 2.55f));
            }
            return clampColor(Math.round(Float.parseFloat(value)));
        } catch (NumberFormatException error) {
            throw new JSONException("Invalid RGB channel: " + raw);
        }
    }

    private static float parseAlpha(String raw) throws JSONException {
        String value = raw.trim();
        try {
            float alpha = value.endsWith("%")
                    ? Float.parseFloat(value.substring(0, value.length() - 1)) / 100f
                    : Float.parseFloat(value);
            if (Float.isNaN(alpha) || Float.isInfinite(alpha)) throw new NumberFormatException();
            return Math.max(0, Math.min(1, alpha));
        } catch (NumberFormatException error) {
            throw new JSONException("Invalid RGB alpha: " + raw);
        }
    }

    private static int clampColor(int value) {
        return Math.max(0, Math.min(255, value));
    }

    public static String fixtureJson() {
        return "["
                + "{\"op\":\"clear\",\"color\":\"#f8fafc\"},"
                + "{\"op\":\"rect\",\"x\":16,\"y\":16,\"width\":56,\"height\":32,\"color\":\"#6750a4\"},"
                + "{\"op\":\"text\",\"x\":16,\"y\":70,\"text\":\"Aurora\",\"color\":\"#111827\",\"fontSize\":18,\"fontFamily\":\"sans-serif\",\"fontWeight\":400,\"fontStyle\":\"normal\",\"align\":\"left\",\"baseline\":\"alphabetic\"},"
                + "{\"op\":\"line\",\"x1\":16,\"y1\":88,\"x2\":88,\"y2\":88,\"color\":\"#008577\",\"width\":4,\"alpha\":1},"
                + "{\"op\":\"path\",\"mode\":\"fill\",\"segments\":[[\"M\",80,16],[\"L\",112,16],[\"L\",96,44],[\"Z\"]],\"color\":\"#008000\",\"alpha\":1}"
                + "]";
    }
}
