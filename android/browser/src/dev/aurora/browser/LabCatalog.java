package dev.aurora.browser;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONException;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/** Immutable data generated directly from the pinned Pages example catalog. */
final class LabCatalog {
    static final String PAGES_BASE = "https://leonisaurov.github.io/webrender-engine/";
    static final int MAX_EDITOR_CHARS = 100_000;
    static final int MAX_DOCUMENT_CHARS = 250_000;
    final String sourceCommit;
    final List<Example> examples;
    final List<Demo> demos;

    static final class Example {
        final String id, label, html, css, lua, notice;
        Example(String id, String label, String html, String css, String lua) {
            this(id,label,html,css,lua,"");
        }
        Example(String id, String label, String html, String css, String lua, String notice) {
            this.id = id; this.label = label; this.html = html; this.css = css; this.lua = lua; this.notice = notice;
        }
        @Override public String toString() { return notice.isEmpty()?label:label+" (API pendiente)"; }
    }
    static final class Demo {
        final String label, path, notice;
        Demo(String label, String path) { this(label,path,""); }
        Demo(String label, String path, String notice) { this.label = label; this.path = path; this.notice = notice; }
        @Override public String toString() { return label; }
    }

    private LabCatalog(String sourceCommit, List<Example> examples, List<Demo> demos) {
        this.sourceCommit = sourceCommit;
        this.examples = Collections.unmodifiableList(examples);
        this.demos = Collections.unmodifiableList(demos);
    }

    static LabCatalog read(Context context) throws IOException, JSONException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (InputStream stream = context.getAssets().open("aurora-lab-catalog.json")) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = stream.read(buffer)) != -1) {
                if (bytes.size() + count > 2 * 1024 * 1024)
                    throw new IOException("Catalog exceeds size limit");
                bytes.write(buffer, 0, count);
            }
        }
        JSONObject json = new JSONObject(new String(bytes.toByteArray(), StandardCharsets.UTF_8));
        String commit = json.getString("sourceCommit");
        if (json.getInt("schema") != 1 || !commit.matches("[a-f0-9]{40}"))
            throw new IOException("Invalid catalog version");
        ArrayList<Example> examples = new ArrayList<>();
        JSONArray sourceExamples = json.getJSONArray("examples");
        for (int i = 0; i < sourceExamples.length(); i++) {
            JSONObject item = sourceExamples.getJSONObject(i);
            String id = item.getString("id");
            if (!id.matches("[A-Za-z][A-Za-z0-9_-]{0,63}"))
                throw new IOException("Invalid example ID");
            for (Example old : examples) if (old.id.equals(id)) throw new IOException("Duplicate example ID");
            String html = item.getString("html"), css = item.getString("css"), lua = item.getString("lua");
            validateSize(html, css, lua);
            String notice = item.optString("notice","");
            if (notice.length() > 240) throw new IOException("Invalid example notice");
            examples.add(new Example(id, item.getString("label"), html, css, lua, notice));
        }
        if (examples.isEmpty()) throw new IOException("No Lua examples in catalog");
        ArrayList<Demo> demos = new ArrayList<>();
        JSONArray sourceDemos = json.getJSONArray("demos");
        for (int i = 0; i < sourceDemos.length(); i++) {
            JSONObject item = sourceDemos.getJSONObject(i);
            String path = item.getString("path");
            if (!path.matches("target(?:-sites)?/[A-Za-z0-9._/-]+\\.html?") || path.contains(".."))
                throw new IOException("Invalid comparison demo path");
            for (Demo old : demos) if (old.path.equals(path)) throw new IOException("Duplicate comparison path");
            String notice = item.optString("notice", "");
            if (notice.length() > 240) throw new IOException("Invalid comparison notice");
            demos.add(new Demo(item.getString("label"), path, notice));
        }
        if (demos.isEmpty()) throw new IOException("No comparison examples in catalog");
        return new LabCatalog(commit, examples, demos);
    }

    private static void validateSize(String html, String css, String lua) {
        if (html.length() > MAX_EDITOR_CHARS || css.length() > MAX_EDITOR_CHARS ||
                lua.length() > MAX_EDITOR_CHARS || html.length() + css.length() + lua.length() > MAX_DOCUMENT_CHARS)
            throw new IllegalArgumentException("El documento excede el límite del laboratorio.");
    }

    static String compose(String html, String css, String lua) {
        validateSize(html, css, lua);
        if (css.toLowerCase(Locale.ROOT).matches("(?s).*?</style\\b.*") ||
                lua.toLowerCase(Locale.ROOT).matches("(?s).*?</script\\b.*"))
            throw new IllegalArgumentException("No incluyas etiquetas de cierre </style> o </script> en CSS/Lua.");
        String style = "<style>\n" + css + "\n</style>";
        String script = "<script type=\"text/lua\">\n" + lua + "\n</script>";
        if (html.matches("(?is)^\\s*(?:<!doctype\\s+html|<html\\b).*")) {
            String lower = html.toLowerCase(Locale.ROOT);
            int headEnd = lower.lastIndexOf("</head>"), bodyEnd = lower.lastIndexOf("</body>");
            if (headEnd < 0 || bodyEnd < headEnd)
                throw new IllegalArgumentException("El documento HTML completo debe incluir head y body.");
            return html.substring(0, headEnd) + style + html.substring(headEnd, bodyEnd)
                    + script + html.substring(bodyEnd);
        }
        return "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" + style
                + "</head><body>\n" + html + "\n" + script + "</body></html>";
    }
}
