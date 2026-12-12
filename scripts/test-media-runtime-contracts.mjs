import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const database = await readFile(new URL("../src/photoDatabase.ts", import.meta.url), "utf8");
const videoHook = await readFile(new URL("../src/useVideoLibrary.ts", import.meta.url), "utf8");
const app = await readFile(new URL("../App.tsx", import.meta.url), "utf8");
const photoHook = await readFile(new URL("../src/usePhotoLibrary.ts", import.meta.url), "utf8");

const perceptualStart = database.indexOf("export async function getUnhashedPerceptualPhotos");
const perceptualEnd = database.indexOf("export async function savePerceptualHash", perceptualStart);
assert.ok(perceptualStart >= 0 && perceptualEnd > perceptualStart, "perceptual query must exist");
const perceptualQuery = database.slice(perceptualStart, perceptualEnd);
assert.match(perceptualQuery, /\`, scanId, limit\);/, "perceptual query must bind exactly scanId and limit");
assert.doesNotMatch(perceptualQuery, /\`, scanId, scanId, limit\);/, "perceptual query must not pass an extra SQLite bind value");

const photoCandidates = database.slice(
  database.indexOf("export async function getUnhashedCandidatePhotos"),
  database.indexOf("export async function saveContentHash")
);
assert.match(photoCandidates, /COALESCE\(p\.file_size, 0\)/, "unknown-size photos must remain eligible for SHA-256");
assert.match(photoCandidates, /p\.file_size IS NULL/, "unknown-size photos must be matched to same-dimension peers");

const videoCandidates = database.slice(
  database.indexOf("export async function getUnhashedVideoCandidates"),
  database.length
);
assert.match(videoCandidates, /COALESCE\(v\.file_size,0\)/, "unknown-size videos must remain eligible for SHA-256");
assert.match(videoCandidates, /peer\.duration=v\.duration/, "unknown-size videos must use matching metadata as a safe prefilter");

const videoScan = videoHook.slice(videoHook.indexOf('let response = await MediaLibrary.getPermissionsAsync(false, ["video"])'), videoHook.indexOf("let cursor: string | undefined"));
assert.match(videoScan, /requestPermissionsAsync\(false, \["photo", "video"\]\)/, "video scan must request both media permissions together");
assert.match(videoScan, /getMediaPermissionStatus\("video"\)/, "video permission must be checked independently");

assert.match(app, /开始逐组对比/);
assert.match(app, /标记.*为待删除/);
assert.match(app, /onConfirmTrash=\{confirmTrash\}/);
assert.match(app, /\.\.\.\(similar \? similarityGroups\.flatMap\(\(group\) => group\.photoIds\) : \[\]\)/);
assert.match(app, /只有你明确标记的照片才会进入待删除列表/);


const metadataCandidates = database.slice(
  database.indexOf("export async function getVideoMetadataCandidates"),
  database.length
);
assert.match(metadataCandidates, /FROM videos WHERE last_seen_scan_id=\?/,
  "manual video candidates must come from the independent video index");
assert.match(videoHook, /buildVideoMetadataCandidateGroups/,
  "video scan must group metadata candidates for human review");
assert.match(videoHook, /文件大小相同/);
assert.match(videoHook, /文件名相近/);
assert.match(videoHook, /时长和分辨率接近/);
assert.doesNotMatch(videoHook, /hashPendingVideos/,
  "video scanning must not automatically hash entire video files");
assert.match(videoHook, /requestPermissionsAsync\(false, \["photo", "video"\]\)/, "video permission request must use the shared photo-and-video permission flow");
assert.match(videoHook, /const requestPermission = useCallback/,
  "video permission request must be available as a separate action");
assert.match(app, /申请 \/ 刷新视频权限/);
assert.match(app, /打开视频权限设置/);
assert.match(app, /title="视频权限设置"/, "settings must expose a standalone video-permission shortcut");
assert.match(app, /照片和视频权限会一起申请/);
assert.match(app, /待人工检查的视频候选/);

assert.match(app, /candidateGroups\.flatMap\(\(group\) => group\.videos\.map\(\(video\) => video\.id\)\)/,
  "metadata candidates must be explicitly selectable for manual cleanup");
assert.match(app, /onPress=\{\(\)=>toggle\(video\.id\)\}/,
  "candidate selection must require an explicit user tap");
assert.match(app, /includesUnverifiedCandidates/,
  "cleanup confirmation must distinguish metadata candidates from hash-confirmed duplicates");
assert.match(app, /并未经过内容哈希验证/,
  "candidate cleanup must warn that metadata grouping is not proof of duplicate content");
assert.match(app, /candidateGroups\.map\(\(group\) => group\.videos\)/,
  "cleanup must preserve at least one video in each metadata candidate group");


const nativeModule = await readFile(new URL("../modules/photo-features/android/src/main/java/com/photomind/features/PhotoFeaturesModule.kt", import.meta.url), "utf8");
assert.match(nativeModule, /READ_MEDIA_VIDEO/, "video permission must be checked at Android permission level");
assert.match(nativeModule, /READ_MEDIA_VISUAL_USER_SELECTED/, "Android 14 partial-media permission must be distinguished");
assert.match(nativeModule, /ACTION_VIEW/, "video playback must use an Android ACTION_VIEW intent");
assert.match(nativeModule, /FLAG_GRANT_READ_URI_PERMISSION/, "external video player must receive read access to content URIs");
assert.match(nativeModule, /resolveVideoPlaybackUri\(context, sourceUri\)/, "video playback must normalize Expo file URIs before sharing");
assert.match(nativeModule, /MediaStore\.Video\.Media\.getContentUri\(volume\)/, "file video paths must resolve through volume-scoped MediaStore collections");
assert.match(nativeModule, /MediaStore\.MediaColumns\.DATA/, "file video path lookup must match the MediaStore path");
assert.match(nativeModule, /ClipData\.newUri\(context\.contentResolver, "PhotoMind video", playbackUri\)/, "ClipData must receive only the normalized playback URI");
assert.doesNotMatch(nativeModule, /ClipData\.newUri\(context\.contentResolver, "PhotoMind video", uri\)/, "raw file URI must never be exposed through ClipData");
assert.match(videoHook, /getAlbumsAsync\(\{ includeSmartAlbums: false \}\)/, "video folder inventory must be loaded from device albums");
assert.match(videoHook, /album: albumId/, "folder-scoped scans must query only the selected album");
assert.match(videoHook, /scopeIsAll && !isLimitedVideoAccess/, "scoped or limited scans must not purge unrelated indexed videos");
assert.match(app, /openVideoExternally\(video\.uri\)/, "candidate rows must use native Android playback for manual review");
assert.match(app, /视频文件夹范围/);
assert.match(app, /只分析选中/);
assert.match(app, /排除选中/);


assert.match(videoHook, /if \(!hasVideoAccess\)/, "video scanning must require video-specific permission before enumeration");
assert.match(photoHook, /requestPermissionsAsync\(false, \["photo", "video"\]\)/, "first photo scan must request both media types when either is missing");
assert.match(videoHook, /getMediaPermissionStatus\("video"\)/, "video permission status must be checked independently from photo access");
assert.match(app, /function ZoomableImage/);
assert.match(app, /双指缩放或使用按钮放大/);
assert.match(app, /ZoomableImage uri=\{photo\.uri\}/, "pairwise compare must use the zoomable image viewer");
assert.match(app, /Linking\.openSettings\(\)/, "video permission denial must provide a settings route");

console.log("Media runtime contracts passed: SQLite bindings, independent media permissions, native video playback, folder filtering, and human confirmation.");