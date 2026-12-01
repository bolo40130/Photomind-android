# PhotoMind Android

PhotoMind is an Android-first, fully on-device photo organizer focused on finding exact duplicates and visually similar photos while keeping deletion under the user's control.

## Product principles

- **Offline-first:** scan and analyze media locally; no photo uploads or cloud dependency.
- **Review before removal:** never delete automatically. Users inspect groups and choose what to remove.
- **Safe deletion:** request Android media permissions correctly, show a second confirmation, and use Android's recoverable trash flow where supported.
- **Performance-aware:** scan incrementally, process thumbnails where possible, and respect battery, memory, and device temperature.
- **Expandable:** start with duplicate and similarity grouping (B scope); add blur, screenshot, and quality analysis (C scope) later.

## Planned v1 features

1. Local photo-library permission and media indexing.
2. Exact duplicate detection using file metadata and cryptographic hashes.
3. Similar-photo and burst grouping using lightweight perceptual hashes / image features.
4. Browse by date, type, and file size.
5. Side-by-side comparison and group-level review.
6. User-selected, confirmed, recoverable deletion.
7. Scan progress, duplicate counts, and estimated reclaimable storage.

## Stack direction

- React Native + Expo
- TypeScript
- Android MediaStore / supported media-library APIs
- Local database/index for scan results
- On-device image processing only

Native Android modules may be needed for efficient hashing, MediaStore access, and recoverable deletion. Validate Expo managed-workflow compatibility before locking the implementation.

## Development status

Project repository initialized. Implementation and device validation are pending.

## Safety note

Similarity is not proof that two photos are interchangeable. Keep all suggested removals reviewable and never auto-delete user media.
