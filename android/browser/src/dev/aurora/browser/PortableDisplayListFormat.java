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
    static final int DEFINE = 1, RELEASE = 2, CLEAR = 3, RECT = 4, FILL = 5, CLIP = 6, SAVE = 7, RESTORE = 8,
            SURFACE = 9, IMAGE = 10, STROKE = 13;
    private static final int[] ARITY = {2, 2, 4, 6, 0};
    private static final int MAX_BYTES = 1_048_576, MAX_RECORDS = 10_000, MAX_RESOURCES = 1024;
    private static final int MAX_PATH_SEGMENTS = 4096, MAX_TOTAL_SEGMENTS = 16_384, MAX_DEPTH = 128;

    static final class Record {
        final int op;
        private final int[] words;
        final double[] numbers;
        final List<Record> nested;
        Record(int op, int[] words) { this(op, words, null, null); }
        Record(int op, int[] words, double[] numbers, List<Record> nested) {
            this.op = op; this.words = words; this.numbers = numbers; this.nested = nested;
        }
        int u(int index) { return words[index]; }
        float f(int index) { return (float) (numbers == null ? Float.intBitsToFloat(words[index]) : numbers[index]); }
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
        require(b.getInt() == 0x4c444741, "header magic");
        int version = b.getInt();
        if (version == 2) return decodeV2(bytes, offset, length, generation, width, height);
        require(version == 1 && b.getInt() == length / 4, "header/version/length");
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

    /** Bounded AGDL/2 reader for the nested image surfaces used by the real paint planner. */
    private static List<Record> decodeV2(byte[] bytes, int offset, int length, int generation, int width, int height) {
        ByteBuffer b = ByteBuffer.wrap(bytes, offset, length).slice().asReadOnlyBuffer().order(ByteOrder.LITTLE_ENDIAN);
        int[] budgets = {0, 0, 0, 0}; // records, segments, surfaces, pixels
        return decodeV2Frame(b, b.limit(), generation, width, height, 0, budgets).records;
    }

    private static final class DecodedFrame {
        final List<Record> records;
        final int end;
        DecodedFrame(List<Record> records, int end) { this.records = records; this.end = end; }
    }

    private static DecodedFrame decodeV2Frame(ByteBuffer b, int enclosingEnd, int generation,
                                               int width, int height, int depth, int[] budgets) {
        require(depth <= 8 && width > 0 && width <= 4096 && height > 0 && height <= 4096
                && (long) width * height <= 8_388_608L, "surface target");
        require(b.position() <= enclosingEnd - 32, "truncated nested frame header");
        int start = b.position();
        require(b.getInt() == 0x4c444741 && b.getInt() == 2, "nested frame magic/version");
        int frameWords = b.getInt(), count = b.getInt();
        require(frameWords >= 8 && frameWords <= 1_048_576 / 4 && count >= 0 && count <= MAX_RECORDS,
                "nested frame size/count");
        int frameEnd = start + frameWords * 4;
        require(frameEnd <= enclosingEnd && b.getInt() == generation && b.getInt() == width
                && b.getInt() == height && b.getInt() == 0, "nested frame target/header");
        budgets[0] += count; budgets[2]++; budgets[3] += width * height;
        require(budgets[0] <= MAX_RECORDS && budgets[2] <= 256 && budgets[3] <= 8_388_608,
                "aggregate nested frame budget");
        List<Record> records = new ArrayList<>(count);
        Set<Integer> live = new HashSet<>(), seen = new HashSet<>();
        java.util.Map<Integer, int[]> liveSurfaces = new java.util.HashMap<>();
        int stack = 0;
        for (int index = 0; index < count; index++) {
            require(b.position() <= frameEnd - 8, "truncated nested record");
            int op = b.getInt(), words = b.getInt();
            require(words >= 0 && words <= (frameEnd - b.position()) / 4, "nested record length");
            int recordEnd = b.position() + words * 4;
            int[] raw = new int[words];
            for (int i = 0; i < words; i++) raw[i] = b.getInt();
            double[] nums = new double[words];
            boolean hasNumbers = false;
            List<Record> child = null;
            Record r;
            switch (op) {
                case DEFINE:
                    require(words == 3 && raw[0] > 0 && raw[0] <= MAX_RESOURCES && raw[1] == generation
                            && (raw[2] >>> 24) == 255 && seen.add(raw[0]), "nested define");
                    live.add(raw[0]); break;
                case RELEASE:
                    require(words == 2 && raw[0] > 0 && raw[0] <= MAX_RESOURCES && raw[1] == generation
                            && live.remove(raw[0]), "nested release"); break;
                case CLEAR:
                    require(words == 20, "nested clear length");
                    for (int i = 0; i < words; i += 2) nums[i] = readDouble(raw[i], raw[i + 1]);
                    hasNumbers = true; validateNumbers(nums, 0, 20, 2); break;
                case RECT:
                    require(words == 22 && raw[0] > 0 && raw[0] <= MAX_RESOURCES && raw[1] == generation
                            && live.contains(raw[0]), "nested rect resource/length");
                    for (int i = 2; i < words; i += 2) nums[i] = readDouble(raw[i], raw[i + 1]);
                    hasNumbers = true; validateNumbers(nums, 2, 22, 4); break;
                case FILL: case CLIP: {
                    int at = op == FILL ? 2 : 0;
                    require(words >= at + 2 && (op != FILL || raw[0] > 0 && raw[0] <= MAX_RESOURCES
                            && raw[1] == generation && live.contains(raw[0])), "nested path resource/header");
                    int rule = raw[at], segments = raw[at + 1];
                    require((rule == 0 || rule == 1) && segments > 0 && segments <= MAX_PATH_SEGMENTS
                            && words == at + 2 + segments * 13, "nested path length");
                    budgets[1] += segments; require(budgets[1] <= MAX_TOTAL_SEGMENTS, "nested path budget");
                    for (int i = at + 2; i < words; i += 13) {
                        require(raw[i] >= 0 && raw[i] < ARITY.length, "nested path verb");
                        for (int j = 0; j < 6; j++) {
                            double value = readDouble(raw[i + 1 + j * 2], raw[i + 2 + j * 2]);
                            nums[i + 1 + j * 2] = value;
                            if (j < ARITY[raw[i]]) coordinate(value);
                            else require(value == 0, "nested path reserved coordinate");
                        }
                    }
                    hasNumbers = true;
                    break;
                }
                case STROKE: {
                    require(words >= 25 && raw[0] > 0 && raw[0] <= MAX_RESOURCES && raw[1] == generation
                            && live.contains(raw[0]), "nested stroke resource/header");
                    double strokeWidth = readDouble(raw[2], raw[3]), miterLimit = readDouble(raw[6], raw[7]);
                    double dashOffset = readDouble(raw[8], raw[9]); int dashCount = raw[10];
                    require(strokeWidth > 0 && miterLimit > 0 && raw[4] >= 0 && raw[4] <= 2
                            && raw[5] >= 0 && raw[5] <= 2 && dashCount >= 0 && dashCount <= 256,
                            "nested stroke state");
                    int pathAt = 11 + dashCount * 2;
                    require(pathAt < words, "nested stroke path missing");
                    for (int i = 0; i < dashCount; i++) require(readDouble(raw[11 + i * 2], raw[12 + i * 2]) >= 0,
                            "nested stroke dash");
                    int segments = raw[pathAt];
                    require(segments >= 1 && segments <= MAX_PATH_SEGMENTS && words == pathAt + 1 + segments * 13,
                            "nested stroke path length");
                    budgets[1] += segments; require(budgets[1] <= MAX_TOTAL_SEGMENTS, "nested stroke path budget");
                    for (int i = 0; i < segments; i++) {
                        int p = pathAt + 1 + i * 13, verb = raw[p];
                        require(verb >= 0 && verb < ARITY.length && (i != 0 || verb == 0), "nested stroke verb");
                        for (int j = 0; j < 6; j++) {
                            double value = readDouble(raw[p + 1 + j * 2], raw[p + 2 + j * 2]);
                            if (j < ARITY[verb]) coordinate(value); else require(value == 0, "nested stroke reserved coordinate");
                            nums[p + 1 + j * 2] = value;
                        }
                    }
                    nums[2] = strokeWidth; nums[6] = miterLimit; nums[8] = dashOffset;
                    hasNumbers = true; break;
                }
                case SAVE: require(words == 0 && ++stack <= MAX_DEPTH, "nested save"); break;
                case RESTORE: require(words == 0 && --stack >= 0, "nested restore"); break;
                case SURFACE: { // Surface resource followed by its complete nested AGDL/2 frame.
                    require(words >= 12 && raw[0] > 0 && raw[0] <= MAX_RESOURCES && raw[1] == generation
                            && seen.add(raw[0]), "nested surface resource");
                    int childWidth = raw[2], childHeight = raw[3];
                    ByteBuffer nestedBytes = ByteBuffer.allocate((recordEnd - (b.position() - words * 4 + 16)));
                    // The child bytes are copied only inside the bounded parser representation, not transport.
                    int childStart = b.position() - words * 4 + 16;
                    int childLength = recordEnd - childStart;
                    require(childLength >= 32, "nested surface frame missing");
                    ByteBuffer source = b.duplicate(); source.position(childStart); source.limit(recordEnd);
                    nestedBytes.put(source).flip();
                    DecodedFrame decoded = decodeV2Frame(nestedBytes.order(ByteOrder.LITTLE_ENDIAN), childLength,
                            generation, childWidth, childHeight, depth + 1, budgets);
                    require(decoded.end == childLength, "nested surface trailing bytes");
                    child = decoded.records; live.add(raw[0]); liveSurfaces.put(raw[0], new int[] {childWidth, childHeight});
                    hasNumbers = true; nums[0] = childWidth; nums[1] = childHeight;
                    break;
                }
                case IMAGE: {
                    require(words == 34, "nested image length");
                    require(raw[0] > 0 && raw[0] <= MAX_RESOURCES && raw[1] == generation
                            && live.contains(raw[0]) && liveSurfaces.containsKey(raw[0]), "nested image surface reference");
                    for (int i = 2; i < 32; i += 2) nums[i] = readDouble(raw[i], raw[i + 1]);
                    hasNumbers = true;
                    for (int i = 2; i < 32; i += 2) coordinate(nums[i]);
                    require(raw[32] == 0 || raw[32] == 1, "nested image smoothing");
                    require(raw[33] >= 0 && raw[33] <= 2, "nested image quality");
                    int[] dimensions = liveSurfaces.get(raw[0]);
                    require(nums[2] >= 0 && nums[4] >= 0 && nums[6] > 0 && nums[8] > 0
                            && nums[2] + nums[6] <= dimensions[0] && nums[4] + nums[8] <= dimensions[1]
                            && nums[14] > 0 && nums[16] > 0 && nums[30] >= 0 && nums[30] <= 1,
                            "nested image geometry/alpha");
                    break;
                }
                default: throw new IllegalArgumentException("AGDL/2: unsupported opcode " + op);
            }
            if (op == RELEASE) liveSurfaces.remove(raw[0]);
            r = normalizeV2Record(op, raw, nums, hasNumbers, child);
            records.add(r);
            require(b.position() == recordEnd, "nested record cursor");
        }
        require(b.position() == frameEnd && stack == 0 && live.isEmpty(), "nested frame trailer/resources");
        return new DecodedFrame(Collections.unmodifiableList(records), frameEnd);
    }

    private static double readDouble(int low, int high) {
        double value = Double.longBitsToDouble((Integer.toUnsignedLong(high) << 32) | Integer.toUnsignedLong(low));
        coordinate(value); return value;
    }
    private static Record normalizeV2Record(int op, int[] raw, double[] values, boolean hasNumbers, List<Record> nested) {
        if (!hasNumbers) return new Record(op, raw);
        if (op == SURFACE) return new Record(op, new int[] {raw[0], raw[1], raw[2], raw[3]}, null, nested);
        if (op == CLEAR) {
            int[] out = new int[10]; for (int i = 0; i < 10; i++) out[i] = Float.floatToIntBits((float) values[i * 2]);
            return new Record(op, out);
        }
        if (op == RECT) {
            int[] out = new int[12]; out[0] = raw[0]; out[1] = raw[1];
            for (int i = 0; i < 10; i++) out[i + 2] = Float.floatToIntBits((float) values[i * 2 + 2]);
            return new Record(op, out);
        }
        if (op == FILL || op == CLIP) {
            int at = op == FILL ? 2 : 0, count = raw[at + 1];
            int[] out = new int[(op == FILL ? 2 : 0) + 2 + count * 7];
            int dest = 0;
            if (op == FILL) { out[dest++] = raw[0]; out[dest++] = raw[1]; }
            out[dest++] = raw[at]; out[dest++] = count;
            int source = at + 2;
            for (int i = 0; i < count; i++) {
                out[dest++] = raw[source++];
                for (int j = 0; j < 6; j++) { out[dest++] = Float.floatToIntBits((float) values[source]); source += 2; }
            }
            return new Record(op, out);
        }
        if (op == STROKE) {
            int dashCount = raw[10], sourcePath = 11 + dashCount * 2, segments = raw[sourcePath];
            int[] out = new int[9 + dashCount + segments * 7];
            out[0] = raw[0]; out[1] = raw[1]; out[2] = Float.floatToIntBits((float) values[2]);
            out[3] = raw[4]; out[4] = raw[5]; out[5] = Float.floatToIntBits((float) values[6]);
            out[6] = Float.floatToIntBits((float) values[8]); out[7] = dashCount;
            int dest = 8;
            for (int i = 0; i < dashCount; i++) { out[dest++] = Float.floatToIntBits((float) readDouble(raw[11 + i * 2], raw[12 + i * 2])); }
            out[dest++] = segments;
            for (int i = 0; i < segments; i++) {
                int source = sourcePath + 1 + i * 13; out[dest++] = raw[source++];
                for (int j = 0; j < 6; j++) { out[dest++] = Float.floatToIntBits((float) values[source]); source += 2; }
            }
            return new Record(op, out);
        }
        if (op == IMAGE) {
            int[] out = new int[19]; out[0] = raw[0]; out[1] = raw[1];
            int dest = 2;
            for (int i = 2; i < 32; i += 2) out[dest++] = Float.floatToIntBits((float) values[i]);
            out[17] = raw[32]; out[18] = raw[33];
            return new Record(op, out);
        }
        return new Record(op, raw);
    }
    private static void validateNumbers(double[] values, int start, int end, int stride) {
        for (int i = start; i < end; i += 2) coordinate(values[i]);
        require(values[start + 4] >= 0 && values[start + 6] >= 0, "nested rectangle size");
    }
}
