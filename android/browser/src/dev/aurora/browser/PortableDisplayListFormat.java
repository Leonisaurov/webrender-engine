package dev.aurora.browser;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** AGDL/1 experimental wire decoder. No Android, JNI, QuickJS, or Canvas dependencies. */
final class PortableDisplayListFormat {
    static final int DEFINE = 1, RELEASE = 2, CLEAR = 3, RECT = 4, FILL = 5, CLIP = 6, SAVE = 7, RESTORE = 8, STROKE = 13;
    private static final int[] ARITY = {2, 2, 4, 6, 0};
    private static final int MAX_BYTES = 1_048_576, MAX_RECORDS = 10_000, MAX_RESOURCES = 1024;
    private static final int MAX_PATH_SEGMENTS = 4096, MAX_TOTAL_SEGMENTS = 16_384, MAX_DEPTH = 128;

    static final class Record {
        final int op;
        private final int[] words;
        Record(int op, int[] words) { this.op = op; this.words = words; }
        int u(int index) { return words[index]; }
        float f(int index) { return Float.intBitsToFloat(words[index]); }
    }
    private static void require(boolean value, String message) {
        if (!value) throw new IllegalArgumentException("AGDL/1: " + message);
    }
    private static void coordinate(double value) {
        require(!Double.isNaN(value) && !Double.isInfinite(value) && Math.abs(value) <= 1_000_000, "coordinate");
    }
    private static void ref(Record record, int generation) {
        require(record.u(0) > 0 && record.u(0) <= MAX_RESOURCES && record.u(1) == generation, "resource generation/id");
    }
    private static void rect(Record record, int at) {
        float x = record.f(at), y = record.f(at + 1), w = record.f(at + 2), h = record.f(at + 3);
        for (int i = 0; i < 10; i++) coordinate(record.f(at + i));
        require(w >= 0 && h >= 0, "negative rectangle");
        float a = record.f(at + 4), b = record.f(at + 5), c = record.f(at + 6),
                d = record.f(at + 7), e = record.f(at + 8), f = record.f(at + 9);
        for (double px : new double[] {x, (double)x + w})
            for (double py : new double[] {y, (double)y + h}) {
                coordinate(a * px + c * py + e); coordinate(b * px + d * py + f);
            }
    }
    /** The caller provides the live document/surface generation and exact target dimensions. */
    static List<Record> decode(byte[] bytes, int generation, int width, int height) {
        return decode(bytes, 0, bytes == null ? 0 : bytes.length, generation, width, height);
    }
    /** Decode an owned subrange without creating an intermediate byte-array copy. */
    static List<Record> decode(byte[] bytes, int offset, int length, int generation, int width, int height) {
        require(generation > 0 && width > 0 && width <= 4096 && height > 0 && height <= 4096
                && (long)width * height <= 8_388_608L, "target");
        require(bytes != null && offset >= 0 && length >= 32 && length <= MAX_BYTES
                && offset <= bytes.length - length && length % 4 == 0, "frame size");
        ByteBuffer b = ByteBuffer.wrap(bytes, offset, length).slice().asReadOnlyBuffer().order(ByteOrder.LITTLE_ENDIAN);
        require(b.getInt() == 0x4c444741 && b.getInt() == 1 && b.getInt() == length / 4, "header");
        int count = b.getInt();
        require(count >= 0 && count <= MAX_RECORDS && b.getInt() == generation
                && b.getInt() == width && b.getInt() == height && b.getInt() == 0, "header target/count");
        List<Record> records = new ArrayList<>();
        Set<Integer> live = new HashSet<>(), seen = new HashSet<>();
        int depth = 0, total = 0;
        for (int index = 0; index < count; index++) {
            require(b.remaining() >= 8, "truncated record");
            int op = b.getInt(), n = b.getInt();
            require(n >= 0 && n <= b.remaining() / 4, "record length");
            // Reject oversized payload before per-record allocation.
            require(n <= 4 + MAX_PATH_SEGMENTS * 7, "record capacity");
            int[] words = new int[n];
            for (int i = 0; i < n; i++) words[i] = b.getInt();
            Record r = new Record(op, words);
            switch (op) {
                case DEFINE:
                    require(n == 3, "define length"); ref(r, generation);
                    require((r.u(2) >>> 24) == 255 && seen.add(r.u(0)), "color/duplicate resource");
                    live.add(r.u(0)); break;
                case RELEASE:
                    require(n == 2, "release length"); ref(r, generation);
                    require(live.remove(r.u(0)), "released/undefined resource"); break;
                case RECT:
                    require(n == 12, "rect length"); ref(r, generation);
                    require(live.contains(r.u(0)), "released/undefined resource"); rect(r, 2); break;
                case CLEAR:
                    require(n == 10, "clear length"); rect(r, 0); break;
                case FILL:
                case CLIP:
                    int at = op == FILL ? 2 : 0;
                    require(n >= at + 2, "path header");
                    if (op == FILL) { ref(r, generation); require(live.contains(r.u(0)), "released/undefined resource"); }
                    int rule = r.u(at), segments = r.u(at + 1);
                    require((rule == 0 || rule == 1) && segments >= 1 && segments <= MAX_PATH_SEGMENTS
                            && n == at + 2 + segments * 7, "path rule/length");
                    total += segments; require(total <= MAX_TOTAL_SEGMENTS, "total path budget");
                    for (int i = 0; i < segments; i++) {
                        int recordOffset = at + 2 + i * 7, verb = r.u(recordOffset);
                        require(verb >= 0 && verb < ARITY.length && (i != 0 || verb == 0), "path verb");
                        for (int j = 0; j < 6; j++) {
                            if (j < ARITY[verb]) coordinate(r.f(recordOffset + 1 + j));
                            else require(r.u(recordOffset + 1 + j) == 0, "reserved path word");
                        }
                    }
                    break;
                case STROKE: {
                    require(n >= 16, "stroke length"); ref(r, generation);
                    require(live.contains(r.u(0)), "released/undefined stroke paint");
                    float strokeWidth = r.f(2), miterLimit = r.f(5), dashOffset = r.f(6);
                    int cap = r.u(3), join = r.u(4), dashCount = r.u(7);
                    require(Float.isFinite(strokeWidth) && strokeWidth > 0 && Float.isFinite(miterLimit) && miterLimit > 0
                            && Float.isFinite(dashOffset) && cap <= 2 && join <= 2 && dashCount <= 256, "stroke state");
                    for (int i = 0; i < dashCount; i++) {
                        float dash = r.f(8 + i); require(Float.isFinite(dash) && dash >= 0, "stroke dash");
                    }
                    int pathAt = 8 + dashCount;
                    int segmentCount = r.u(pathAt);
                    require(segmentCount >= 1 && segmentCount <= MAX_PATH_SEGMENTS
                            && n == 9 + dashCount + segmentCount * 7, "stroke path length");
                    total += segmentCount; require(total <= MAX_TOTAL_SEGMENTS, "total path budget");
                    for (int i = 0; i < segmentCount; i++) {
                        int recordOffset = pathAt + 1 + i * 7, verb = r.u(recordOffset);
                        require(verb >= 0 && verb < ARITY.length && (i != 0 || verb == 0), "stroke path verb");
                        for (int j = 0; j < 6; j++) {
                            if (j < ARITY[verb]) coordinate(r.f(recordOffset + 1 + j));
                            else require(r.u(recordOffset + 1 + j) == 0, "reserved stroke path word");
                        }
                    }
                    break;
                }
                case SAVE: require(n == 0 && ++depth <= MAX_DEPTH, "save depth"); break;
                case RESTORE: require(n == 0 && --depth >= 0, "restore underflow"); break;
                default: throw new IllegalArgumentException("AGDL/1: unknown opcode");
            }
            records.add(r);
        }
        require(!b.hasRemaining() && depth == 0, "trailing data/unbalanced state");
        return Collections.unmodifiableList(records);
    }
}
