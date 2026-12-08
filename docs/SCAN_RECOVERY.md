# Interrupted scan recovery

PhotoMind persists an active scan ID and the number of indexed assets after each MediaLibrary page.

If Android terminates the app or the user cancels a scan, the next manual scan reuses that active scan ID and starts MediaLibrary pagination again from the first page. The opaque MediaLibrary cursor is deliberately not treated as a durable resume token because its validity across process restarts is not guaranteed.

This restart-from-beginning strategy is idempotent:
- Existing asset rows are upserted under the same scan ID.
- SHA-256 and perceptual hashes are preserved when modification time, file size, width, and height are unchanged.
- Hashes are invalidated when those available metadata fields change.
- The previous completed scan ID remains available until the new scan has fully enumerated the library and stale-row reconciliation succeeds.
- Stale rows are never removed for an interrupted scan or a limited-permission scan.
- The active scan marker is cleared in the same SQLite transaction that records the new completed scan ID.

The stored page count is diagnostic progress only. It is reset to zero when a resumed scan restarts at the first page; it is not used to skip pages.

No build, test, workflow, or APK validation is performed during intermediate development.

## Incremental metadata I/O

For each MediaLibrary page, the scanner fetches compact indexed metadata for the page's asset IDs. When modification timestamp and dimensions match, it reuses the stored file size instead of opening a File handle for another metadata stat. New/changed assets and assets with an unknown stored size are checked locally. The MediaLibrary modification timestamp is stored consistently as the change-detection key. This avoids redundant file-stat operations but intentionally does not skip full enumeration: a complete scan still needs to see every accessible asset before stale rows can safely be reconciled.

## Photo hash-stage recovery

After the complete photo enumeration, PhotoMind reconciles stale rows (when the permission and mounted-volume state allow it), writes `pending_photo_hash_scan_id`, promotes the generation to the last completed enumeration, and clears the active scan marker in one SQLite transaction. A process death therefore leaves either the previous generation intact or the new enumeration checkpoint fully committed; it cannot strand the database between stale-row deletion and recovery-marker creation. Each successful SHA-256 digest is saved immediately. On app launch, a pending photo hash generation is resumed before the previous completed generation is displayed.

The pending photo marker is cleared only when no eligible duplicate candidates remain and there are no current-signature hash failures. Unreadable photos are recorded with their media signature and bounded retry delay, while other candidates continue. If Android terminates the app, the next launch resumes the remaining candidate queue without repeating full MediaLibrary enumeration. If the native hash module is unavailable, the marker remains for a later installation that includes it. Database write failures abort recovery rather than being recorded as media-read failures.

## Video hash-stage recovery

Video scanning has a separate index and recovery marker. After all accessible video pages have been enumerated and stale-row reconciliation has completed, PhotoMind persists the completed enumeration's scan ID as `pending_video_hash_scan_id` before hashing begins.

On the next app launch:
- A pending video hash generation is checked before the last completed video generation.
- Only same-file-size candidates without a stored SHA-256 digest are queried and retried.
- Each successful digest is committed immediately, so a process death does not discard already completed hashes.
- The pending marker is removed only after the candidate queue is empty and the generation is promoted to the last completed video scan.
- A per-file read/hash error is recorded separately with the asset ID and its modification time, file size, dimensions, and duration. The scanner continues with other candidates instead of stopping at the first unreadable file.
- Failed assets use a bounded retry delay (1 minute, 5 minutes, 30 minutes, then 6 hours). They are excluded from the active queue until eligible again, so a permanently unreadable file cannot monopolize every launch. The pending generation remains unpromoted while any current, eligible duplicate candidate still has a recorded hash failure.
- A successful retry stores the digest and clears that asset's failure record. A changed media signature no longer matches the old failure record, and a fresh scan generation gets its own failure scope.
- Missing native SHA-256 module or user cancellation leaves the generation unpromoted and the pending marker intact. Database write failures are not mislabeled as media read failures.
- A deliberate fresh scan preserves the older pending marker until the new generation reaches its own checkpoint; this lets startup distinguish an interrupted enumeration from a fully indexed generation.

This recovery covers the hash stage after full video enumeration. If the app is terminated while MediaLibrary pages are still being enumerated, the next manual scan must enumerate the accessible library again from the first page; MediaLibrary cursors are not treated as durable restart tokens.

## Video enumeration rollback

Before a fresh video scan changes any indexed asset rows, the current video index and its completed/pending generation IDs are copied into a local SQLite backup table in one transaction.

The backup is retained while MediaLibrary pages are being enumerated. If enumeration is cancelled, permission is denied, or an index write fails, the hook restores the previous rows and scan-state IDs after in-flight page writes settle. If Android kills the process, startup compares the pending hash generation with the ID captured alongside the backup:
- If the pending ID did not change, enumeration did not reach its durable checkpoint, so the prior index and its scan-state IDs are restored.
- If a new pending ID was written, full enumeration and stale-row reconciliation reached the checkpoint; the new generation is retained and the backup is discarded.

This protects the previously completed results from partial enumeration. It does not make MediaLibrary pagination resumable: an interrupted enumeration is still restarted from the first page when the user starts another scan.
