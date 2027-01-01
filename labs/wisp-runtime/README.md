# Aurora WISP isolated runtime lab

This is **not** the public Pages demo, not an expansion of production APIs and not a browser security-complete mode. The existing QuickJS and Lua engines already implement DOM operations, classic scripts, events, timers and selected APIs; this lab enables those engines on one explicitly approved remote document reload. A different or redirected URL receives no approval. The production preview keeps its narrower mode.

## Run on your own machine

Requirements: Node 22+, Bun, Go 1.24+, Python 3.11+, existing Chrome or Chromium. From this branch:

    bun install --frozen-lockfile
    node scripts/build-wisp-runtime-lab.mjs
    python3 scripts/serve-wisp-runtime-lab.py

The server exclusively binds 127.0.0.1:8801 and fails if that port is already used. It serves only the generated lab directory; it never reads project data or provides a proxy. Start an **empty, dedicated browser profile**, e.g. on Linux:

    chromium --user-data-dir="$(mktemp -d)" http://127.0.0.1:8801/

Do not open the lab in your normal browsing profile. Do not sign in, enter passwords or sensitive data; browser storage is still the existing engine's virtual-origin persistent storage **within this separate profile**. Delete the temporary profile after all lab browser windows have closed. The relay must already allow exactly `http://127.0.0.1:8801` as WebSocket Origin; never forge the Origin or disable TLS. The default is the owner-configured WSS relay; override with `--relay wss://your-authorized-relay.example.net/wisp-general/` if that server independently authorizes the local Origin.

1. Enter exact allowed DNS names, or explicitly choose public-host mode using a relay that enforces public destination addresses; consent to transport.
2. Load the desired HTTPS document static.
3. Check the separate scripting consent for the exact loaded URL, then click Authorize and reload.

The lab creates a fresh RenderEngine on each navigation. HTML/static resources use the existing WISP transport. Classic external scripts are fetched only from the approved final HTTPS origin, through its existing same-origin script loader; no new network API. Direct remote guest connections, guest Fetch/XHR and external modules are not supported here. Browser CSP on this isolated host restricts direct connections to its own clean static assets and the configured WSS relay, and blocks remote native media/images; admitted WISP resources still render. Pages with CSP, module declarations, integrity or nomodule refuse experimental execution rather than ignore those policies. The engine's existing script ordering/limits and incomplete APIs still apply. This is not a promise that Google or modern DuckDuckGo will work; test only pages you are allowed to access, with no challenge or anti-bot bypass.

No public Pages or peer-plan build uses these files. The controlled WSS/TLS test is separate, with a temporary CA (never production).
