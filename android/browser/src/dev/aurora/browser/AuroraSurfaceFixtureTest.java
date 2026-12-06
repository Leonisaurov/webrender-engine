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
            return "Canvas fixture and path tests passed";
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
