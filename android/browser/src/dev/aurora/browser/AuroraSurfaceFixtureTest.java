package dev.aurora.browser;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.PorterDuff;
import android.util.Base64;

import java.util.List;
import java.util.Locale;

import org.json.JSONException;

/** Deterministic Android Canvas smoke test exercised when the shell Activity starts. */
final class AuroraSurfaceFixtureTest {
    private AuroraSurfaceFixtureTest() {}

    static String run() {
        Bitmap bitmap = null;
        try {
            DisplayList fixture = DisplayList.parse(DisplayList.fixtureJson());
            bitmap = AuroraSurfaceView.renderForFixtureTest(fixture, 128, 112);

            require(bitmap.getPixel(0, 0) == Color.rgb(248, 250, 252), "clear command");
            require(bitmap.getPixel(24, 24) == Color.rgb(103, 80, 164), "rectangle command");
            require(bitmap.getPixel(50, 88) == Color.rgb(0, 133, 119), "line command");
            require(bitmap.getPixel(96, 22) == Color.rgb(0, 128, 0), "filled path command");
            require(hasInk(bitmap, 12, 44, 100, 76), "text command");
            verifyBoundedClear();
            verifyPathAlpha();
            verifyCubicPath();
            verifyImmediateCommandTransforms();
            verifyOffscreenClipAndAlpha();
            verifyLinearGradient();
            verifyCompositeOperation();
            verifyImageSmoothingState();
            verifyCanvasPattern();
            verifyCanvasPatternBounds();
            verifyCanvasFiltersAndShadows();
            verifyCanvasPixelWriteback();
            verifyCanvasPixelReadback();
            verifyLineDash();
            verifyTextSpacingAndStretch();
            verifyStrokeTextAndMaxWidth();
            return "Canvas fixture, paths and curves, immediate transforms, clip, offscreen, gradient, pattern, pixel writeback and readback, filters, shadows, composite, image smoothing, line dash, text metrics, stroke text and maxWidth tests passed";
        } catch (JSONException | RuntimeException error) {
            return "Canvas fixture test failed: " + error.getMessage();
        } finally {
            if (bitmap != null) bitmap.recycle();
        }
    }

