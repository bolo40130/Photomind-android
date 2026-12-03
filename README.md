# PhotoMind Android

PhotoMind is an Android-first, fully on-device photo organizer focused on finding exact duplicates and visually similar photos while keeping deletion under the user's control.

## Product principles
- **Offline-first:** scan and analyze media locally; no photo uploads or cloud dependency.
- **Review before removal:** never delete automatically. Users inspect groups and choose what to remove.
- **Safe deletion:** request Android media permissions correctly, show a second confirmation, and use Android's recoverable trash flow where supported.
- **Performance-aware:** scan incrementally, process thumbnails where possible, and respect battery, memory, and device temperature.
- **Expandable:** start with exact duplicates, similarity and burst grouping (B scope); add blur, screenshot and quality analysis (C scope) later.

## Current implementation
- Expo SDK 54 / React Native 0.81 / TypeScript app scaffold.
- Chinese-first home, duplicate, similar-photo and settings screens.
- Shared design tokens and gallery-inspired visual system.
- Clear prototype/empty states; demo placeholders are not represented as real scan results.

## Planned v1 capabilities
1. Android photo-library permission and media indexing, including partial access handling.
2. Exact duplicate detection: metadata prefilter followed by a strong content hash.
3. Similar-photo and burst grouping using lightweight perceptual hashes / image features.
4. Browse by date, type and file size.
5. Side-by-side comparison and group-level review.
6. User-selected, confirmed, recoverable deletion.
7. Scan progress, pause/resume, incremental rescans and storage estimates.

## Stack
- React Native + Expo SDK 54 + TypeScript.
- expo-media-library for initial media access integration.
- expo-sqlite for the local metadata index and future scan state.
- expo-image for efficient thumbnail rendering.
- A local Kotlin Expo Module handles downscaled perceptual signatures, EXIF orientation normalization and Android 11+ recoverable trash requests.

## Run locally
1. Run `npm install`.
2. Run `npx expo install --check`.
3. Run `npx expo start`.

For native Android development, run `npx expo prebuild --platform android` followed by `npx expo run:android`. An Android SDK / Java toolchain is required for a local APK build. No installable APK has been produced yet.

## Privacy and safety
- Photos are processed on-device only.
- Similarity is not proof that two photos are interchangeable.
- No automatic deletion. Every removal must be selected by the user and confirmed.
- The app must clearly explain permission denial, partial access and unsupported deletion behavior.

## Development documents
- [Product specification](docs/PRODUCT_SPEC.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Android recoverable trash design](docs/ANDROID_MEDIA_TRASH.md)
- [Perceptual hash implementation](docs/PERCEPTUAL_HASH.md)
- [UI design system](docs/UI_DESIGN.md)


## Current development branch: local library scan
- Added a local media-library hook that requests photo-only access and recognizes Android's limited photo access state.
- Added cursor-based pagination (100 assets per page) to enumerate the accessible photo library without a single oversized media query.
- Added incremental UI updates, scan progress counts and a user-controlled stop action.
- Added a private on-device SQLite index for photo metadata, with indexes for file size/dimensions and capture time; image files themselves are never copied into the database.
- Added metadata-based duplicate candidate buckets using equal file size and pixel dimensions, followed by local SHA-256 file-content hashing to confirm exact matches.
- Added separate result states for confirmed exact duplicates and candidates whose file content could not yet be checked, plus full-screen local previews.
- Hashes are invalidated when modification time, file size, or pixel dimensions change; scan generations keep results scoped to the current accessible photo selection.
- Exact-duplicate SHA-256 runs locally in the Android native module through a 64 KiB buffered content stream, avoiding full-file JavaScript byte-array allocation; interrupted or unreadable files remain pending instead of being marked as duplicates. If the native module is absent, candidates remain unverified.
- Added timestamp-based burst candidate grouping and scan-generation tracking. Burst groups use a conservative same-dimension / short-time-window heuristic and are not presented as visually confirmed matches. A completed full-library scan can prune stale index rows; partial-access scans never purge unseen records.
- The home screen displays real local thumbnail previews from the indexed in-memory scan results.
- Permission denial and read errors are surfaced in the UI.
- Added per-photo review marking across confirmed duplicate, pending candidate, visual-similarity, and burst-candidate groups. Each group uses a horizontal thumbnail strip; the screen shows a selected-count summary, clear-selection action, and a user-triggered system-trash action. Review marks are temporary UI state; the OS trash flow requires a second system confirmation and the app refreshes its index only after an approved result.
- Added an Android-only Kotlin Expo Module that generates a local 64-bit DCT perceptual signature from a downscaled bitmap, plus SQLite read/write helpers for the signature column. Added SQLite signature persistence, an on-demand bounded batch analysis action with stop control, retryable per-photo decode errors, and BK-tree / Hamming-distance representative-centred candidate grouping. Each displayed group is bounded by the representative distance, preventing transitive chains from merging distant photos. Confirmed exact duplicates are excluded from the visual-analysis queue. Perceptual index records are now loaded in 500-row keyset pages using compact ID/time/hash records; full photo metadata is hydrated only for the first 24 reviewable items per displayed group, while the UI shows the full group count. Similarity suggestions are displayed separately from confirmed duplicates. EXIF orientation is normalized from all eight standard orientation values before DCT signature generation. A local Android Expo Module exposes `MediaStore.createTrashRequest()` for explicitly selected image IDs, waits for Expo's `OnActivityResult` lifecycle callback, and reports cancellation separately. The UI requires its own confirmation first and never falls back to permanent deletion; the action is disabled when the native module or Android 11+ support is unavailable. Runtime behavior, URI mapping across OEM devices, and the final prebuild integration remain unverified. Timestamp-based burst candidates are heuristic only. SHA-256 groups are confirmed exact matches; metadata-only groups remain unverified.
- Automated workflow checks are intentionally deferred until the final integration/merge, as requested. Do not trigger GitHub Actions validation during intermediate development.

### Interrupted scan recovery

Active scan IDs and per-page progress are persisted in SQLite. After cancellation or process death, the next manual scan safely restarts pagination from the first page using the same scan ID, preserving hashes for unchanged assets. The previous completed index remains intact until a full enumeration and stale-row reconciliation finish. See [docs/SCAN_RECOVERY.md](docs/SCAN_RECOVERY.md).

### Incremental metadata reads

During each paged enumeration, PhotoMind looks up existing rows for the current page before touching file metadata. If MediaLibrary's modification timestamp and dimensions match the indexed row, the scanner reuses the known file size and skips constructing a File handle for a redundant stat call. New or changed assets (and rows whose file size is still unknown) are statted locally. The stable MediaLibrary modification timestamp is stored consistently for future comparisons. The full MediaLibrary enumeration remains necessary for safe stale-row reconciliation; this optimization reduces repeated file metadata I/O, not the number of assets enumerated.
