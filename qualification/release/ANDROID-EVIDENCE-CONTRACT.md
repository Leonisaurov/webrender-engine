# Android future release evidence contract v2 (review only)

This module is not a fast-path admission or publication workflow. The production
profile registry is empty. The existing full distribution gate remains required.

A future stable migration workflow must use exact checked-out source and signed
predecessor/candidate bytes, retain installation state, physically check the same
six migration UI/result markers, and emit canonical `migration-evidence-v2.json`
from the successful run after checking official SDK signature, package and ABI,
all 28 raw/signed non-signature entries, exact native artifact identity and
source tree. The artifact also includes the actual physical log, first-install
timestamps, downgrade failure, official signer/ABI/badging files, public prior
feed and immutable prior/current feeds and legacy schema 1. The raw native
artifact contains exact APK bytes and SOURCE_SHA. Neither workflow receives the
private distribution signing key.

Before adoption: independently review and pin the stable native, migration and
Core/Graphics/Media workflow IDs, exact workflow and relevant verifier/test
source blobs, and exact required physical steps in a source-only profile update;
the checkout and official Actions metadata must match this profile. Require
successful completed same-repository native/migration/check run and jobs,
non-expired artifacts and SHA-256 bytes; all evidence source checks use the
same exact source revision. A historical release-specific exception is never a
future-profile qualification. The release receipt cannot supply its own trusted
profile.

The final distributor must separately qualify the prior actual public Pages
deployment artifact, require the exact native-only delta and canonical
index/feed, and preserve immutable prior assets including schema 1. If any
step/receipt/artifact is absent, modified, failed or expires, use the existing
full qualification route — never deploy from this verifier alone.

The controlled CI tests only exercise the contract and failure behavior with
synthetic metadata and harmless ZIP bytes. They are not a signed APK or a real
migration qualification. The prior real v12 historical proof passed separately
and was explicitly not fast eligible.
