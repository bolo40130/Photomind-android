# PhotoMind — Product Specification

## Goal
A private Android photo organizer that scans the device photo library locally, groups exact duplicates and visually similar images, and lets the user decide what to delete.

## In scope for v1 (B)
- Request only the Android photo/media permissions required by the OS version.
- Read media metadata and thumbnails locally.
- Detect exact duplicates. Use size and metadata as a prefilter, then a strong content hash to confirm equality. Current implementation first creates metadata candidates, then hashes candidate file contents locally with SHA-256 before marking an exact duplicate group as confirmed.
- Detect visually similar images with a tunable perceptual-hash / lightweight-feature pipeline. The Android-native DCT signature generator is integrated with SQLite persistence, user-triggered bounded analysis, cancellation, per-photo error tracking/retry, and reviewable Hamming-distance candidate groups. EXIF orientation normalization is now implemented in the native image pipeline; real-device validation and threshold tuning remain open.
- Group burst-like sequences using capture timestamps and visual similarity.
- Categorize results by date, media type, and file size.
- Display duplicate/similarity groups with previews and side-by-side comparison.
- Allow manual selection, clear selection counts, and a second confirmation before deletion. Per-photo review marking is implemented across all thumbnails in duplicate, pending-candidate, visual-similarity and burst-candidate groups. A selected-photo action now calls Android's recoverable trash request, after app-level confirmation and the system confirmation prompt. It does not fall back to permanent deletion.
- Prefer Android's recoverable deletion/trash APIs where supported; handle permission/OS limitations transparently.
- Show scan progress, pause/resume where practical, and estimated storage savings.

## Implementation notes
- Photo metadata is indexed in a local SQLite database. A full-permission completed scan can remove stale index entries; limited-photo-access scans must preserve records for media that may simply be outside the granted selection.
- Equal file size and pixel dimensions are candidate filters only. Candidate file bytes are read locally with Expo FileSystem and hashed with Expo Crypto SHA-256; only matching SHA-256 values are confirmed as exact duplicates.
- Hashes are invalidated when indexed file metadata changes. Candidate and confirmed groups are scoped to the latest completed scan so a partial-access selection does not accidentally mix unseen older assets.
- A local Android Kotlin module computes a downscaled grayscale DCT perceptual signature after applying EXIF orientation; the scanner persists signatures in SQLite and builds similarity candidate groups.
- The current burst screen uses same-dimension photos captured within a short time window as candidates only. Perceptual image comparison is a separate signal; time proximity alone is not proof of visual similarity.

## Later scope (C)
- Blur / sharpness scoring.
- Screenshot classification.
- Low-resolution and exposure-quality signals.
- Optional review suggestions, always separated from duplicate certainty and never auto-deleting.

## Non-goals
- No cloud upload or server-side image analysis.
- No automatic deletion.
- No account requirement.
- No claim that perceptually similar photos are identical.

## UX principles
- Chinese-first interface, with clear terminology and optional English localization.
- Calm, modern gallery-inspired visual design with professional scan and storage dashboards.
- Separate categories for exact duplicates, similar photos, and burst groups.
- Show why items were grouped and distinguish confirmed duplicates from similarity suggestions.
- Keep original files untouched until the user confirms an OS-supported deletion action.

## Acceptance criteria
1. The app can scan a real Android photo library after permission is granted.
2. Exact duplicate groups are reproducible and do not rely on filename alone.
3. Similarity groups are reviewable and adjustable; false positives can be rejected.
4. No media is removed without explicit user selection and confirmation.
5. The app works offline after installation.
6. Scanning is incremental and does not require loading all full-resolution images into memory.
7. Permission denial, partial photo access, unsupported deletion, and low-storage conditions have clear UI states.


## Review experience

- Visual similarity candidate groups provide a side-by-side preview of the first two photos, including filename, dimensions, and file size, so users can make a human decision before selecting anything for system trash.
- Similarity suggestions remain distinct from exact-duplicate confirmation. Perceptual distance is not a quality score and never authorizes automatic deletion.
- After the Android system confirms a trash request, only the confirmed asset IDs are removed from the local SQLite index; cancelled or failed requests leave the index unchanged.
