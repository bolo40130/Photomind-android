# PhotoMind — Initial Architecture

## Proposed layers

- **Presentation:** React Native screens, navigation, reusable components, Chinese-first strings.
- **Media access:** Android media-library adapter; permission and deletion behavior isolated behind an interface.
- **Indexing:** incremental scan coordinator; persist media IDs, dimensions, timestamps, size, and derived hashes.
- **Detection:** exact-content hashing first; perceptual similarity as a separate confidence-scored pass.
- **Review:** groups and candidate decisions; user actions are explicit and auditable in local state. The duplicate and burst-candidate screens have temporary per-photo review marks across each group's horizontally browsable thumbnails, with a count and clear action; this is not deletion consent and is not persisted.
- **Storage:** local database for scan index and preferences; never store copies of user photos.

## Detection pipeline

1. Enumerate accessible image assets and metadata.
2. Exclude unsupported / unavailable assets and report partial access.
3. Group candidates by file size and pixel dimensions; these buckets are not proof of equality.
4. Compute local SHA-256 content hashes for metadata candidates and confirm only matching digests.
5. Generate lightweight perceptual signatures with the Android-only Kotlin `PhotoFeatures` module (32 × 32 grayscale downscale + 8 × 8 low-frequency DCT).
6. Build similarity groups with conservative thresholds.
7. Present groups for human review; do not infer deletion consent.

## Performance constraints

- Use thumbnails or downscaled buffers for similarity work.
- Process in bounded batches.
- Yield to UI and support cancellation.
- Avoid decoding full-resolution images for every asset.
- Persist progress and hashes to avoid rescanning unchanged media.
- Consider charging / thermal state for long scans.

## Perceptual signatures

- A local Kotlin Expo Module computes a 64-bit DCT perceptual signature from an image URI without uploading or modifying the source image. It reads EXIF orientation and applies the corresponding transform before hashing.
- SQLite stores signatures and exposes bounded pending batches. Users explicitly start the analysis; the hook processes one photo per native call, persists each result, supports cancellation, and builds candidate groups with a BK-tree / Hamming-distance threshold.
- See [perceptual hash implementation](PERCEPTUAL_HASH.md).

## Android media removal

- Implemented in code: a local Kotlin Expo Module resolves only explicitly selected MediaStore image IDs, calls `MediaStore.createTrashRequest()`, and reports success only after the system consent result. The UI asks for confirmation before opening the Android prompt and rescans only after approval. Runtime verification remains deferred.
- Older Android versions require a recoverable permission flow where supported; otherwise the action stays unavailable rather than falling back to permanent deletion.
- See [Android recoverable trash design](ANDROID_MEDIA_TRASH.md).

## Technical validation gates

Before choosing Expo managed or prebuild/bare:
- Verify Android media permission behavior across supported Android versions.
- Verify access to stable media identifiers and content URIs.
- Verify recoverable deletion / trash support and user-consent flow.
- Benchmark hashing and perceptual comparison on a large library.
- Confirm required native modules and EAS APK build configuration.

## Key risks

- Android scoped-storage and partial-photo-access differences.
- Similarity false positives.
- OEM-specific gallery and deletion behavior.
- Long scans affecting battery and thermal performance.
