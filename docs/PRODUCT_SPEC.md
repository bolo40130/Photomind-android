# PhotoMind — Product Specification

## Goal
A private Android media organizer for finding exact duplicate photos and videos, plus optionally finding visually similar photos that may differ slightly despite looking nearly identical.

## Frozen v1.0 scope

### Photos — exact duplicates
- Read accessible photo metadata and thumbnails locally.
- Find exact duplicates using a cheap file-size/dimensions prefilter followed by local SHA-256 content hashing.
- Show confirmed duplicate groups with previews, file details, and manual selection.
- Allow user-confirmed Android system trash for selected confirmed duplicates only.
- Keep unreadable or unverified candidates clearly separate; never label them as duplicates or allow them to be deleted from the candidate list.

### Photos — visual similarity (manual, secondary workflow)
- Retain perceptual-hash (pHash) based visual similarity detection in v1.0.
- Detect likely visual matches such as recompressed/resized copies, screenshots with small changes, and lightly edited images where byte-level SHA-256 differs.
- Run only when the user explicitly starts visual analysis; do not run during app startup or the default exact-duplicate scan.
- Show visual matches as suggestions with side-by-side comparison and image preview.
- Similarity is not proof of duplication. Never auto-select, auto-delete, or describe a visual-similarity group as confirmed duplicates.
- Keep visual analysis separate from exact-duplicate detection and provide clear progress/cancellation.

### Videos
- Read accessible video metadata and thumbnails locally.
- Find exact duplicate videos using file size as a prefilter followed by local SHA-256 content hashing.
- Show confirmed duplicate groups with thumbnail, filename, duration, resolution, and file size.
- Allow user-confirmed Android system trash for selected confirmed duplicate videos only.
- Keep the video index and scan flow separate from photos so large videos do not interfere with photo browsing.

### Shared requirements
- Chinese-first, clear and restrained gallery-style UI.
- Scan progress, cancellation, incremental reuse of unchanged hashes, and recoverable scan state.
- Local SQLite index; no photo or video uploads and no cloud dependency.
- No automatic deletion. Every removal requires user selection, app confirmation, and Android system confirmation.
- Handle denied/limited permissions, unreadable files, unavailable system trash, and interrupted scans without corrupting the last completed index.

## Explicitly out of scope for v1.0
- AI photo understanding, automatic best-shot selection, blur/quality scoring, or semantic photo classification.
- Complex burst detection as a separate feature.
- Compressed/transcoded video similarity, edited video copies, and matching video segments.
- Cloud backup, accounts, social features, and automatic cleanup.

## Implementation guidance
- Exact duplicate detection is the primary workflow for both media types.
- Metadata is only a prefilter. A matching SHA-256 digest is required before a group is confirmed.
- Visual similarity is an optional manual workflow and must never feed the exact-duplicate deletion flow.
- Photos and videos use distinct database tables, scan IDs, and UI sections.
- Hashing must stream content in bounded buffers; never load full-resolution photos or whole videos into JavaScript memory.
- Keep visual analysis out of startup and default scan paths.

## Acceptance criteria
1. The app scans real accessible photos and videos on Android.
2. Exact duplicate groups are confirmed by SHA-256, not filenames or metadata alone.
3. Manual visual analysis can surface visually close photos even when SHA-256 differs.
4. Visual-similarity groups are clearly labeled as suggestions and cannot be auto-deleted.
5. Users can preview and manually select confirmed exact duplicates; unverified files cannot enter the deletion flow.
6. Android's recoverable system trash is used where supported; no permanent-delete fallback.
7. The app works offline after installation and sends no media to a server.
8. Large libraries and large video files are processed incrementally with bounded memory.
9. Permission denial, partial access, cancellation, unreadable media, and unsupported trash have clear UI states.
10. Final APK is built and verified only at the agreed final integration stage.

## UX principles
- Keep the main experience focused: Scan, Duplicate Photos, Similar Photos, Duplicate Videos, Settings.
- Put confirmed exact duplicates first; visual similarity remains a separate, explicitly started tool.
- Show a short reason for each grouping: “SHA-256 内容一致” or “视觉相似建议（非重复结论）”.
- Preserve original media until the user completes both confirmation steps.
