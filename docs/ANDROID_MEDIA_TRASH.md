# Android recoverable photo removal design

## Safety decision

PhotoMind must not call a permanent-delete API as its normal cleanup path. The preferred operation is to move user-selected media into Android's system trash, only after the user reviews the selection and approves the Android system confirmation.

## Android 11 and newer (API 30+)

1. The UI shows the exact number of selected photos and explains that they will be moved to the system trash.
2. The app passes only the selected MediaStore content URIs to a local Android native module.
3. The native module creates a request with `MediaStore.createTrashRequest(contentResolver, uris, true)`.
4. The module launches the returned `PendingIntent` through the current Activity's `startIntentSenderForResult` flow and handles the response through Expo's `OnActivityResult` listener.
5. The native operation proceeds to verification only after the Activity result is `RESULT_OK`; cancellation or denial leaves the app's selection intact.
6. After approval, the native module queries MediaStore with trashed rows explicitly included and checks `IS_TRASHED=1` for each requested ID. Only verified IDs are returned for local-index removal. Partial results remove only confirmed IDs; an unverified result preserves all index rows and asks the user to rescan.

Android's API documents that the request moves the specified items into trash by setting `MediaColumns.IS_TRASHED`. Trashed items may be permanently removed after a system-defined period; the app must not promise a fixed retention duration or a universal restore window.

## Android 10 and earlier

Use the scoped-storage recoverable permission flow where applicable (including `RecoverableSecurityException` on Android 10). The app must request user consent for the exact operation and handle denial without changing local records. If a safe recoverable path is unavailable for a device/API combination, disable the action and explain why; do not silently fall back to permanent deletion.

## Explicitly out of scope

- Do not use `MediaStore.createDeleteRequest()` as the standard cleanup action; it requests permanent deletion.
- Do not request the broad `MANAGE_MEDIA` special access merely to avoid confirmation prompts.
- Do not treat `expo-media-library.deleteAssetsAsync` as recoverable until its behavior is verified for each supported Android version and URI type.
- Do not call the operation automatically after scanning or selecting.
- Do not clear selection or remove index entries before the OS confirms the operation.

## Current native integration

The `PhotoFeatures` Expo Module exposes separate photo and video trash operations. It resolves the legacy Expo MediaLibrary numeric ID together with the original `file://` URI against currently mounted MediaStore volumes, rejects missing, moved, ambiguous, or stale selections, caps each request at 500 items, and builds volume-specific item URIs. The JS review UI asks for confirmation before starting the system request. A synchronized native lock allows only one in-flight request across both media types; each launch receives a distinct request code, and results are accepted only when the code matches the active request. After `RESULT_OK`, the native module verifies each exact item's `IS_TRASHED` state using a query that includes trashed rows. JavaScript removes only returned verified app index IDs from SQLite. Partial results preserve unconfirmed selections; cancellation and unverified outcomes do not remove index rows. Android versions below API 30 and builds without the native module do not offer the operation.

This implementation has not been built or exercised on a device yet. In particular, MediaStore volume/ID mapping and OEM-specific system prompts remain final-acceptance items.

## Native integration approach

Use a local Expo Module with Kotlin through the Expo Modules API. Keep MediaStore request creation, Activity-result handling, and API-level branching inside the native module. Expose a narrow TypeScript API that accepts selected asset identifiers/URIs and resolves to an explicit result such as `trashed`, `cancelled`, or `unsupported`. Resolve each selected asset ID against the accessible MediaStore image collection before creating the request; reject missing or stale IDs.

The native module requires a native development/build artifact; JavaScript-only preview environments cannot exercise this operation. Build and device validation remain deferred until the final integration stage, per project instructions.

## References

- Android MediaStore API: `createTrashRequest` (API 30) and its Activity-result consent flow.
- Android shared-media documentation: group media management and trash retention behavior.
- Expo documentation: local native modules and the Expo Modules API.


After Android returns a successful trash result, the app removes only the confirmed asset IDs from its local SQLite index before refreshing the visible library. This explicit cleanup also covers limited-library permission sessions, where a full stale-row purge is intentionally not performed. Cancelled or failed system requests do not alter the local index.


