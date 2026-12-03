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
