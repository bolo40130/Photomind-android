import { useCallback, useEffect, useRef, useState } from "react";
import * as MediaLibrary from "expo-media-library";
import { File } from "expo-file-system";
import {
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
  getUnhashedVideoCandidates,
  saveVideoHashFailure,
  getVideoHashFailureCount,
  removeStaleIndexedVideos,
  saveVideoBatch,
  saveVideoContentHash,
  setLastCompletedVideoScanId,
  type LocalVideoRecord,
  type VideoDuplicateGroup,
  type VideoDuplicateItem
} from "./photoDatabase";
import { computeSha256, getVideoFileSize, hasDetachedExternalVolumes, isSha256Available } from "../modules/photo-features/src";
import { recoverPendingTrashOperations } from "./trashRecovery";

const PAGE_SIZE = 80;
const HASH_BATCH_SIZE = 20;
const VIDEO_METADATA_CONCURRENCY = 4;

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
    return stem.replace(/[ _-]*(copy|副本|\\(\\d+\\)|-\\d+)$/i, '').replace(/[ _-]+/g, ' ').trim();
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
type VideoHashResult = "complete" | "failed" | "unavailable" | "cancelled";

async function hashPendingVideos(
  scanId: string,
  isCurrent: () => boolean,
  onProgress: (processed: number) => void
): Promise<VideoHashResult> {
  if (!isSha256Available()) return "unavailable";
  let processed = 0;
  while (isCurrent()) {
    const pending = await getUnhashedVideoCandidates(scanId, HASH_BATCH_SIZE);
    if (!isCurrent()) return "cancelled";
    if (pending.length === 0) {
      // Failed files remain pending, but their retry backoff prevents one
      // unreadable asset from monopolizing the queue on every launch.
      const failures = await getVideoHashFailureCount(scanId);
      return failures > 0 ? "failed" : "complete";
    }
    for (const video of pending) {
      if (!isCurrent()) return "cancelled";
      let digest: string;
      try {
        digest = await computeSha256(video.uri);
      } catch (error) {
        if (!isCurrent()) return "cancelled";
        // Isolate this asset and continue hashing the rest of the batch.
        // The failure is tied to this scan generation and its media signature.
        await saveVideoHashFailure(video, scanId, error);
        continue;
      }
      if (!isCurrent()) return "cancelled";
      // Database write failures are not mislabeled as unreadable media.
      await saveVideoContentHash(video.id, digest, scanId);
      processed += 1;
      onProgress(processed);
    }
  }
  return "cancelled";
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
  const [activeScanId, setActiveScanId] = useState<string | null>(null);
  const scanRun = useRef(0);
  const recoveryReady = useRef(false);
  const duplicatePageRequests = useRef(new Set<string>());


  const refreshPermission = useCallback(async () => {
    const current = await MediaLibrary.getPermissionsAsync(false, ["video"]);
    const next = !current.granted || current.accessPrivileges === "none"
      ? "denied"
      : current.accessPrivileges === "limited" ? "limited" : "granted";
    setPermission(next);
    return next;
  }, []);

  const requestPermission = useCallback(async () => {
    const current = await MediaLibrary.getPermissionsAsync(false, ["video"]);
    const response = current.granted && current.accessPrivileges !== "none"
      ? current
      : await MediaLibrary.requestPermissionsAsync(false, ["video"]);
    const next = !response.granted || response.accessPrivileges === "none"
      ? "denied"
      : response.accessPrivileges === "limited" ? "limited" : "granted";
    setPermission(next);
    return next;
  }, []);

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
        await discardVideoScanBackup();
        const count = await getIndexedVideoCount(pendingScanId);
        if (!isCurrent()) return;
        setActiveScanId(pendingScanId);
        setTotalCount(count);
        setScannedCount(count);
        setScanning(false);
        setHashing(true);
        const result = await hashPendingVideos(
          pendingScanId,
          isCurrent,
          (processed) => setHashingCount(processed)
        );
        if (!isCurrent()) return;
        if (result === "complete") {
          await setLastCompletedVideoScanId(pendingScanId);
          await clearPendingVideoHashScanId(pendingScanId);
          const groups = await getExactDuplicateVideoGroups(pendingScanId);
          if (!isCurrent()) return;
          setDuplicateGroups(groups);
          setActiveScanId(pendingScanId);
        } else if (result === "failed") {
          setError("已恢复上次视频扫描，但部分文件仍无法计算哈希。保留待重试状态，请重新尝试扫描。");
        } else if (result === "unavailable") {
          setError("检测到未完成的视频哈希任务，但当前安装包未包含 SHA-256 原生模块。任务已保留，安装完整版本后可继续。");
        }
        setHashing(false);
        setScanComplete(result === "complete");
        // The pending generation is durable even when some files need a later retry.
        startupRecoverySucceeded = true;
        return;
      }

      const scanId = await getLastCompletedVideoScanId();
      if (!scanId || !isCurrent()) return;
      const [groups, count] = await Promise.all([
        getExactDuplicateVideoGroups(scanId),
        getIndexedVideoCount(scanId)
      ]);
      if (isCurrent()) {
        setActiveScanId(scanId);
        setDuplicateGroups(groups);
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

      const current = await MediaLibrary.getPermissionsAsync(false, ["video"]);
      let response = current;
      // Android 14+ can report limited photo access even when video access is
      // not granted. A photo-only limited grant must never be treated as video permission.
      if (!current.granted) {
        response = await MediaLibrary.requestPermissionsAsync(false, ["video"]);
      }
      if (scanRun.current !== runId) return;
      if (!response.granted || response.accessPrivileges === "none") {
        setPermission("denied");
        setError(response.canAskAgain
          ? "尚未获得视频访问权限。请在系统弹窗中允许 PhotoMind 访问视频；如果弹窗没有出现，请打开系统设置单独授权“视频”。"
          : "系统当前未授予视频访问权限。请打开 Android 设置 → 应用 → PhotoMind → 权限，允许“视频”访问（不要只选择照片），返回后重新扫描。");
        return;
      }
      // Android 14+ may grant access only to user-selected media. Keep that
      // state visible instead of presenting the scan as full-library access.
      setPermission(response.accessPrivileges === "limited" ? "limited" : "granted");

      let cursor: string | undefined;
      let hasNextPage = true;
      let count = 0;
      let indexWarningShown = false;
      while (hasNextPage && scanRun.current === runId) {
        const page = await MediaLibrary.getAssetsAsync({
          first: PAGE_SIZE,
          after: cursor,
          mediaType: ["video"],
          sortBy: [[MediaLibrary.SortBy.creationTime, false]]
        });
        if (scanRun.current !== runId) break;

        const indexedRows = await getIndexedVideoMetadata(page.assets.map((asset) => `${asset.id}::${asset.uri}`));
        const indexedById = new Map(indexedRows.map((row) => [row.id, row]));
        const batch: LocalVideoRecord[] = await mapWithConcurrency(page.assets, VIDEO_METADATA_CONCURRENCY, async (asset) => {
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
        setTotalCount(page.totalCount);
        cursor = page.endCursor;
        hasNextPage = page.hasNextPage && batch.length > 0;
      }

      if (scanRun.current === runId && !hasNextPage && !indexWarningShown) {
        // Limited-library access must never purge records the user did not expose.
        if (response.accessPrivileges !== "limited" && !hasDetachedExternalVolumes()) {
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
  }, [refreshGroups]);

  return {
    permission,
    refreshPermission,
    requestPermission,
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
