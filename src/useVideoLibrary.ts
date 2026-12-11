import { useCallback, useEffect, useRef, useState } from "react";
import * as MediaLibrary from "expo-media-library";
import { File } from "expo-file-system";
import {
  getAppSettingText,
  setAppSettingText,
  getExactDuplicateVideoGroups,
  getVideoMetadataCandidates,
  getMoreDuplicateVideoItems,
  getIndexedVideoMetadata,
  getIndexedVideoCount,
  getLastCompletedVideoScanId,
  getPendingVideoHashScanId,
  setPendingVideoHashScanId,
  clearPendingVideoHashScanId,
  beginVideoScanBackup,
  recoverVideoScanBackup,
  discardVideoScanBackup,
  removeStaleIndexedVideos,
  saveVideoBatch,
  setLastCompletedVideoScanId,
  type LocalVideoRecord,
  type VideoDuplicateGroup,
  type VideoDuplicateItem
} from "./photoDatabase";
import { getMediaPermissionStatus, getVideoFileSize, hasDetachedExternalVolumes } from "../modules/photo-features/src";
import { recoverPendingTrashOperations } from "./trashRecovery";

const PAGE_SIZE = 80;
const VIDEO_METADATA_CONCURRENCY = 4;

type VideoFolder = { id: string; title: string; videoCount: number };
type VideoFolderMode = "all" | "include" | "exclude";

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  }));
  return results;
}

type VideoMetadataCandidateGroup = { key: string; reason: string; videos: VideoDuplicateItem[] };

