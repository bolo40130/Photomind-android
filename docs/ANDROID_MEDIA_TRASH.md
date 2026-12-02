# Android recoverable photo removal design

## Safety decision

PhotoMind must not call a permanent-delete API as its normal cleanup path. The preferred operation is to move user-selected media into Android's system trash, only after the user reviews the selection and approves the Android system confirmation.

## Android 11 and newer (API 30+)

1. The UI shows the exact number of selected photos and explains that they will be moved to the system trash.
2. The app passes only the selected MediaStore content URIs to a local Android native module.
3. The native module creates a request with `MediaStore.createTrashRequest(contentResolver, uris, true)`.
4. The module launches the returned `PendingIntent` through the current Activity's intent-sender flow.
5. The native operation reports success only after the Activity result is `RESULT_OK`; cancellation or denial must leave the app's selection intact and report that nothing was moved.
6. On success, the local index is refreshed and the app reports the number of items accepted by the system.

Android's API documents that the request moves the specified items into trash by setting `MediaColumns.IS_TRASHED`. Trashed items may be permanently removed after a system-defined period; the app must not promise a fixed retention duration or a universal restore window.

## Android 10 and earlier

Use the scoped-storage recoverable permission flow where applicable (including `RecoverableSecurityException` on Android 10). The app must request user consent for the exact operation and handle denial without changing local records. If a safe recoverable path is unavailable for a device/API combination, disable the action and explain why; do not silently fall back to permanent deletion.

## Explicitly out of scope

- Do not use `MediaStore.createDeleteRequest()` as the standard cleanup action; it requests permanent deletion.
- Do not request the broad `MANAGE_MEDIA` special access merely to avoid confirmation prompts.
- Do not treat `expo-media-library.deleteAssetsAsync` as recoverable until its behavior is verified for each supported Android version and URI type.
- Do not call the operation automatically after scanning or selecting.
- Do not clear selection or remove index entries before the OS confirms the operation.

## Native integration approach

Use a local Expo Module with Kotlin through the Expo Modules API. Keep MediaStore request creation, Activity-result handling, and API-level branching inside the native module. Expose a narrow TypeScript API that accepts selected asset identifiers/URIs and resolves to an explicit result such as `trashed`, `cancelled`, or `unsupported`. Validate that each URI belongs to an accessible image in the app's selected set before creating the request.

The native module requires a native development/build artifact; JavaScript-only preview environments cannot exercise this operation. Build and device validation remain deferred until the final integration stage, per project instructions.

## References

- Android MediaStore API: `createTrashRequest` (API 30) and its Activity-result consent flow.
- Android shared-media documentation: group media management and trash retention behavior.
- Expo documentation: local native modules and the Expo Modules API.
