# On-device perceptual hash implementation

## Current implementation

A local Android Expo Module named `PhotoFeatures` exposes `computePerceptualHash(uri)`. The Kotlin implementation:

1. Opens the photo through Android's `ContentResolver`.
2. Reads image bounds first and uses `BitmapFactory.Options.inSampleSize` to avoid decoding the full-resolution image where possible.
3. Reads the EXIF orientation tag and applies the corresponding rotate / mirror transform, then scales one image to 32 × 32 pixels.
4. Converts pixels to grayscale.
5. Computes the low-frequency 8 × 8 discrete cosine transform (DCT) coefficients using a separable transform.
6. Uses the median of the 63 AC coefficients as the threshold and serializes the 64 comparison bits as a 16-character hexadecimal signature.
7. Recycles temporary bitmaps after processing.

The implementation processes one URI per native call. It does not upload images or write to the source files. The app stores each signature in SQLite, exposes user-triggered batches with cancellation, records unreadable-image errors without blocking later photos, and retries those photos on a later analysis run. Signatures are grouped with a BK-tree search using a default Hamming-distance threshold of 8. Groups are presented as similarity suggestions, not duplicate confirmations.

## Important boundaries

- A perceptual hash is a similarity fingerprint, not proof of identity.
- Similarity grouping currently uses a default Hamming-distance threshold of 8 and BK-tree candidate lookup. Greedy representative-centred groups limit every member to the representative radius, avoiding long transitive chains; the threshold still needs validation against a representative library.
- EXIF orientation values are normalized in code. Robustness checks for screenshots, crops, rotations, panoramas and edited copies remain open items.
- Native module integration requires an Android development/production build. Expo Go does not contain this app-specific native module.
- No build, test, or device validation has been run during this intermediate phase, per project instructions.

## Remaining work

1. Validate batch resume behavior, cancellation and all EXIF transforms on a real Android device.
2. Tune the Hamming-distance threshold and representative-centred grouping against a representative photo set.
3. Evaluate crops, rotations, edits, panoramas and visually similar but semantically different images.
4. Keep results as similarity suggestions, never as duplicate confirmations.

## Large-library memory and hashing improvements

- Perceptual index records are read in 500-row keyset pages using `(creation_time, asset_id)` ordering. The BK-tree receives only compact `{ id, creationTime, perceptualHash }` records rather than retaining URI, filename, dimensions, and file size for every indexed photo.
- BK-tree nodes store the two parsed 32-bit hash halves rather than repeated hexadecimal strings. Group assignment uses a `Uint8Array` instead of a boxed `Set<number>`, and neighbor collection uses an array because each photo index is stored in exactly one terminal hash node. This reduces auxiliary allocation without dropping records or changing the representative-centered distance rule.
- Perceptual-hash paging and the unhashed-perceptual queue exclude exact-SHA duplicate members with an indexed `NOT EXISTS` lookup on `(last_seen_scan_id, content_hash, asset_id)` rather than re-running a grouped `COUNT(*)` aggregation for every page. The exclusion remains equivalent: any row whose non-null content hash is shared by another asset in the same scan is omitted from visual-similarity analysis.
- Full photo metadata is initially fetched only for the first 24 reviewable items in each displayed visual-similarity group. The UI shows the true group count and loads subsequent pages of up to 24 items on demand. Burst grouping also scans compact ID/time/dimension records with keyset pagination, hydrates only the first 24 photos per group, and supports the same on-demand review.
- Exact-duplicate SHA-256 now runs in the Android native module over a `ContentResolver` input stream with a fixed 64 KiB buffer. Large source images are no longer copied into one JavaScript `Uint8Array` before hashing.
- If the native module is absent, exact-duplicate candidates remain pending and are not promoted to confirmed duplicates.