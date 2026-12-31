package dev.aurora.browser;

import android.net.Uri;

/** Explicit no-script compatibility targets, separate from general browsing. */
final class AuroraCompatibility {
    static final String HOME_URL = "https://html.duckduckgo.com/html";
    static final String SHARED_URL = "https://aurora-search-fixture.invalid/search-compatibility.html";
    static final String SNAPSHOT_URL = "https://aurora-imported-snapshot.invalid/";
    static final String OFFLINE_URL = "https://aurora-scriptless.invalid/";
    static final String EXTRA_LOCAL_FIXTURE = "aurora.localFixture";
    private AuroraCompatibility() {}
    static boolean scriptsDisabled(String address) {
        if (OFFLINE_URL.equals(address) || SHARED_URL.equals(address) || SNAPSHOT_URL.equals(address)) return true;
        if (address == null) return false;
        Uri uri = Uri.parse(address);
        String path = uri.getPath();
        String host = uri.getHost();
        return "https".equalsIgnoreCase(uri.getScheme()) && uri.getUserInfo() == null
            && (uri.getPort() == -1 || uri.getPort() == 443)
            && ("html.duckduckgo.com".equalsIgnoreCase(host) || "duckduckgo.com".equalsIgnoreCase(host))
            && ("/html".equals(path) || "/html/".equals(path));
    }
    static String offlineHtml() {
        StringBuilder html = new StringBuilder("<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><style>body{margin:0;padding:16px;background:#f1f5fa;color:#16304f;font:16px sans-serif}main{max-width:700px;margin:auto}input,button{padding:10px;border:1px solid #486c9a;border-radius:6px;max-width:100%;box-sizing:border-box}section{min-height:68px;border-bottom:1px solid #a3b8ce;padding:8px}</style></head><body><main><h1 style='font-size:16px' id='canary'>SCRIPTLESS_CANARY · Offline HTML compatibility fixture</h1><p>Local synthetic fixture, not DuckDuckGo.</p><form action='https://aurora-scriptless.invalid/' method='get'><input type='search' name='q' placeholder='Search test'><button type='submit'>Search</button></form>");
        for (int i=1;i<=24;i++) html.append("<section>Compatibility result ").append(i).append("</section>");
        return html.append("</main><script>document.getElementById('canary').textContent='SCRIPT_EXECUTED'</script><script type='text/lua'>document:getElementById('canary').textContent='SCRIPT_EXECUTED'</script></body></html>").toString();
    }
}
