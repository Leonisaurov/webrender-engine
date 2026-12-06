# Aurora Browser Android compatibility and security matrix

Status in this document refers to the audited starting commit `94438a6`, not future behavior.

| Capability | Starting status | Evidence / next verification |
| --- | --- | --- |
| HTML parser and custom DOM | Implemented in Aurora core | Existing parser and DOM tests; broaden independent fixtures. |
| CSS cascade and layout | Implemented with documented gaps | Existing feature suites and `COMPATIBILITY.md`; preserve the web baseline. |
| Painting | Implemented through browser Canvas 2D | Not portable to Android yet. Requires a full graphics contract and native parity tests. |
| Text shaping and measurement | Delegated to browser Canvas/DOM metrics | Not portable to Android yet. Compare line wrapping, bidi, fallback and Unicode against independent fixtures. |
| JavaScript | QuickJS compiled to WebAssembly inside browser host | Not runnable as-is in Android native QuickJS. Modules are unsupported and some APIs are stubs. Separate core and guest contexts. |
| HTTP(S) top-level load | Browser-host `fetch` for text documents | No Android backend or browser-level TLS/policy control. No external Android browsing readiness. |
| Page Fetch/XHR | Partial host-fetch bridge | CORS uses browser host origin instead of Aurora document origin; abort suppresses callbacks without aborting I/O. Policy and cancellation tests required. |
| Redirects and URL handling | Browser URL APIs and host fetch | Must move to injected URL/network interfaces and validate redirects and schemes. |
| Cookies and origin storage | No cookie jar or durable per-origin storage observed | Implement isolation before claiming normal browsing or private mode. |
| CSP, SOP, mixed content | No complete enforcement layer observed | Required before enabling untrusted external documents. |
| Form submission/history | Form submit has no navigation; History methods are partial/no-op | Browser Core navigation/history integration required. |
| Android native app | Absent | No Android app source or manifest yet. APKC and Android SDK/JDK/NDK are installed, but no device or emulator is available in this environment. |
| APK / Android instrumentation | No Aurora APK or instrumentation run | A temporary Java packaging smoke APK passed APKC/unzip/manifest checks; it does not exercise Aurora. |
| General-purpose security | Not established | Treat any Android integration as experimental until isolation and policy gates pass. |

## Platform audit inventory

- Portable core: HTML/CSS parsing, Aurora DOM, style computation, layout algorithms, animation state, hit-test logic, and page-facing API code where it does not call host services.
- Host adapters needed: platform clock/frame/timers, URL and origin resolution, HTTP resources, image decode, font registration, text measurement, graphics surfaces, input, persistent storage, and script runtime creation.
- Specialized Android integration: complete Canvas 2D-like graphics capability, text shaping and font loading, an embeddable JS runtime, and a secure networking stack.
- Security implementation still required: request/scheme policy, origin checks, redirects, CORS, CSP, mixed content, cookies/storage isolation, file access controls, and permission mediation.
