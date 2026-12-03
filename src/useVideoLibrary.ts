import { useCallback, useEffect, useRef, useState } from "react";
import * as MediaLibrary from "expo-media-library";
import { File } from "expo-file-system";
import {
  getExactDuplicateVideoGroups,
  getMoreDuplicateVideoItems,
  getIndexedVideoMetadata,
  getIndexedVideoCount,
  getLastCompletedVideoScanId,
  getUnhashedVideoCandidates,
  removeStaleIndexedVideos,
  saveVideoBatch,
  saveVideoContentHash,
  setLastCompletedVideoScanId,
  type LocalVideoRecord,
  type VideoDuplicateGroup
} from "./photoDatabase";
import { computeSha256, getVideoFileSize, isSha256Available } from "../modules/photo-features/src";

const PAGE_SIZE = 80;
const HASH_BATCH_SIZE = 20;

export function useVideoLibrary() {
  const [permission, setPermission] = useState<"unknown" | "granted" | "limited" | "denied">("unknown");
  const [videos, setVideos] = useState<LocalVideoRecord[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [hashing, setHashing] = useState(false);
  const [hashingCount, setHashingCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [duplicateGroups, setDuplicateGroups] = useState<VideoDuplicateGroup[]>([]);
  const [activeScanId, setActiveScanId] = useState<string | null>(null);
  const scanRun = useRef(0);

  const refreshGroups = useCallback(async (scanId: string) => {
    const groups = await getExactDuplicateVideoGroups(scanId);
    setDuplicateGroups(groups);
  }, []);

  useEffect(() => {
    let active = true;
    getLastCompletedVideoScanId()
      .then(async (scanId) => {
        if (!scanId) return;
        const [groups, count] = await Promise.all([
          getExactDuplicateVideoGroups(scanId),
          getIndexedVideoCount(scanId)
        ]);
        if (active) {
          setActiveScanId(scanId);
          setDuplicateGroups(groups);
          setTotalCount(count);
          setScannedCount(count);
        }
      })
      .catch(() => {
        // A missing local video index must not block app startup.
      });
    return () => { active = false; };
  }, []);

  const cancelScan = useCallback(() => {
    scanRun.current += 1;
    setScanning(false);
    setHashing(false);
  }, []);

  const loadMoreDuplicateVideos = useCallback(async (groupKey: string) => {
    const group = duplicateGroups.find((item) => item.key === groupKey);
    if (!group || group.videos.length >= group.totalCount) return;
    const scanId = activeScanId ?? await getLastCompletedVideoScanId();
    if (!scanId) return;
    const next = await getMoreDuplicateVideoItems(scanId, groupKey, group.videos.length, 24);
    if (next.length === 0) return;
    setDuplicateGroups((current) => current.map((item) => {
      if (item.key !== groupKey) return item;
      const known = new Set(item.videos.map((video) => video.id));
      return {...item,videos:item.videos.concat(next.filter((video)=>!known.has(video.id)))};
    }));
  }, [activeScanId, duplicateGroups]);

  const scan = useCallback(async () => {
    const runId = ++scanRun.current;
    const scanId = `video-${runId}-${Date.now()}`;
    setScanning(true);
    setHashing(false);
    setHashingCount(0);
    setScannedCount(0);
    setTotalCount(null);
    setVideos([]);
    setError(null);

    try {
      const current = await MediaLibrary.getPermissionsAsync(false, ["video"]);
      let response = current;
      if (!current.granted && current.accessPrivileges !== "limited") {
        response = await MediaLibrary.requestPermissionsAsync(false, ["video"]);
      }
      if (scanRun.current !== runId) return;
      if (!response.granted && response.accessPrivileges !== "limited") {
        setPermission("denied");
        setError("需要视频访问权限才能读取本地视频。你可以在系统设置中允许访问。");
        return;
      }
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

        const indexedRows = await getIndexedVideoMetadata(page.assets.map((asset) => asset.id));
        const indexedById = new Map(indexedRows.map((row) => [row.id, row]));
        const batch: LocalVideoRecord[] = await Promise.all(page.assets.map(async (asset) => {
          const known = indexedById.get(asset.id);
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
            id: asset.id,
            uri: asset.uri,
            filename: asset.filename,
            width: asset.width,
            height: asset.height,
            creationTime: asset.creationTime,
            modificationTime: asset.modificationTime,
            duration,
            fileSize
          };
        }));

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
        if (response.accessPrivileges !== "limited") {
          await removeStaleIndexedVideos(scanId);
        }
        setHashing(true);
        let processed = 0;
        let hashFailed = false;
        if (!isSha256Available()) {
          setError("当前安装包未包含本地 SHA-256 原生模块。视频候选会保留为待校验状态，不会被误判为完全重复。");
        } else {
          while (scanRun.current === runId && !hashFailed) {
            const pending = await getUnhashedVideoCandidates(scanId, HASH_BATCH_SIZE);
            if (pending.length === 0) break;
            for (const video of pending) {
              if (scanRun.current !== runId) break;
              try {
                const digest = await computeSha256(video.uri);
                if (scanRun.current !== runId) break;
                await saveVideoContentHash(video.id, digest, scanId);
                processed += 1;
                setHashingCount(processed);
              } catch {
                setError("部分视频无法读取或计算哈希，未将其误判为完全重复。请稍后重新扫描。");
                hashFailed = true;
                break;
              }
            }
          }
        }

        if (scanRun.current === runId) {
          if (!hashFailed && isSha256Available()) {
            await setLastCompletedVideoScanId(scanId);
            setActiveScanId(scanId);
          }
          await refreshGroups(scanId);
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
      }
    }
  }, [refreshGroups]);

  return {
    permission,
    videos,
    totalCount,
    scannedCount,
    scanning,
    hashing,
    hashingCount,
    error,
    duplicateGroups,
    loadMoreDuplicateVideos,
    activeScanId,
    scan,
    cancelScan
  };
}
