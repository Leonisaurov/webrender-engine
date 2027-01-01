# Experimental Android signed same-cohort v4→v5 acceptance

This harness is test-only, derived from the already-qualified v4 app-only
migration workflow at c1362669db6661abd71df990844e5e6d2db46f1c
(run53105065057). It has no release signing, private key, backup or
production publication capability. It never installs on the owner's device.
Only a disposable, cold API35 x86_64 hosted AVD is admitted. Both APK ABIs
are inspected, but ARM64 runtime execution is not claimed.

## Trigger (only after exact cumulative source and signed APK are qualified)

Add these three owner-authorized files on the isolated
`test/android-signed-v5-update` branch, in a single commit:

* `qualification/android/aurora-5.apk` — the exact already signed application,
  package dev.aurora.browser, versionCode5/versionName0.1.4; never the
  instrumentation APK, a signing key, or any private backup.
* `qualification/android/update-v2-v5.json` — the exact future schema2 public
  manifest with package, code5, name0.1.4, exact size and lowercase SHA256,
  signerSha256 `58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df`,
  immutable URL https://leonisaurov.github.io/webrender-engine/android/aurora-5.apk.
* `qualification/android/source-v5.json` — strict exact release object checked against `verify-v5-source.py` (includes source/tree, three exact green runs, full Android failed job and artifacts, dedicated retry attempt 1 failed job/artifact, dedicated attempt 2 passed job/artifact, unsigned/signed APK SHA256).
  For this exact candidate, the provenance object also records the original broad Android failure, the successful exact-source dedicated retry attempt 2, and original/signed APK SHA-256. The verifier checks the exact source commit/tree and official API metadata, the actual logs, original early/final APK artifact SHA and member hash, and the retry log artifact. The original failed broad FileReader guest budget is retained and not relabeled as transport; all other required native steps passed. The retry proved the exact same source and tree, not merely a later branch HEAD. All 28 non-signature entries of original and signed archives must be byte-identical. No previous red result is erased.

Only payload-path pushes trigger the workflow; the initial harness-only
checkpoint is not a release or successful update test. Current public v4
must still be the verified 4,757,756-byte APK
`b59e693188cdfa5c9b23a6dd094a6ec58eb4d1dcd7224bd0680e23205a2ea930`.
Previous public legacy v3 schema1 channel remains pinned; do not modify it.

The official SDK verifies both signed APKs, one signer each, exact matching
certificate, package, version code/name, ZIP and ARM64/x86_64 JNI entries.
Both manifest digests and immutable URL/cert fields are checked. The OS
actually installs v4, enables a persistent visible DevTools bubble preference,
force-stops/relaunches v4, uses `adb install -r` with v5 without clearing data,
requires original firstInstallTime and marker retained, then requires Android's
same-signer downgrade rejection and the marker preserved. Native Zen controls,
two real tab titles/new-tab action, and exact original Horizontes Canvas palette
pixels/touch cycling must all pass. No WebView or fake static sample is used.
Real PNGs, XML UI dumps, actual package/cert manifests, feed validation and
physical event logs are retained as evidence with no app bytes in the result.

The candidate update feed is validated offline against the actual signed APK;
we deliberately do **not** intercept the app's HTTPS or publish the candidate
feed to exercise its download/install flow before qualification. Actual updater
acceptance/refusal is covered separately by the already-required exact-source
native AuroraUpdateFixtureTest using actual PackageManager signer, same and
later version, invalid package/cert/hash/URL and downgrade tests. This harness
adds genuine OS installation and data retention proof, not an assertion that
the in-app production online installer has been tested against the future
unpublished feed. After public promotion, independently check both live feeds
and APK bytes and confirm the new channel reports exactly v5.
