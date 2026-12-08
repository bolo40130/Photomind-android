# PhotoMind Android

PhotoMind is a private, Android-first app for organizing duplicate photos and videos locally, with an optional manual visual-similarity tool for photos.

## Release target: v1.0.0
- Exact duplicate photos: metadata prefilter + local SHA-256 confirmation.
- Visual similarity photos: optional manual pHash analysis for resized, recompressed, or slightly changed images; suggestions only, never automatic deletion.
- Exact duplicate videos: file-size prefilter + local SHA-256 confirmation.
- Preview and manual review of results.
- Android system trash with app confirmation and system confirmation.
- Chinese-first, straightforward gallery-style UI.
- Offline operation; no media uploads and no automatic deletion.

## Deliberately not in v1.0
- AI photo understanding, automatic best-shot selection, and quality scoring.
- Compressed/transcoded video similarity or matching video segments.
- Cloud backup, accounts, and social features.

## Stack
- React Native + Expo SDK 54 + TypeScript.
- expo-media-library for permission-aware media enumeration.
- expo-sqlite for separate local photo/video indexes.
- Android Kotlin Expo Module for bounded streaming SHA-256, perceptual hashes, and recoverable system trash requests.

## Development

The final Android release APK build entrypoint is `npm run android:release`. It runs Expo prebuild for Android and then Gradle `assembleRelease`; this command is reserved for the formal APK build stage and must not be run during source integration. The repository declares npm 10.8.2 and Node.js >=20.19.4 as the release toolchain. The `lucide-react-native` dependency is pinned to an exact version. A package-manager lockfile is still required before the release can be considered reproducible; do not substitute a guessed or hand-written lockfile. Generate and commit the npm lockfile during the formal dependency-freeze step before building.
- Main product specification: [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md)
- Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Android trash design: [docs/ANDROID_MEDIA_TRASH.md](docs/ANDROID_MEDIA_TRASH.md)

The release identity is frozen at version 1.0.0 (Android versionCode 1), package `com.photomind.gallery`. The adaptive icon currently uses the neutral Expo-generated fallback; custom artwork is deferred and is not a functional release blocker. Automated workflow checks, APK builds, and runtime validation remain deferred until the dedicated build and acceptance stages. Do not trigger GitHub Actions during intermediate development.
