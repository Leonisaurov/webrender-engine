package dev.aurora.browser;

import android.graphics.Bitmap;
import android.graphics.Color;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;
import java.util.List;

/** Explicit instrumentation-only native Canvas comparison of the same AGDL fixture as Chromium. */
public final class PortableGraphicsFixture {
    private static final String HEX = "4147444c01000000c20000001100000017000000400000003000000000000000030000000a000000000000000000000000008042000040420000803f00000000000000000000803f000000000000000001000000030000000100000017000000fcfaf8ff040000000c0000000100000017000000000000000000000000008042000040420000803f00000000000000000000803f00000000000000000700000000000000060000002500000000000000050000000000000000000041000000410000000000000000000000000000000001000000000040420000004100000000000000000000000000000000010000000000404200000042000000000000000000000000000000000100000000000041000000420000000000000000000000000000000004000000000000000000000000000000000000000000000000000000010000000300000002000000170000000000ffff040000000c00000002000000170000000000000000008040000020420000c0410000803f00000000000000000000803f000040410000000001000000030000000300000017000000008000ff050000002700000003000000170000000000000005000000000000000000804100004041000000000000000000000000000000000100000000000042000040410000000000000000000000000000000001000000000000420000c0410000000000000000000000000000000001000000000080410000c0410000000000000000000000000000000004000000000000000000000000000000000000000000000000000000030000000a0000000000a0410000804100008040000080400000803f00000000000000000000803f0000000000000000080000000000000001000000030000000400000017000000ff0000ff040000000c0000000400000017000000000050420000104200000041000000410000803f00000000000000000000803f000000000000000002000000020000000100000017000000020000000200000002000000170000000200000002000000030000001700000002000000020000000400000017000000";
    private static final String REFERENCE = "[{\"op\":\"clear\",\"x\":0,\"y\":0,\"width\":64,\"height\":48,\"color\":\"transparent\",\"transform\":[1,0,0,1,0,0]},{\"op\":\"rect\",\"x\":0,\"y\":0,\"width\":64,\"height\":48,\"color\":\"#f8fafc\",\"alpha\":1,\"compositeOperation\":\"source-over\",\"transform\":[1,0,0,1,0,0]},{\"op\":\"save\"},{\"op\":\"clip\",\"segments\":[[\"M\",8,8],[\"L\",48,8],[\"L\",48,32],[\"L\",8,32],[\"Z\"]],\"fillRule\":\"nonzero\"},{\"op\":\"rect\",\"x\":0,\"y\":4,\"width\":40,\"height\":24,\"color\":\"#ff0000\",\"alpha\":1,\"compositeOperation\":\"source-over\",\"transform\":[1,0,0,1,12,0]},{\"op\":\"path\",\"mode\":\"fill\",\"segments\":[[\"M\",16,12],[\"L\",32,12],[\"L\",32,24],[\"L\",16,24],[\"Z\"]],\"fillRule\":\"nonzero\",\"color\":\"#008000\",\"alpha\":1,\"compositeOperation\":\"source-over\"},{\"op\":\"clear\",\"x\":20,\"y\":16,\"width\":4,\"height\":4,\"color\":\"transparent\",\"transform\":[1,0,0,1,0,0]},{\"op\":\"restore\"},{\"op\":\"rect\",\"x\":52,\"y\":36,\"width\":8,\"height\":8,\"color\":\"#0000ff\",\"alpha\":1,\"compositeOperation\":\"source-over\",\"transform\":[1,0,0,1,0,0]}]";
    private PortableGraphicsFixture() {}
    private static byte[] fixture() {
        byte[] out = new byte[HEX.length()/2];
        for (int i = 0; i < out.length; i++) out[i] = (byte)Integer.parseInt(HEX.substring(i*2,i*2+2),16);
        return out;
    }
    private static void reject(byte[] b, int generation, int width, int height) {
        try {
            DisplayList.parsePortableForTest(b,generation,width,height);
            throw new AssertionError("Malformed AGDL was admitted");
        } catch (IllegalArgumentException expected) { /* correct */ }
    }
    private static void require(boolean ok, String message) {
        if (!ok) throw new AssertionError(message);
    }
    public static String run() throws Exception {
        final int w=64,h=48,g=23;
        byte[] bytes=fixture();
        DisplayList legacy=DisplayList.parse(REFERENCE);
        DisplayList pilot=DisplayList.parsePortableForTest(bytes,g,w,h);
        Bitmap reference=null, actual=null;
        try {
            reference=AuroraSurfaceView.renderForFixtureTest(legacy,w,h);
            actual=AuroraSurfaceView.renderForFixtureTest(pilot,w,h);
            int[] a=new int[w*h],b=new int[w*h];
            actual.getPixels(a,0,w,0,0,w,h); reference.getPixels(b,0,w,0,0,w,h);
            require(Arrays.equals(a,b),"AGDL pixels differ from production JSON replay");
            require(actual.getPixel(0,0)==Color.rgb(248,250,252),"background");
            require(actual.getPixel(13,9)==Color.RED,"clip/transform order");
            require(actual.getPixel(17,13)==Color.rgb(0,128,0),"filled path");
            require(actual.getPixel(21,17)==Color.TRANSPARENT,"bounded clear");
            require(actual.getPixel(49,20)==Color.rgb(248,250,252),"clip excludes outside");
            require(actual.getPixel(55,39)==Color.BLUE,"restore and layering");
        } finally {
            if (reference!=null)reference.recycle();
            if (actual!=null)actual.recycle();
            legacy.recycleTransientResources(); pilot.recycleTransientResources();
        }
        reject(bytes,g+1,w,h); reject(bytes,g,w+1,h);
        reject(Arrays.copyOf(bytes,bytes.length-4),g,w,h);
        int[][] bad={{0,0},{1,2},{2,1},{3,0},{3,10001},{4,24},{5,65},{6,49},{7,1},{8,99},{9,-1},{10,0x7fc00000}};
        for(int[] mutation:bad) {
            byte[] invalid=bytes.clone();
            ByteBuffer.wrap(invalid).order(ByteOrder.LITTLE_ENDIAN).putInt(mutation[0]*4,mutation[1]);
            reject(invalid,g,w,h);
        }
        // Actual legacy JSON versus binary decode/replay on the same CPU Canvas fixture.
        // Warm up and alternate order; raw elapsed monotonic ns for bounded samples.
        long[] jsonDecode=new long[32], binaryDecode=new long[32], jsonReplay=new long[32],binaryReplay=new long[32];
        for(int i=-8;i<32;i++) {
            for(int arm=0;arm<2;arm++) {
                boolean bin=((i&1)==0)==(arm==0);
                long start=System.nanoTime();
                DisplayList next=bin?DisplayList.parsePortableForTest(bytes,g,w,h):DisplayList.parse(REFERENCE);
                long decoded=System.nanoTime();
                Bitmap bitmap=AuroraSurfaceView.renderForFixtureTest(next,w,h);
                long drawn=System.nanoTime();
                bitmap.recycle();next.recycleTransientResources();
                if(i>=0) { (bin?binaryDecode:jsonDecode)[i]=decoded-start; (bin?binaryReplay:jsonReplay)[i]=drawn-decoded; }
            }
        }
        return "AGDL_NATIVE_CANVAS_OK exactPixels="+(w*h)+" bytes="+bytes.length+" legacyUtf8="+REFERENCE.getBytes("UTF-8").length
                +" jsonDecodeNs="+Arrays.toString(jsonDecode)+" binaryDecodeNs="+Arrays.toString(binaryDecode)
                +" jsonReplayNs="+Arrays.toString(jsonReplay)+" binaryReplayNs="+Arrays.toString(binaryReplay);
    }

