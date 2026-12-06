package dev.aurora.browser;

import android.graphics.Bitmap;
import android.graphics.Color;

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
            verifyOffscreenClipAndAlpha();
            verifyLinearGradient();
            return "Canvas fixture, path, clip, offscreen, and gradient tests passed";
        } catch (JSONException | IllegalStateException error) {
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
