package dev.aurora.browser;

import android.graphics.Bitmap;
import android.graphics.Color;

/** Verifies that the engine-produced fixture list contains and paints expected HTML/CSS output. */
final class AuroraEngineRenderTest {
    private static final String EXPECTED_TEXT = "Aurora";
    private static final int EXPECTED_BACKGROUND = Color.rgb(248, 250, 252);
    private static final int MAX_BITMAP_DIMENSION = 2048;

    private AuroraEngineRenderTest() {}

    static String verify(DisplayList displayList, float widthCssPx, float heightCssPx) {
        StringBuilder textContent = new StringBuilder();
        DisplayList.Command paintedText = null;
        boolean hasCssBackground = false;

        for (DisplayList.Command command : displayList.commands()) {
            if (command.operation == DisplayList.Operation.TEXT) {
                textContent.append(command.text);
                if (command.text.contains(EXPECTED_TEXT)) paintedText = command;
                else if (paintedText == null && !command.text.isEmpty()) paintedText = command;
            }
            if (command.operation == DisplayList.Operation.RECT
                    && command.color == EXPECTED_BACKGROUND
                    && command.width > 0 && command.height > 0) {
                hasCssBackground = true;
            }
        }

        if (!textContent.toString().contains(EXPECTED_TEXT)) {
            throw new IllegalStateException("Aurora HTML text is missing from the display list");
        }
        if (!hasCssBackground) {
            throw new IllegalStateException("Expected CSS page background is missing from the display list");
        }
        if (paintedText == null) throw new IllegalStateException("Display list contains no text painting command");

        int width = bitmapDimension(widthCssPx);
        int height = bitmapDimension(heightCssPx);
        Bitmap bitmap = AuroraSurfaceView.renderForFixtureTest(displayList, width, height);
        try {
            if (bitmap.getPixel(1, 1) != EXPECTED_BACKGROUND) {
                throw new IllegalStateException("CSS page background did not reach the native Canvas bitmap");
            }
            if (!AuroraSurfaceView.bitmapContainsTextColor(bitmap, paintedText)) {
                throw new IllegalStateException("Aurora text color produced no matching Canvas pixels");
            }
        } finally {
            bitmap.recycle();
        }

        return "text=Aurora cssBackground=#f8fafc coloredTextPixels=present";
    }

    private static int bitmapDimension(float cssPixels) {
        if (Float.isNaN(cssPixels) || Float.isInfinite(cssPixels) || cssPixels <= 1) return 2;
        return Math.max(2, Math.min(MAX_BITMAP_DIMENSION, (int) Math.ceil(cssPixels)));
    }
}