    /** Compare the two real Activity display lists by command geometry and Android Canvas pixels. */
    public static String compareMeasuredFrames(DisplayList json, DisplayList binary, int width, int height) {
        require(json != null && binary != null, "matched JSON/binary Activity display lists are present");
        List<DisplayList.Command> left = json.commands(), right = binary.commands();
        require(left.size() == right.size(), "matched command counts");
        for (int index = 0; index < left.size(); index++) {
            DisplayList.Command a = left.get(index), b = right.get(index);
            require(a.operation == b.operation && a.color == b.color, "draw order/op/color at " + index);
            require(near(a.x,b.x) && near(a.y,b.y) && near(a.width,b.width) && near(a.height,b.height)
                    && near(a.alpha,b.alpha), "geometry/alpha at " + index);
            require(Arrays.equals(a.transform,b.transform), "transform at " + index);
            if (a.operation == DisplayList.Operation.IMAGE) {
                require(near(a.sourceX,b.sourceX) && near(a.sourceY,b.sourceY)
                        && near(a.sourceWidth,b.sourceWidth) && near(a.sourceHeight,b.sourceHeight)
                        && near(a.canvasWidth,b.canvasWidth) && near(a.canvasHeight,b.canvasHeight),
                        "image source geometry at " + index);
                require((a.imageCommands == null) == (b.imageCommands == null), "nested image ownership at " + index);
                if (a.imageCommands != null) compareCommandGeometry(a.imageCommands.commands(), b.imageCommands.commands(), index);
            }
            require(a.pathSegments.size() == b.pathSegments.size(), "path segment count at " + index);
            for (int segment = 0; segment < a.pathSegments.size(); segment++) {
                DisplayList.PathSegment p = a.pathSegments.get(segment), q = b.pathSegments.get(segment);
                require(p.verb.equals(q.verb) && near(p.x1,q.x1) && near(p.y1,q.y1)
                        && near(p.x2,q.x2) && near(p.y2,q.y2) && near(p.x3,q.x3) && near(p.y3,q.y3),
                        "path segment at " + index + "/" + segment);
            }
        }
        Bitmap jsonBitmap = null, binaryBitmap = null;
        try {
            jsonBitmap = AuroraSurfaceView.renderForFixtureTest(json, width, height);
            binaryBitmap = AuroraSurfaceView.renderForFixtureTest(binary, width, height);
            int[] a = new int[width * height], b = new int[width * height];
            jsonBitmap.getPixels(a,0,width,0,0,width,height);
            binaryBitmap.getPixels(b,0,width,0,0,width,height);
            require(Arrays.equals(a,b), "matched native Canvas pixels");
        } finally {
            if (jsonBitmap != null) jsonBitmap.recycle();
            if (binaryBitmap != null) binaryBitmap.recycle();
        }
        return "AGDL_ACTIVITY_AB_EQUIVALENT commands=" + left.size() + " pixels=" + width * height;
    }

    private static void compareCommandGeometry(List<DisplayList.Command> left, List<DisplayList.Command> right, int parent) {
        require(left.size() == right.size(), "nested image command count at " + parent);
        for (int index = 0; index < left.size(); index++) {
            DisplayList.Command a = left.get(index), b = right.get(index);
            require(a.operation == b.operation && a.color == b.color && near(a.x,b.x) && near(a.y,b.y)
                    && near(a.width,b.width) && near(a.height,b.height) && Arrays.equals(a.transform,b.transform),
                    "nested image geometry/order at " + parent + "/" + index);
            if (a.imageCommands != null || b.imageCommands != null) {
                require(a.imageCommands != null && b.imageCommands != null, "nested image ownership at " + parent + "/" + index);
                compareCommandGeometry(a.imageCommands.commands(), b.imageCommands.commands(), index);
            }
        }
    }

    private static boolean near(float a, float b) { return Math.abs(a-b) <= 0.00001f; }
}
