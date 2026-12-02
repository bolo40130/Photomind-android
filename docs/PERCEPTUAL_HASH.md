# On-device perceptual hash implementation

## Current implementation

A local Android Expo Module named `PhotoFeatures` exposes `computePerceptualHash(uri)`. The Kotlin implementation:

1. Opens the photo through Android's `ContentResolver`.
2. Reads image bounds first and uses `BitmapFactory.Options.inSampleSize` to avoid decoding the full-resolution image where possible.
3. Decodes and scales one image to 32 × 32 pixels.
4. Converts pixels to grayscale.
5. Computes the low-frequency 8 × 8 discrete cosine transform (DCT) coefficients using a separable transform.
6. Uses the median of the 63 AC coefficients as the threshold and serializes the 64 comparison bits as a 16-character hexadecimal signature.
7. Recycles temporary bitmaps after processing.

The implementation processes one URI per native call. It does not upload images or write to the source files.

## Important boundaries

- A perceptual hash is a similarity fingerprint, not proof of identity.
- Similarity grouping, Hamming-distance thresholds, transitive grouping, and user-facing confidence explanations still need to be implemented.
- EXIF orientation normalization and robustness checks for screenshots, crops, rotations, and edited copies remain open items.
- Native module integration requires an Android development/production build. Expo Go does not contain this app-specific native module.
- No build, test, or device validation has been run during this intermediate phase, per project instructions.

## Planned next steps

1. Persist the signature in the existing SQLite `perceptual_hash` column.
2. Add resumable, bounded background batches with cancellation and progress.
3. Group signatures using Hamming distance with a conservative threshold and a bounded candidate strategy.
4. Present results as similarity suggestions, never as confirmed duplicates.
5. Validate false-positive/false-negative behavior on a representative local photo set during final acceptance.