## Volume-aware MediaStore resolution

Trash requests now receive both the stable app index IDs and the original MediaLibrary file URIs. The legacy Expo MediaLibrary API used by this SDK returns a `file://` URI and a numeric MediaStore ID. PhotoMind stores a volume-safe composite index key (`MediaStore ID + original file URI`) so equal numeric IDs from different storage paths cannot overwrite one another. The native module validates the file URI and queries each currently exposed external volume using both `_ID` and the exact `DATA` path; it accepts exactly one matching row, then constructs the volume-specific Images or Video content URI. It also accepts a verified `content://media` item URI when supplied by a future MediaLibrary API. It never falls back to the aggregate primary external collection when volume resolution fails.

After the system consent result, verification queries each exact volume-specific item URI with trashed rows included and checks both its ID and `IS_TRASHED=1`. The app removes only the original app index IDs paired with those individually verified URIs. This supports primary and secondary external volumes without treating equal numeric IDs on different volumes as interchangeable. Unrecognized providers, malformed URIs, missing items, or inaccessible volumes fail closed and preserve the local index.

Mixed-volume requests are passed to one MediaStore trash request as the individually resolved item URIs. Device/OEM behavior for mixed-volume confirmation remains a final acceptance item; this source-only change has not been built or exercised.


## Request lifecycle and process interruption

The Activity-result Promise and active request code remain in memory and are not restored after process death. A unique per-request code prevents a late result from an earlier request in the same process from clearing a newer request. If Android kills the app while its confirmation UI is open, the interrupted screen still loses its callback; however, PhotoMind now has a durable SQLite operation record containing the media kind, stable app IDs, and canonical volume-scoped MediaStore URIs. On the next startup, the app independently queries the exact MediaStore rows with trashed items included. Only positively verified trashed IDs are removed from the corresponding local index, in the same transaction that clears the operation record. Rows that are confirmed not trashed remain indexed; missing rows, detached volumes, query errors, and unavailable native code leave the operation pending for a later retry. The recovery path never treats Activity recreation, callback loss, or an unknown query result as success.


## Legacy MediaLibrary ID isolation

The app is currently pinned to Expo SDK 54 / expo-media-library 18.1.x and uses the legacy `getAssetsAsync` API. On Android this API exposes a numeric MediaStore ID and a `file://` asset URI; the newer `getAssetContentUriAsync` migration helper is not assumed to exist in this SDK line. The database key therefore combines the numeric ID with the original file URI. Hashing and file-size reads continue using the original file URI, while the native trash resolver uses the pair to locate exactly one matching row on one currently mounted MediaStore volume.

If a storage volume is disconnected or the media has moved, the resolver fails closed. It does not choose another row merely because its numeric ID matches.


## Detached external-volume index retention

Android exposes both currently mounted external volume names and recently mounted volume names. Before a full-permission scan prunes rows not seen in the current generation, PhotoMind checks whether a previously used external volume is currently detached. If so, it skips global stale-row pruning for that scan. The current generation still contains only assets actually visible in the current scan, so inaccessible rows are not presented as current duplicate results; their cached rows are retained for a later remount and re-scan. Once all known volumes are mounted again, normal stale-row reconciliation resumes. This avoids treating an SD-card disconnection as proof that its media was deleted.


## Durable trash-operation recovery

Before opening Android's system confirmation dialog, PhotoMind now resolves each selected legacy file URI to its exact volume-scoped MediaStore content URI and persists the media kind, stable app asset IDs, and those canonical URIs in SQLite. The system prompt is launched only after this durable intent is committed.

On the next app start, photo and video index restoration share a single-flight reconciliation. The native verifier queries each canonical URI with `QUERY_ARG_MATCH_TRASHED = MATCH_INCLUDE`. It removes only IDs positively confirmed as trashed, and deletes the pending operation in the same SQLite transaction as the corresponding index cleanup. Rows that are confirmed not trashed are retained; missing rows, detached volumes, query errors, and unavailable native code leave the operation pending and preserve all uncertain index rows. A user-cancelled system result clears the pending intent without deleting index data.

This is source-level implementation only. No build, test, workflow, APK, or device validation has been run.
