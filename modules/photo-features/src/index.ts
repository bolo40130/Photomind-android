import { requireNativeModule } from "expo-modules-core";

type TrashResult = {
  status: "trashed" | "partial" | "cancelled" | "unverified";
  count: number;
  assetIds: string[];
};

type PhotoFeaturesNativeModule = {
  computePerceptualHash(uri: string): Promise<string>;
  computeSha256(uri: string): Promise<string>;
  getVideoThumbnail(uri: string): Promise<string>;
  getPhotoFileSize(uri: string): Promise<number | null>;
  getVideoFileSize(uri: string): Promise<number | null>;
  moveAssetsToTrash(assetIds: string[], mediaUris: string[]): Promise<TrashResult>;
  moveVideoAssetsToTrash(assetIds: string[], mediaUris: string[]): Promise<TrashResult>;
  resolveTrashMediaUris(assetIds: string[], mediaUris: string[], mediaKind: "photo" | "video"): Promise<string[]>;
  verifyTrashedAssets(assetIds: string[], mediaUris: string[], mediaKind: "photo" | "video"): Promise<{ resolved: boolean; assetIds: string[] }>;
  isSystemTrashAvailable(): boolean;
  hasDetachedExternalVolumes(): boolean;
  getMediaPermissionStatus(mediaKind: "photo" | "video"): Promise<"granted" | "limited" | "denied">;
  openVideo(uri: string): Promise<boolean>;
};

let nativeModule: PhotoFeaturesNativeModule | null = null;
try {
  nativeModule = requireNativeModule<PhotoFeaturesNativeModule>("PhotoFeatures");
} catch {
  // Expo Go and older installed builds do not include this app-specific native module.
}

export async function getMediaPermissionStatus(mediaKind: "photo" | "video"): Promise<"granted" | "limited" | "denied"> {
  if (!nativeModule) return "denied";
  return nativeModule.getMediaPermissionStatus(mediaKind);
}

export async function openVideoExternally(uri: string): Promise<boolean> {
  if (!uri || !nativeModule) throw new Error("当前安装包未包含视频播放模块，请安装新版 APK。");
  return nativeModule.openVideo(uri);
}

export function isPerceptualHashAvailable() {
  return nativeModule !== null;
}
export function isSha256Available() {
  return nativeModule !== null;
}

export async function computeSha256(uri: string): Promise<string> {
  if (!uri) throw new Error("A local photo URI is required.");
  if (!nativeModule) {
    throw new Error("当前安装包尚未包含本地 SHA-256 模块，请使用新版 Android 安装包。");
  }
  return nativeModule.computeSha256(uri);
}

export function isSystemTrashAvailable() {
  return nativeModule?.isSystemTrashAvailable() === true;
}

// Without the native volume inventory, stale-row cleanup is conservatively
// disabled so an unavailable external volume cannot erase its cached index.
export function hasDetachedExternalVolumes() {
  return nativeModule?.hasDetachedExternalVolumes() ?? true;
}

export async function computePerceptualHash(uri: string): Promise<string> {
  if (!uri) throw new Error("A local photo URI is required.");
  if (!nativeModule) {
    throw new Error("当前安装包尚未包含 PhotoMind 本地视觉分析模块，请使用包含 PhotoMind 原生模块的新版安装包。");
  }
  return nativeModule.computePerceptualHash(uri);
}

export async function moveAssetsToTrash(assetIds: string[], mediaUris: string[]): Promise<TrashResult> {
  if (!assetIds.length) throw new Error("请先选择需要移入回收站的照片。");
  if (!nativeModule) {
    throw new Error("当前安装包尚未包含系统回收站模块，请使用新版 Android 安装包。");
  }
  if (assetIds.length !== mediaUris.length) throw new Error("照片索引与原始媒体 URI 不匹配，请重新扫描。");
  return nativeModule.moveAssetsToTrash(assetIds, mediaUris);
}

export async function moveVideoAssetsToTrash(assetIds: string[], mediaUris: string[]): Promise<TrashResult> {
  if (!assetIds.length) throw new Error("请先选择需要移入回收站的视频。");
  if (!nativeModule) {
    throw new Error("当前安装包尚未包含系统回收站模块，请使用新版 Android 安装包。");
  }
  if (assetIds.length !== mediaUris.length) throw new Error("视频索引与原始媒体 URI 不匹配，请重新扫描。");
  return nativeModule.moveVideoAssetsToTrash(assetIds, mediaUris);
}

export async function getVideoThumbnail(uri: string): Promise<string> {
  if (!uri) throw new Error("A local video URI is required.");
  if (!nativeModule) {
    throw new Error("当前安装包尚未包含本地视频缩略图模块，请使用新版 Android 安装包。");
  }
  return nativeModule.getVideoThumbnail(uri);
}

export async function getPhotoFileSize(uri: string): Promise<number | null> {
  if (!uri || !nativeModule) return null;
  return nativeModule.getPhotoFileSize(uri);
}

export async function getVideoFileSize(uri: string): Promise<number | null> {
  if (!uri) return null;
  if (!nativeModule) return null;
  return nativeModule.getVideoFileSize(uri);
}

export async function verifyTrashedAssets(
  assetIds: string[],
  mediaUris: string[],
  mediaKind: "photo" | "video"
): Promise<{ resolved: boolean; assetIds: string[] }> {
  if (!nativeModule) throw new Error("当前安装包尚未包含系统回收站核验模块。");
  if (assetIds.length === 0 || assetIds.length !== mediaUris.length) {
    throw new Error("回收站恢复记录不完整。");
  }
  return nativeModule.verifyTrashedAssets(assetIds, mediaUris, mediaKind);
}

export async function resolveTrashMediaUris(
  assetIds: string[],
  mediaUris: string[],
  mediaKind: "photo" | "video"
): Promise<string[]> {
  if (!nativeModule) throw new Error("当前安装包尚未包含系统回收站模块。");
  if (assetIds.length === 0 || assetIds.length !== mediaUris.length) {
    throw new Error("媒体索引与原始 URI 数量不匹配，请重新扫描。");
  }
  return nativeModule.resolveTrashMediaUris(assetIds, mediaUris, mediaKind);
}