function buildVideoMetadataCandidateGroups(videos: VideoDuplicateItem[]): VideoMetadataCandidateGroup[] {
  const groups = new Map<string, VideoMetadataCandidateGroup>();
  const add = (key: string, reason: string, video: VideoDuplicateItem) => {
    if (!key) return;
    let group = groups.get(key);
    if (!group) { group = { key, reason, videos: [] }; groups.set(key, group); }
    if (!group.videos.some((item) => item.id === video.id)) group.videos.push(video);
  };
  const normalize = (filename: string) => {
    const dot = filename.lastIndexOf('.');
    const stem = (dot > 0 ? filename.slice(0, dot) : filename).toLocaleLowerCase().trim();
    return stem.replace(/[ _-]*(copy|副本|\(\d+\)|-\d+)$/i, '').replace(/[ _-]+/g, ' ').trim();
  };
  for (const video of videos) {
    if (video.fileSize > 0) add('size:' + video.fileSize, '文件大小相同', video);
    const name = normalize(video.filename);
    if (name.length >= 4) add('name:' + name, '文件名相近', video);
    if (video.duration > 0 && video.width > 0 && video.height > 0) {
      const seconds = Math.round(video.duration);
      add('duration:' + video.width + 'x' + video.height + ':' + seconds, '时长和分辨率接近', video);
    }
  }
  return Array.from(groups.values()).filter((group) => group.videos.length > 1)
    .sort((a, b) => b.videos.length - a.videos.length);
}
export function useVideoLibrary() {
  const [permission, setPermission] = useState<"unknown" | "granted" | "limited" | "denied">("unknown");
  const [videos, setVideos] = useState<LocalVideoRecord[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [scanComplete, setScanComplete] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [hashing, setHashing] = useState(false);
  const [hashingCount, setHashingCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [duplicateGroups, setDuplicateGroups] = useState<VideoDuplicateGroup[]>([]);
  const [candidateGroups, setCandidateGroups] = useState<VideoMetadataCandidateGroup[]>([]);
  const [folders, setFolders] = useState<VideoFolder[]>([]);
  const [folderMode, setFolderModeState] = useState<VideoFolderMode>("all");
  const [selectedFolderIds, setSelectedFolderIds] = useState<string[]>([]);
  const [activeScanId, setActiveScanId] = useState<string | null>(null);
  const scanRun = useRef(0);
  const recoveryReady = useRef(false);
  const duplicatePageRequests = useRef(new Set<string>());


  const refreshPermission = useCallback(async () => {
    const [videoResponse, nativeStatus] = await Promise.all([
      MediaLibrary.getPermissionsAsync(false, ["video"]),
      getMediaPermissionStatus("video")
    ]);
    const next = nativeStatus === "granted" ? "granted"
      : videoResponse.granted && (videoResponse.accessPrivileges === "limited" || nativeStatus === "limited") ? "limited" : "denied";
    setPermission(next);
    return next;
  }, []);

  const refreshFolders = useCallback(async () => {
    const albums = await MediaLibrary.getAlbumsAsync({ includeSmartAlbums: false });
    const results = await Promise.all(albums.map(async (album) => {
      const page = await MediaLibrary.getAssetsAsync({
        first: 1,
        mediaType: ["video"],
        album: album.id
      });
      return page.totalCount > 0
        ? { id: album.id, title: album.title, videoCount: page.totalCount }
        : null;
    }));
    const available = results.filter((item): item is VideoFolder => item !== null)
      .sort((a, b) => a.title.localeCompare(b.title));
    setFolders(available);
    return available;
  }, []);

  const persistFolderPreferences = useCallback(async (mode: VideoFolderMode, ids: string[]) => {
    setFolderModeState(mode);
    setSelectedFolderIds(ids);
    await setAppSettingText("video_folder_filter", JSON.stringify({ mode, ids }));
  }, []);

  const setFolderMode = useCallback(async (mode: VideoFolderMode) => {
    await persistFolderPreferences(mode, selectedFolderIds);
  }, [persistFolderPreferences, selectedFolderIds]);

  const toggleFolder = useCallback(async (id: string) => {
    const next = selectedFolderIds.includes(id)
      ? selectedFolderIds.filter((item) => item !== id)
      : selectedFolderIds.concat(id);
    await persistFolderPreferences(folderMode, next);
  }, [folderMode, persistFolderPreferences, selectedFolderIds]);

  const requestPermission = useCallback(async () => {
    const [videoCurrent, nativeStatus] = await Promise.all([
      MediaLibrary.getPermissionsAsync(false, ["video"]),
      getMediaPermissionStatus("video")
    ]);
    const currentHasVideoAccess = nativeStatus === "granted" ||
      (videoCurrent.granted && (videoCurrent.accessPrivileges === "limited" || nativeStatus === "limited"));
    if (!currentHasVideoAccess) {
      await MediaLibrary.requestPermissionsAsync(false, ["photo", "video"]);
    }
    const [videoResponse, refreshedStatus] = await Promise.all([
      MediaLibrary.getPermissionsAsync(false, ["video"]),
      getMediaPermissionStatus("video")
    ]);
    const next = refreshedStatus === "granted" ? "granted"
      : videoResponse.granted && (videoResponse.accessPrivileges === "limited" || refreshedStatus === "limited") ? "limited" : "denied";
    setPermission(next);
    if (next !== "denied") {
      try { await refreshFolders(); } catch { /* folder list can be refreshed from its own action */ }
    }
    return next;
  }, [refreshFolders]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const saved = await getAppSettingText("video_folder_filter");
        if (saved) {
          const parsed = JSON.parse(saved) as { mode?: VideoFolderMode; ids?: string[] };
          if (active && ["all", "include", "exclude"].includes(parsed.mode ?? "") && Array.isArray(parsed.ids)) {
            setFolderModeState(parsed.mode as VideoFolderMode);
            setSelectedFolderIds(parsed.ids.filter((id) => typeof id === "string"));
          }
        }
        if (active) {
          const status = await refreshPermission();
          if (status !== "denied") await refreshFolders();
        }
      } catch {
        // Permission may not yet be granted; the folder panel exposes a refresh action.
      }
    })();
    return () => { active = false; };
  }, [refreshFolders, refreshPermission]);

  const refreshGroups = useCallback(async (scanId: string) => {
    const [groups, indexedVideos] = await Promise.all([getExactDuplicateVideoGroups(scanId), getVideoMetadataCandidates(scanId)]);
    setDuplicateGroups(groups);
    setCandidateGroups(buildVideoMetadataCandidateGroups(indexedVideos));
  }, []);

  useEffect(() => {
    let active = true;
    const runId = ++scanRun.current;
    const isCurrent = () => active && scanRun.current === runId;

    let startupRecoverySucceeded = false;
    const restoreIndex = async () => {
      await recoverPendingTrashOperations();
      await recoverVideoScanBackup();
      if (!isCurrent()) return;
      const pendingScanId = await getPendingVideoHashScanId();
      if (!pendingScanId) {
        const scanId = await getLastCompletedVideoScanId();
        if (!isCurrent()) return;
        if (!scanId) {
          startupRecoverySucceeded = true;
          return;
        }
      }
      if (pendingScanId && isCurrent()) {
        // Previous app versions used this marker for whole-file SHA-256 work.
        // The metadata-first workflow now treats an indexed generation as complete
        // and exposes candidate groups for manual review instead of auto-hashing.
        await discardVideoScanBackup();
        const count = await getIndexedVideoCount(pendingScanId);
        if (!isCurrent()) return;
        await setLastCompletedVideoScanId(pendingScanId);
        await clearPendingVideoHashScanId(pendingScanId);
        const [groups, indexedVideos] = await Promise.all([
          getExactDuplicateVideoGroups(pendingScanId),
          getVideoMetadataCandidates(pendingScanId)
        ]);
        if (!isCurrent()) return;
        setActiveScanId(pendingScanId);
        setDuplicateGroups(groups);
        setCandidateGroups(buildVideoMetadataCandidateGroups(indexedVideos));
        setTotalCount(count);
        setScannedCount(count);
        setScanning(false);
        setHashing(false);
        setScanComplete(true);
        startupRecoverySucceeded = true;
        return;
      }

      const scanId = await getLastCompletedVideoScanId();
      if (!scanId || !isCurrent()) return;
      const [groups, count, indexedVideos] = await Promise.all([
        getExactDuplicateVideoGroups(scanId),
        getIndexedVideoCount(scanId),
        getVideoMetadataCandidates(scanId)
      ]);
      if (isCurrent()) {
        setActiveScanId(scanId);
        setDuplicateGroups(groups);
        setCandidateGroups(buildVideoMetadataCandidateGroups(indexedVideos));
        setTotalCount(count);
        setScannedCount(count);
        setScanComplete(true);
        startupRecoverySucceeded = true;
      }
    };

    restoreIndex().catch(() => {
      if (isCurrent()) setError("恢复本地视频索引失败。为避免覆盖可恢复的数据，暂时锁定新扫描；重新打开应用后会再次尝试恢复。");
    }).finally(() => {
      // Never unlock a new generation after a failed backup/index recovery.
      if (isCurrent()) recoveryReady.current = startupRecoverySucceeded;
    });
    return () => { active = false; };
  }, []);

  const cancelScan = useCallback(() => {
    scanRun.current += 1;
    setScanning(false);
    setHashing(false);
  }, []);

  const loadMoreDuplicateVideos = useCallback(async (groupKey: string) => {
    const requestRunId = scanRun.current;
    if (duplicatePageRequests.current.has(groupKey)) return;
    const group = duplicateGroups.find((item) => item.key === groupKey);
    if (!group || group.videos.length >= group.totalCount) return;
    duplicatePageRequests.current.add(groupKey);
    try {
      const scanId = activeScanId ?? await getLastCompletedVideoScanId();
      if (!scanId) return;
      const next = await getMoreDuplicateVideoItems(scanId, groupKey, group.videos.length, 24);
      if (requestRunId !== scanRun.current || !recoveryReady.current) return;
      if (next.length === 0) return;
      setDuplicateGroups((current) => current.map((item) => {
        if (item.key !== groupKey) return item;
        const known = new Set(item.videos.map((video) => video.id));
        return {...item,videos:item.videos.concat(next.filter((video)=>!known.has(video.id)))};
      }));
    } finally {
      duplicatePageRequests.current.delete(groupKey);
    }
  }, [activeScanId, duplicateGroups]);

  const scan = useCallback(async () => {
    if (!recoveryReady.current) {
      setError("本地视频索引尚未成功恢复，请重新打开应用后再试；不会覆盖旧索引。");
      return;
    }
    // Keep the scan lock until all in-flight page writes and backup recovery settle.
    // A canceled scan must not race a new scan against its rollback transaction.
    recoveryReady.current = false;
    const runId = ++scanRun.current;
    const scanId = `video-${runId}-${Date.now()}`;
    setScanning(true);
    setHashing(false);
    setScanComplete(false);
    setHashingCount(0);
    setScannedCount(0);
    setTotalCount(null);
    setVideos([]);
    setError(null);
    let videoGenerationCheckpointed = false;
    let videoVerificationCompleted = false;

    try {
      await recoverPendingTrashOperations();
      if (scanRun.current !== runId) return;
      // Keep the prior complete generation intact until the new enumeration
      // reaches its durable hash-stage checkpoint.
      await beginVideoScanBackup();
      if (scanRun.current !== runId) return;
      // Keep any previous pending generation marker until the new enumeration
      // reaches its own checkpoint. Startup uses that distinction to roll back
      // a partially written scan instead of mistaking it for a completed one.
      if (scanRun.current !== runId) return;

      let response = await MediaLibrary.getPermissionsAsync(false, ["video"]);
      let videoPermission = await getMediaPermissionStatus("video");
      let hasVideoAccess = videoPermission === "granted" ||
        (response.granted && (response.accessPrivileges === "limited" || videoPermission === "limited"));
      // A photo-only partial grant must never suppress the video-specific request.
      if (!hasVideoAccess) {
        await MediaLibrary.requestPermissionsAsync(false, ["photo", "video"]);
        response = await MediaLibrary.getPermissionsAsync(false, ["video"]);
        videoPermission = await getMediaPermissionStatus("video");
        hasVideoAccess = videoPermission === "granted" ||
          (response.granted && (response.accessPrivileges === "limited" || videoPermission === "limited"));
      }
      if (scanRun.current !== runId) return;
      if (!hasVideoAccess) {
        setPermission("denied");
        setError(response.canAskAgain
          ? "尚未获得视频访问权限。请在系统弹窗中允许视频访问；照片权限不会代替视频权限。"
          : "系统未授予视频访问权限。请打开 Android 设置 → 应用 → PhotoMind → 权限，检查“视频”访问。");
        return;
      }
      const isLimitedVideoAccess = videoPermission !== "granted" && response.granted && (videoPermission === "limited" || response.accessPrivileges === "limited");
      setPermission(isLimitedVideoAccess ? "limited" : "granted");
      let availableFolders = folders;
      try { availableFolders = await refreshFolders(); } catch { /* the current scan can still use the system-wide video query */ }

      const scopeIsAll = folderMode === "all";
      const availableIds = new Set(availableFolders.map((folder) => folder.id));
      const chosenFolderIds = folderMode === "include"
        ? selectedFolderIds.filter((id) => availableIds.has(id))
        : folderMode === "exclude"
          ? availableFolders.map((folder) => folder.id).filter((id) => !selectedFolderIds.includes(id))
          : [];
      if (!scopeIsAll && chosenFolderIds.length === 0) {
        setError(folderMode === "include"
          ? "请至少选择一个要分析的视频文件夹，或切换为“全部视频”。"
          : "没有可扫描的文件夹，请刷新文件夹列表或切换为“全部视频”。");
        return;
      }
      const scanAlbums: Array<string | null> = scopeIsAll ? [null] : chosenFolderIds;
      const plannedCount = scopeIsAll ? null : availableFolders
        .filter((folder) => chosenFolderIds.includes(folder.id))
        .reduce((sum, folder) => sum + folder.videoCount, 0);
      setTotalCount(plannedCount);
      let albumIndex = 0;
      let cursor: string | undefined;
      let hasNextPage = scanAlbums.length > 0;
      let count = 0;
      const seenAssetKeys = new Set<string>();
      let indexWarningShown = false;
      while (hasNextPage && scanRun.current === runId) {
        const albumId = scanAlbums[albumIndex];
        const page = await MediaLibrary.getAssetsAsync({
          first: PAGE_SIZE,
          after: cursor,
          mediaType: ["video"],
          ...(albumId ? { album: albumId } : {}),
          sortBy: [[MediaLibrary.SortBy.creationTime, false]]
        });
        if (scanRun.current !== runId) break;
        const pageAssets = page.assets.filter((asset) => {
          const key = `${asset.id}::${asset.uri}`;
          if (seenAssetKeys.has(key)) return false;
          seenAssetKeys.add(key);
          return true;
        });

        const indexedRows = await getIndexedVideoMetadata(pageAssets.map((asset) => `${asset.id}::${asset.uri}`));
        const indexedById = new Map(indexedRows.map((row) => [row.id, row]));
        const batch: LocalVideoRecord[] = await mapWithConcurrency(pageAssets, VIDEO_METADATA_CONCURRENCY, async (asset) => {
          const known = indexedById.get(`${asset.id}::${asset.uri}`);
          const duration = Math.max(0, asset.duration || 0);
          const unchanged = known !== undefined
            && known.modificationTime === asset.modificationTime
            && known.width === asset.width
            && known.height === asset.height
            && known.duration === duration;
          let fileSize: number | undefined = unchanged && known.fileSize !== null
            ? known.fileSize
            : undefined;
          if (!unchanged || known?.fileSize === null) {
            try {
              const localFile = new File(asset.uri);
              if (localFile.exists && localFile.size > 0) fileSize = localFile.size;
            } catch {
              // Preserve metadata even when the provider cannot expose a file size.
            }
          }
          if (fileSize === undefined) {
            try {
              const resolvedSize = await getVideoFileSize(asset.uri);
              if (resolvedSize !== null && resolvedSize > 0) fileSize = resolvedSize;
            } catch {
              // Keep the item indexed but exclude it from size-based duplicate hashing.
            }
          }
          return {
            id: `${asset.id}::${asset.uri}`,
            uri: asset.uri,
            filename: asset.filename,
            width: asset.width,
            height: asset.height,
            creationTime: asset.creationTime,
            modificationTime: asset.modificationTime,
            duration,
            fileSize
          };
        });

        setVideos((previous) => previous.length >= 40
          ? previous
          : previous.concat(batch.slice(0, 40 - previous.length)));
        if (!indexWarningShown) {
          try {
            await saveVideoBatch(batch, scanId);
          } catch {
            indexWarningShown = true;
            setError("视频已读取，但本地索引保存失败。请检查设备存储空间后重试。");
          }
        }
        if (scanRun.current !== runId) break;
        count += batch.length;
        setScannedCount(count);
        setTotalCount(scopeIsAll ? page.totalCount : plannedCount);
        if (page.hasNextPage && page.assets.length > 0) {
          cursor = page.endCursor;
        } else {
          albumIndex += 1;
          cursor = undefined;
        }
        hasNextPage = albumIndex < scanAlbums.length;
      }

      if (scanRun.current === runId && !hasNextPage && !indexWarningShown) {
        // Limited-library access must never purge records the user did not expose.
        if (scopeIsAll && !isLimitedVideoAccess && !hasDetachedExternalVolumes()) {
          await removeStaleIndexedVideos(scanId);
        }
        // Metadata indexing is the completed first-stage workflow. Do not hash
        // whole videos automatically: surface size/name/duration candidates for manual review.
        await setPendingVideoHashScanId(scanId);
        await discardVideoScanBackup();
        videoGenerationCheckpointed = true;
        if (scanRun.current === runId) {
          await setLastCompletedVideoScanId(scanId);
          await clearPendingVideoHashScanId(scanId);
          setActiveScanId(scanId);
          await refreshGroups(scanId);
          if (scanRun.current === runId) videoVerificationCompleted = true;
        }
      }
    } catch (e) {
      if (scanRun.current === runId) {
        setError(e instanceof Error ? e.message : "读取或校验视频时出现未知错误。");
      }
    } finally {
      if (scanRun.current === runId) {
        setScanning(false);
        setHashing(false);
        setScanComplete(videoVerificationCompleted);
      }
      let recoverySucceeded = true;
      if (!videoGenerationCheckpointed) {
        // This also covers permission denial, index-write failure and cancellation.
        // Wait until all awaited page writes have settled before restoring the snapshot.
        try {
          await recoverVideoScanBackup();
        } catch {
          recoverySucceeded = false;
          setError("本轮扫描未完成，恢复上一份视频索引失败。重新打开应用后会再次尝试恢复。");
        }
      }
      // If rollback failed, fail closed: only startup recovery may unlock another scan.
      recoveryReady.current = recoverySucceeded;
    }
  }, [refreshGroups, folderMode, selectedFolderIds, folders, refreshFolders]);

  return {
    permission,
    refreshPermission,
    requestPermission,
    folders,
    folderMode,
    selectedFolderIds,
    setFolderMode,
    toggleFolder,
    refreshFolders,
    videos,
    candidateGroups,
    totalCount,
    scannedCount,
    scanning,
    hashing,
    hashingCount,
    error,
    duplicateGroups,
    scanComplete,
    loadMoreDuplicateVideos,
    activeScanId,
    scan,
    cancelScan
  };
}
