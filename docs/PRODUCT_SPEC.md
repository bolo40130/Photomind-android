# PhotoMind — Product Specification

## Goal
A private Android media organizer for the two everyday jobs that matter most: finding byte-for-byte duplicate photos and videos, then letting the user review and safely remove selected copies.

## Frozen v1.0 scope

### Photos
- Read accessible photo metadata and thumbnails locally.
- Find exact duplicates using a cheap file-size/dimensions prefilter followed by local SHA-256 content hashing.
- Show confirmed duplicate groups with previews, file details, and manual selection.
- Allow user-confirmed Android system trash for selected confirmed duplicates only.
- Keep unreadable or unverified candidates clearly separate; never label them as duplicates or allow them to be deleted from the candidate list.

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
- Visual similarity detection using perceptual hashes or AI.
- Automatic best-shot selection, blur/quality scoring, or semantic photo understanding.
- Complex burst detection; at most a simple capture-time grouping may be added later if it does not delay exact duplicate delivery.
- Compressed/transcoded video similarity, edited copies, and matching video segments.
- Cloud backup, accounts, social features, and automatic cleanup.

## Implementation guidance
- Exact duplicate detection is the primary product workflow for both media types.
- Metadata is only a prefilter. A matching SHA-256 digest is required before a group is confirmed.
- Photos and videos use distinct database tables, scan IDs, and UI sections.
- Hashing must stream content in bounded buffers; never load full-resolution photos or whole videos into JavaScript memory.
- Keep any existing perceptual-hash prototype dormant and outside the v1.0 acceptance criteria. It must not add startup work, scan time, or UI complexity.

## Acceptance criteria
1. The app scans real accessible photos and videos on Android.
2. Exact duplicate groups are confirmed by SHA-256, not filenames or metadata alone.
3. Users can preview and manually select copies; unverified files cannot enter the deletion flow.
4. Android's recoverable system trash is used where supported; no permanent-delete fallback.
5. The app works offline after installation and sends no media to a server.
6. Large libraries and large video files are processed incrementally with bounded memory.
7. Permission denial, partial access, cancellation, unreadable media, and unsupported trash have clear UI states.
8. Final APK is built and verified only at the agreed final integration stage.

## UX principles
- Keep the main experience focused: Scan, Photos, Videos, Settings.
- Put confirmed duplicates first; do not make users understand perceptual hashes or AI confidence scores.
- Show a short reason for each grouping: “SHA-256 内容一致”.
- Preserve original media until the user completes both confirmation steps.