    private static void verifyBoundedClear() throws JSONException {
        String json = "["
                + "{\"op\":\"clear\",\"color\":\"#ffffffff\"},"
                + "{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":40,\"height\":40,\"color\":\"#ff0000\"},"
                + "{\"op\":\"clear\",\"mode\":\"clear\",\"x\":10,\"y\":10,\"width\":10,\"height\":10,\"color\":\"transparent\"}"
                + "]";
        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(json), 48, 48);
        try {
            require(bitmap.getPixel(5, 5) == Color.RED, "bounded clear preserves outside pixels");
            require(bitmap.getPixel(15, 15) == Color.TRANSPARENT, "bounded clear removes inside pixels");
            require(bitmap.getPixel(45, 45) == Color.WHITE, "bounded clear preserves prior background");
        } finally {
            bitmap.recycle();
        }
    }

    private static void verifyPathAlpha() throws JSONException {
        String json = "["
                + "{\"op\":\"clear\",\"color\":\"#00000000\"},"
                + "{\"op\":\"path\",\"mode\":\"fill\",\"fillRule\":\"evenodd\","
                + "\"segments\":[[\"M\",4,4],[\"L\",44,4],[\"L\",24,40],[\"Z\"]],"
                + "\"color\":\"#ff0000\",\"alpha\":0.5}"
                + "]";
        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(json), 48, 48);
        try {
            int pixel = bitmap.getPixel(24, 16);
            require(Color.alpha(pixel) >= 127 && Color.alpha(pixel) <= 129
                    && Color.red(pixel) == 255 && Color.green(pixel) == 0 && Color.blue(pixel) == 0,
                    "path alpha is preserved on a transparent bitmap");
        } finally {
            bitmap.recycle();
        }
    }

    private static void verifyCubicPath() throws JSONException {
        String json = "[{\"op\":\"path\",\"mode\":\"fill\",\"fillRule\":\"nonzero\","
                + "\"segments\":[[\"M\",4,16],[\"C\",4,3,28,3,28,16],[\"L\",28,28],[\"L\",4,28],[\"Z\"]],"
                + "\"color\":\"#ff0000\"}]";
        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(json), 32, 32);
        try {
            require(bitmap.getPixel(16, 8) == Color.RED, "cubic Canvas path draws its curved upper edge");
            require(bitmap.getPixel(16, 24) == Color.RED, "cubic Canvas path preserves its closed fill");
            require(Color.alpha(bitmap.getPixel(16, 1)) == 0, "cubic Canvas path preserves the outside curve boundary");
        } finally {
            bitmap.recycle();
        }
    }

    private static void verifyImmediateCommandTransforms() throws JSONException {
        String json = "["
                + "{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":8,\"height\":4,"
                + "\"transform\":[0,1,-1,0,20,2],\"color\":\"#ff0000\"},"
                + "{\"op\":\"rect\",\"x\":1,\"y\":1,\"width\":3,\"height\":2,"
                + "\"transform\":[2,0,0,3,2,20],\"color\":\"#0000ff\"}]";
        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(json), 32, 32);
        try {
            require(bitmap.getPixel(18, 6) == Color.RED,
                    "Canvas rotation transforms a filled rectangle into a rotated shape");
            require(Color.alpha(bitmap.getPixel(21, 6)) == 0,
                    "Canvas rotation does not paint the rectangle's axis-aligned bounding box");
            require(bitmap.getPixel(5, 24) == Color.BLUE,
                    "Canvas scale transforms the local rectangle dimensions");
            require(Color.alpha(bitmap.getPixel(5, 21)) == 0,
                    "Canvas translation and scale preserve the expected outside pixels");
        } finally {
            bitmap.recycle();
        }
    }

    private static void verifyOffscreenClipAndAlpha() throws JSONException {
        String json = "["
                + "{\"op\":\"clear\",\"color\":\"#0000ff\"},"
                + "{\"op\":\"save\"},"
                + "{\"op\":\"clip\",\"fillRule\":\"nonzero\","
                + "\"segments\":[[\"M\",8,8],[\"L\",40,8],[\"L\",40,40],[\"L\",8,40],[\"Z\"]]},"
                + "{\"op\":\"image\",\"x\":0,\"y\":0,\"width\":48,\"height\":48,"
                + "\"sourceX\":0,\"sourceY\":0,\"sourceWidth\":32,\"sourceHeight\":32,"
                + "\"canvasWidth\":32,\"canvasHeight\":32,\"alpha\":0.5,\"commands\":["
                + "{\"op\":\"clear\",\"mode\":\"clear\",\"color\":\"transparent\"},"
                + "{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":32,\"height\":32,\"color\":\"#ff0000\"}]},"
                + "{\"op\":\"restore\"}]";
        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(json), 48, 48);
        try {
            require(bitmap.getPixel(4, 16) == Color.BLUE, "offscreen image preserves pixels outside clip");
            int blended = bitmap.getPixel(16, 16);
            require(Color.alpha(blended) == 255 && Math.abs(Color.red(blended) - 128) <= 1
                    && Color.green(blended) == 0 && Math.abs(Color.blue(blended) - 127) <= 1,
                    "offscreen alpha composites without clearing the page below");
            require(bitmap.getPixel(44, 16) == Color.BLUE, "clip is restored after offscreen drawing");
        } finally {
            bitmap.recycle();
        }
    }

    private static void verifyLinearGradient() throws JSONException {
        String json = "[{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":32,\"height\":16,"
                + "\"color\":\"#ff0000\",\"gradient\":{\"type\":\"linear\",\"args\":[0,0,32,0],"
                + "\"stops\":[{\"offset\":0,\"color\":\"#ff0000\"},{\"offset\":1,\"color\":\"#0000ff\"}]}}]";
        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(json), 32, 16);
        try {
            int left = bitmap.getPixel(1, 8);
            int right = bitmap.getPixel(30, 8);
            require(Color.red(left) > 240 && Color.blue(left) < 16, "linear gradient start stop");
            require(Color.blue(right) > 240 && Color.red(right) < 16, "linear gradient end stop");
        } finally {
            bitmap.recycle();
        }

        String transformed = "[{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":10,\"height\":10,"
                + "\"transform\":[1,0,0,1,10,0],\"color\":\"#ff0000\","
                + "\"gradient\":{\"type\":\"linear\",\"args\":[10,0,20,0],"
                + "\"stops\":[{\"offset\":0,\"color\":\"#ff0000\"},{\"offset\":1,\"color\":\"#0000ff\"}]}}]";
        Bitmap transformedBitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(transformed), 24, 12);
        try {
            int pixel = transformedBitmap.getPixel(12, 5);
            require(Color.red(pixel) > Color.blue(pixel),
                    "Canvas transform keeps a creation-space gradient aligned with its rectangle");
        } finally {
            transformedBitmap.recycle();
        }
    }

    private static void verifyCompositeOperation() throws JSONException {
        String json = "["
                + "{\"op\":\"clear\",\"color\":\"#0000ff\"},"
                + "{\"op\":\"rect\",\"x\":8,\"y\":8,\"width\":24,\"height\":24,"
                + "\"color\":\"#ff0000\",\"compositeOperation\":\"multiply\"}]";
        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(json), 40, 40);
        try {
            require(bitmap.getPixel(16, 16) == Color.BLACK, "Canvas multiply composite operation");
            require(bitmap.getPixel(2, 2) == Color.BLUE, "composite operation leaves pixels outside the shape intact");
        } finally {
            bitmap.recycle();
        }
    }

    private static void verifyImageSmoothingState() throws JSONException {
        String json = "[{\"op\":\"image\",\"x\":0,\"y\":0,\"width\":8,\"height\":8,"
                + "\"sourceX\":0,\"sourceY\":0,\"sourceWidth\":8,\"sourceHeight\":8,"
                + "\"canvasWidth\":8,\"canvasHeight\":8,\"imageId\":\""
                + "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\","
                + "\"imageSmoothingEnabled\":false}]";
        DisplayList.Command command = DisplayList.parse(json).commands().get(0);
        require(!command.imageSmoothingEnabled, "Canvas imageSmoothingEnabled state reaches native display list");
        require(command.gradient.compositeMode == PorterDuff.Mode.SRC_OVER,
                "raster image defaults to source-over compositing");
    }

    private static void verifyCanvasPattern() throws JSONException {
        String tile = "\"width\":2,\"height\":2,\"repetition\":\"repeat\",\"transform\":[1,0,0,1,0,0],\"commands\":["
                + "{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":1,\"height\":2,\"color\":\"#ff0000\"},"
                + "{\"op\":\"rect\",\"x\":1,\"y\":0,\"width\":1,\"height\":2,\"color\":\"#0000ff\"}]";
        String repeated = "[{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":12,\"height\":4,"
                + "\"color\":\"#00000000\",\"pattern\":{" + tile + "}}]";
        Bitmap repeatedBitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(repeated), 12, 4);
        try {
            require(repeatedBitmap.getPixel(0, 1) == Color.RED, "CanvasPattern first tile color");
            require(repeatedBitmap.getPixel(1, 1) == Color.BLUE, "CanvasPattern second tile color");
            require(repeatedBitmap.getPixel(2, 1) == Color.RED, "CanvasPattern repeats its bitmap across the fill");
        } finally {
            repeatedBitmap.recycle();
        }

        String noRepeat = repeated.replace("\"repetition\":\"repeat\"", "\"repetition\":\"no-repeat\"");
        Bitmap boundedBitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(noRepeat), 12, 4);
        try {
            require(boundedBitmap.getPixel(0, 1) == Color.RED, "CanvasPattern no-repeat draws its source tile");
            require(boundedBitmap.getPixel(4, 1) == Color.TRANSPARENT, "CanvasPattern no-repeat does not smear outside its tile");
        } finally {
            boundedBitmap.recycle();
        }
    }

    private static void verifyCanvasPatternBounds() throws JSONException {
        String command = "{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":1,\"height\":1,"
                + "\"color\":\"#00000000\",\"pattern\":{";
        String tile = "\"width\":1024,\"height\":1024,\"repetition\":\"repeat\",\"transform\":[1,0,0,1,"
                + "%d,0],\"commands\":[{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":1,\"height\":1,\"color\":\"#ff0000\"}]}";
        String json = "[" + command + String.format(Locale.ROOT, tile, 0) + "},"
                + command + String.format(Locale.ROOT, tile, 1) + "}]";
        boolean rejected = false;
        try {
            DisplayList.parse(json);
        } catch (JSONException expected) {
            rejected = expected.getMessage().contains("aggregate Android bitmap limit");
        }
        require(rejected, "aggregate CanvasPattern tile memory limit");
    }

    private static void verifyCanvasFiltersAndShadows() throws JSONException {
        String json = "["
                + "{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":8,\"height\":8,\"color\":\"#ff0000\",\"canvasFilter\":\"grayscale(100%)\"},"
                + "{\"op\":\"rect\",\"x\":12,\"y\":0,\"width\":8,\"height\":8,\"color\":\"#ffffff\",\"canvasFilter\":\"opacity(50%)\"},"
                + "{\"op\":\"rect\",\"x\":24,\"y\":4,\"width\":8,\"height\":8,\"color\":\"#ffffff\",\"shadowColor\":\"#0000ff\",\"shadowOffsetX\":6,\"shadowOffsetY\":2}"
                + "]";
        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(json), 40, 20);
        try {
            int gray = bitmap.getPixel(4, 4);
            require(Math.abs(Color.red(gray) - Color.green(gray)) <= 1
                    && Math.abs(Color.green(gray) - Color.blue(gray)) <= 1
                    && Color.red(gray) >= 50 && Color.red(gray) <= 58,
                    "Canvas grayscale filter transforms draw pixels");
            int translucent = bitmap.getPixel(16, 4);
            require(Color.alpha(translucent) >= 127 && Color.alpha(translucent) <= 129,
                    "Canvas opacity filter preserves filtered alpha");
            int shadow = bitmap.getPixel(34, 8);
            require(Color.blue(shadow) > 200 && Color.red(shadow) < 32,
                    "Canvas shadow offsets render native pixels");
        } finally {
            bitmap.recycle();
        }

        DisplayList.Command blur = DisplayList.parse("[{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":4,\"height\":4,\"color\":\"#ffffff\",\"canvasFilter\":\"blur(4px)\"}]")
                .commands().get(0);
        require(blur.canvasFilter != null && blur.canvasFilter.blurRadius == 4f,
                "bounded Canvas blur filter reaches the native renderer");
    }

    private static void verifyCanvasPixelWriteback() throws JSONException {
        String json = "[{\"op\":\"pixelData\",\"x\":3,\"y\":4,\"dataWidth\":2,\"dataHeight\":1,"
                + "\"sourceX\":0,\"sourceY\":0,\"sourceWidth\":2,\"sourceHeight\":1,"
                + "\"pixels\":\"/wAA/wAA//8=\"}]";
        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(json), 8, 8);
        try {
            require(bitmap.getPixel(3, 4) == Color.RED, "putImageData writes the first RGBA pixel");
            require(bitmap.getPixel(4, 4) == Color.BLUE, "putImageData writes the second RGBA pixel");
        } finally {
            bitmap.recycle();
        }
    }

    private static void verifyCanvasPixelReadback() {
        String json = "[{\"op\":\"pixelData\",\"x\":0,\"y\":0,\"dataWidth\":2,\"dataHeight\":1,"
                + "\"sourceX\":0,\"sourceY\":0,\"sourceWidth\":2,\"sourceHeight\":1,"
                + "\"pixels\":\"/wAA/wAA//8=\"}]";
        byte[] pixels = Base64.decode(AuroraSurfaceView.readCanvasPixels(json, 0, 0, 2, 1, 2, 1), Base64.NO_WRAP);
        require(pixels.length == 8 && (pixels[0] & 255) == 255 && (pixels[1] & 255) == 0
                        && (pixels[2] & 255) == 0 && (pixels[3] & 255) == 255
                        && (pixels[4] & 255) == 0 && (pixels[5] & 255) == 0
                        && (pixels[6] & 255) == 255 && (pixels[7] & 255) == 255,
                "getImageData returns row-major RGBA pixels from the native renderer");
        byte[] clipped = Base64.decode(AuroraSurfaceView.readCanvasPixels(json, -1, 0, 2, 1, 2, 1), Base64.NO_WRAP);
        require(clipped.length == 8 && (clipped[0] & 255) == 0 && (clipped[3] & 255) == 0
                        && (clipped[4] & 255) == 255 && (clipped[7] & 255) == 255,
                "getImageData clips outside-canvas pixels to transparent RGBA");
    }

    private static void verifyLineDash() throws JSONException {
        String json = "["
                + "{\"op\":\"clear\",\"mode\":\"clear\",\"color\":\"transparent\"},"
                + "{\"op\":\"path\",\"mode\":\"stroke\",\"width\":4,\"lineCap\":\"butt\","
                + "\"lineDash\":[8,8],\"lineDashOffset\":0,"
                + "\"segments\":[[\"M\",4,10],[\"L\",60,10]],\"color\":\"#000000\"},"
                + "{\"op\":\"line\",\"x1\":4,\"y1\":24,\"x2\":60,\"y2\":24,\"width\":4,"
                + "\"lineDash\":[8,8],\"lineDashOffset\":8,\"color\":\"#000000\"}]";
        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(DisplayList.parse(json), 64, 32);
        try {
            require(Color.alpha(bitmap.getPixel(6, 10)) > 0, "path dash starts with ink");
            require(Color.alpha(bitmap.getPixel(14, 10)) == 0, "path dash leaves a gap");
            require(Color.alpha(bitmap.getPixel(22, 10)) > 0, "path dash repeats");
            require(Color.alpha(bitmap.getPixel(6, 24)) == 0, "line dash offset shifts the pattern");
            require(Color.alpha(bitmap.getPixel(14, 24)) > 0, "line dash offset exposes ink");
        } finally {
            bitmap.recycle();
        }
    }

    private static void verifyTextSpacingAndStretch() throws JSONException {
        String json = "["
                + "{\"op\":\"clear\",\"mode\":\"clear\",\"color\":\"transparent\"},"
                + textCommand(8, 28, "AURORA", 0, "normal") + ","
                + textCommand(8, 56, "AURORA", 2.5, "normal") + ","
                + textCommand(8, 84, "AURORA", 0, "expanded") + "]";
        DisplayList list = DisplayList.parse(json);
        List<DisplayList.Command> commands = list.commands();
        DisplayList.Command normal = commands.get(1);
        DisplayList.Command spaced = commands.get(2);
        DisplayList.Command expanded = commands.get(3);
        float normalWidth = AuroraSurfaceView.measureTextForFixtureTest(normal);
        float spacedWidth = AuroraSurfaceView.measureTextForFixtureTest(spaced);
        float expandedWidth = AuroraSurfaceView.measureTextForFixtureTest(expanded);
        require(spacedWidth > normalWidth + 8f, "Paint measurement includes letter spacing");
        require(expandedWidth > normalWidth * 1.2f, "Paint measurement includes font stretch");

        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(list, 160, 96);
        try {
            int normalRight = rightmostInk(bitmap, 8, 32);
            int spacedRight = rightmostInk(bitmap, 36, 60);
            int expandedRight = rightmostInk(bitmap, 64, 88);
            require(spacedRight > normalRight + 5, "letter spacing changes rendered text pixels");
            require(expandedRight > normalRight + 5, "font stretch changes rendered text pixels");
        } finally {
            bitmap.recycle();
        }
    }

    private static void verifyStrokeTextAndMaxWidth() throws JSONException {
        String json = "["
                + "{\"op\":\"text\",\"x\":8,\"y\":56,\"text\":\"E\",\"color\":\"#ff0000\","
                + "\"fontSize\":48,\"fontFamily\":\"sans-serif\",\"textStroke\":true,\"strokeWidth\":2,\"miterLimit\":2.5},"
                + "{\"op\":\"text\",\"x\":8,\"y\":124,\"text\":\"E\",\"color\":\"#ff0000\",\"fontSize\":48},"
                + "{\"op\":\"text\",\"x\":40,\"y\":56,\"text\":\"WIDE\",\"color\":\"#000000\","
                + "\"fontSize\":24,\"maxWidth\":24}]";
        DisplayList list = DisplayList.parse(json);
        List<DisplayList.Command> commands = list.commands();
        require(Math.abs(commands.get(0).miterLimit - 2.5f) < 0.001f,
                "Canvas miterLimit reaches Android Paint");
        require(Math.abs(commands.get(2).maxTextWidth - 24f) < 0.001f,
                "Canvas maxWidth reaches the native text command");

        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(list, 120, 136);
        try {
            int strokeInk = countOpaquePixels(bitmap, 4, 4, 64, 60);
            int strokeInteriorInk = countOpaquePixels(bitmap, 20, 22, 28, 28);
            int fillInteriorInk = countOpaquePixels(bitmap, 20, 90, 28, 96);
            require(strokeInk > 0 && strokeInteriorInk == 0 && fillInteriorInk > 0,
                    "strokeText leaves the solid glyph interior empty while fillText colors it"
                            + " (strokePixels=" + strokeInk + ", strokeInteriorPixels=" + strokeInteriorInk
                            + ", fillInteriorPixels=" + fillInteriorInk
                            + ", strokeStyle=" + commands.get(0).textStroke
                            + ", strokeWidth=" + commands.get(0).width
                            + ", fontSize=" + commands.get(0).fontSize + ")");
            require(rightmostInk(bitmap, 40, 60) <= 65,
                    "Canvas maxWidth bounds the rendered native text");
        } finally {
            bitmap.recycle();
        }
    }

    private static String textCommand(int x, int y, String text, double letterSpacing, String fontStretch) {
        return "{\"op\":\"text\",\"x\":" + x + ",\"y\":" + y
                + ",\"text\":\"" + text + "\",\"color\":\"#000000\",\"fontSize\":20"
                + ",\"fontFamily\":\"sans-serif\",\"fontWeight\":400,\"fontStyle\":\"normal\""
                + ",\"align\":\"left\",\"baseline\":\"alphabetic\",\"letterSpacing\":"
                + letterSpacing + ",\"fontStretch\":\"" + fontStretch + "\"}";
    }

    private static int rightmostInk(Bitmap bitmap, int top, int bottom) {
        for (int x = bitmap.getWidth() - 1; x >= 0; x--) {
            for (int y = top; y < bottom; y++) {
                int pixel = bitmap.getPixel(x, y);
                if (Color.alpha(pixel) >= 200 && Color.red(pixel) < 80
                        && Color.green(pixel) < 80 && Color.blue(pixel) < 80) return x;
            }
        }
        return -1;
    }

    private static int countOpaquePixels(Bitmap bitmap, int left, int top, int right, int bottom) {
        int count = 0;
        for (int y = top; y < bottom; y++) {
            for (int x = left; x < right; x++) {
                if (Color.alpha(bitmap.getPixel(x, y)) > 0) count++;
            }
        }
        return count;
    }

    private static boolean hasInk(Bitmap bitmap, int left, int top, int right, int bottom) {
        for (int y = top; y < bottom; y++) {
            for (int x = left; x < right; x++) {
                int color = bitmap.getPixel(x, y);
                if (Color.red(color) < 160 && Color.green(color) < 160 && Color.blue(color) < 160) {
                    return true;
                }
            }
        }
        return false;
    }

    private static void require(boolean condition, String operation) {
        if (!condition) throw new IllegalStateException(operation + " did not draw expected pixels");
    }
}
