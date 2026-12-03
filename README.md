# PhotoMind Android

PhotoMind is a private, Android-first app for finding exact duplicate photos and videos on the device.

## v1.0 product focus
- Exact duplicate photos: metadata prefilter + local SHA-256 confirmation.
- Exact duplicate videos: file-size prefilter + local SHA-256 confirmation.
- Preview and manual selection of confirmed duplicates.
- Android system trash with app confirmation and system confirmation.
- Chinese-first, straightforward gallery-style UI.
- Offline operation; no media uploads and no automatic deletion.

## Deliberately not in v1.0
- AI photo understanding, perceptual similarity, best-shot selection, and quality scoring.
- Compressed/transcoded video similarity or matching video segments.
- Cloud backup, accounts, and social features.

## Stack
- React Native + Expo SDK 54 + TypeScript.
- expo-media-library for permission-aware media enumeration.
- expo-sqlite for separate local photo/video indexes.
- Android Kotlin Expo Module for bounded streaming SHA-256 and recoverable system trash requests.

## Development
- Main product specification: [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md)
- Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Android trash design: [docs/ANDROID_MEDIA_TRASH.md](docs/ANDROID_MEDIA_TRASH.md)

Automated workflow checks, APK builds, and runtime validation are intentionally deferred until final integration, as requested. Do not trigger GitHub Actions during intermediate development.
