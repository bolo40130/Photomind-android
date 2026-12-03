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
