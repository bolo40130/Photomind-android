# PhotoMind — Architecture

## Product boundary
v1.0 is a local duplicate organizer for photos and videos, with an optional manually invoked visual-similarity workflow for photos. Keep similarity out of startup and default exact-duplicate scans.

## Layers
- **Presentation:** React Native screens for Home, Duplicate Photos, Similar Photos, Duplicate Videos, and Settings.
- **Media access:** Expo MediaLibrary for permission-aware, paginated enumeration of photos and videos.
- **Indexing:** separate SQLite tables and scan state for photos and videos; perceptual hashes remain photo-only.
- **Detection:** metadata prefilter, then native streaming SHA-256 for exact duplicates; native pHash for optional visual similarity.
- **Review:** exact duplicate groups and visual-similarity suggestions are distinct review flows. Only confirmed exact duplicate groups may enter the exact-duplicate deletion flow.
- **Storage:** local SQLite metadata and hashes; never copy media files into the database.
- **Schema compatibility:** initialize the local database with explicit column migrations for both media tables and their hash-failure queues; deduplicate legacy retry rows before enforcing unique `(scan_id, asset_id)` indexes; create query indexes only after the required columns exist, then record schema generation 2 with SQLite `user_version`. If opening or migrating the database fails, discard the rejected initialization promise so a later database call can retry rather than inheriting a permanently cached failure.

## Scan pipelines

### Exact duplicate photos
1. Enumerate accessible photo assets in bounded pages.
2. Persist metadata and reuse hashes for unchanged assets.
3. Bucket by file size and dimensions to avoid hashing unrelated files.
4. Stream SHA-256 locally for each eligible candidate.
5. Display groups only when at least two assets have matching digests.

### Optional visual similarity photos
1. Start only from an explicit user action.
2. Reuse existing pHash values for unchanged assets; compute missing hashes locally.
3. Group images by perceptual distance and show results as suggestions.
4. Provide preview and side-by-side comparison.
5. Never infer byte equality from pHash and never pass pHash groups into the confirmed exact-duplicate trash workflow.

### Exact duplicate videos
1. Enumerate accessible video assets in bounded pages.
2. Persist duration, dimensions, file size, URI, and modification metadata in a separate video table.
3. Bucket by file size before hashing.
4. Stream SHA-256 locally; never read an entire video into JS memory.
5. Display groups only when at least two assets have matching digests.

## Safety
- Candidate metadata matches are not confirmed duplicates.
- Visual similarity is a hint, not proof; do not auto-select or auto-delete similar images.
- No automatic deletion and no deletion from unverified candidate groups.
- Use Android recoverable trash requests for explicitly selected exact duplicates, with a second system confirmation.
- Do not silently fall back to permanent deletion.
- Photos and videos need explicit media-type-aware trash handling to prevent cross-type ID mistakes.

## Performance and recovery
- Paginate MediaLibrary enumeration.
- Stream file hashing with bounded native buffers.
- Persist completed hashes and scan checkpoints.
- Reuse hashes only when modification metadata and size are unchanged.
- Keep the last completed index until a new full scan has completed successfully.
- Cancellation and process death must not mark partial scans as complete.
- Visual analysis must not add startup work or extend the default exact-duplicate scan.

## Deferred
AI photo classification, automatic best-shot selection, compressed/transcoded video similarity, and video segment matching are not v1.0 dependencies.
