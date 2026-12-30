# Stable Android smoke APK signing

The previous workflow generated a fresh PKCS12 key every run. Android correctly rejects an in-place upgrade signed by a different certificate. The new build uses a persistent **testing-only** certificate when both GitHub Actions secrets are set. It validates the selected certificate for both packaged APKs and includes `signing-identity.txt` in the workflow artifact. Fork and unconfigured builds remain explicitly ephemeral; they are not update-compatible.

The owner must provision the test keystore **once**, from a trusted Linux checkout with `gh` authenticated as a repository maintainer:

```sh
bash scripts/setup-android-smoke-signing.sh
```

The script generates or reuses the local PKCS12/password, writes them only to the owner's private data directory and GitHub Actions Secrets, then sets the requirement variable. It refuses to replace a remote identity if the local key is absent. Back up the local files securely (not Git or chat). The key is not intended for Play Store or production release signing. Keep secret-bearing workflows limited to trusted repository contributors. The first migration from old random-signature APKs may still require a one-time reinstall; back up any important app data first. Subsequent builds using the same certificate support in-place updates.

For local tests, both `AURORA_ANDROID_KEYSTORE_B64` and `AURORA_ANDROID_KEYSTORE_PASSWORD` may be supplied by the owner's secure secret store. Never paste them into a command history or logs. Set `AURORA_ANDROID_REQUIRE_STABLE_SIGNING=1` to fail closed if they are missing.
