import { useCallback, useEffect, useRef, useState } from "react";
import * as MediaLibrary from "expo-media-library";
import { File } from "expo-file-system";
import {
  getExactDuplicateGroups,
  getDuplicateGroupPhotosPage,
  getLastCompletedScanId,
  getIndexedPhotoCount,
  getRecentIndexedPhotos,
  getPendingPhotoHashScanId,
  completePhotoEnumeration,
  clearPendingPhotoHashScanId,
  getIndexedPhotoMetadata,
  getInterruptedScan,
  beginOrResumeScan,
  saveScanCheckpoint,
  getMetadataDuplicateCandidates,
  getPerceptualHashRecordsPage,
  getPhotosByIds,
  getUnhashedCandidatePhotos,
  getUnhashedPerceptualPhotos,
  markPerceptualHashError,
  resetPerceptualHashErrors,

  saveContentHash,
  savePhotoHashFailure,
  getPhotoHashFailureCount,
  savePerceptualHash,
  savePhotoBatch,
  setLastCompletedScanId,
  type MetadataCandidateGroup
} from "./photoDatabase";
import { computePerceptualHash, computeSha256, getPhotoFileSize, getMediaPermissionStatus, hasDetachedExternalVolumes, isPerceptualHashAvailable, isSha256Available } from "../modules/photo-features/src";
import { buildPerceptualGroups, type PerceptualCandidateGroup, type PerceptualPhoto } from "./perceptualGroups";
import { recoverPendingTrashOperations } from "./trashRecovery";

export type LocalPhoto = {
  id: string;
  uri: string;
  filename: string;
  width: number;
  height: number;
  creationTime: number;
  modificationTime: number;
  fileSize?: number;
};

const PAGE_SIZE = 100;
const HASH_BATCH_SIZE = 40;
const PERCEPTUAL_PAGE_SIZE = 500;
const PERCEPTUAL_DISPLAY_LIMIT = 24;
const PERCEPTUAL_INITIAL_PHOTOS = 2;

async function loadPerceptualGroups(scanId: string): Promise<PerceptualCandidateGroup[]> {
  const records: PerceptualPhoto[] = [];
  let cursor: PerceptualPhoto | undefined;
  while (true) {
    const page = await getPerceptualHashRecordsPage(
      scanId,
      PERCEPTUAL_PAGE_SIZE,
      cursor ? { creationTime: cursor.creationTime, id: cursor.id } : undefined
    );
    records.push(...page);
    if (page.length < PERCEPTUAL_PAGE_SIZE) break;
    const last = page[page.length - 1];
    cursor = { id: last.id, creationTime: last.creationTime, perceptualHash: last.perceptualHash };
  }

  const references = buildPerceptualGroups(records);
  const displayIds = references.flatMap((group) => group.photoIds.slice(0, PERCEPTUAL_INITIAL_PHOTOS));
  const photos = await getPhotosByIds(displayIds);
  const byId = new Map(photos.map((photo) => [photo.id, photo]));

  return references.map((group) => ({
    ...group,
    photos: group.photoIds
      .slice(0, PERCEPTUAL_INITIAL_PHOTOS)
      .map((id) => byId.get(id))
      .filter((photo): photo is NonNullable<typeof photo> => photo !== undefined)
  }));
}

export function usePhotoLibrary() {
  const [permission, setPermission] = useState<"unknown" | "granted" | "limited" | "denied">("unknown");
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [scanComplete, setScanComplete] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [hashing, setHashing] = useState(false);
  const [hashingCount, setHashingCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [candidateGroups, setCandidateGroups] = useState<MetadataCandidateGroup[]>([]);
  const [exactDuplicateGroups, setExactDuplicateGroups] = useState<MetadataCandidateGroup[]>([]);
  const [similarityGroups, setSimilarityGroups] = useState<PerceptualCandidateGroup[]>([]);
  const [visualAnalyzing, setVisualAnalyzing] = useState(false);
  const [visualProgress, setVisualProgress] = useState(0);
  const [visualError, setVisualError] = useState<string | null>(null);
  const [activeScanId, setActiveScanId] = useState<string | null>(null);
  const scanRun = useRef(0);
  const recoveryReady = useRef(false);
  const visualRun = useRef(0);
  const duplicatePageRequests = useRef(new Set<string>());
  const similarityPageRequests = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    let startupRecoverySucceeded = false;
    const restoreIndex = async () => {
      await recoverPendingTrashOperations();
      const pendingScanId = await getPendingPhotoHashScanId();
      const scanId = pendingScanId ?? await getLastCompletedScanId();
      if (!active) return;
      if (!scanId) {
        startupRecoverySucceeded = true;
        return;
      }
      let hashVerificationComplete = pendingScanId === null;
      if (active) setScanComplete(false);

      if (pendingScanId) {
        setActiveScanId(pendingScanId);
        // The pending marker is written only after full media enumeration and stale-row cleanup.
        // Promote it to the completed generation even if the process died before that final write.
        await setLastCompletedScanId(pendingScanId);
        if (!isSha256Available()) {
          setError("检测到未完成的照片哈希任务，但当前安装包未包含 SHA-256 原生模块。任务已保留，安装完整版本后可继续。");
        } else {
          setHashing(true);
          let processed = 0;
          while (active) {
            const pending = await getUnhashedCandidatePhotos(pendingScanId, HASH_BATCH_SIZE);
            if (!active || pending.length === 0) break;
            for (const photo of pending) {
              if (!active) break;
              let digest: string;
              try {
                digest = await computeSha256(photo.uri);
              } catch (hashError) {
                if (!active) break;
                await savePhotoHashFailure(photo, pendingScanId, hashError);
                continue;
              }
              if (!active) break;
              // A database write failure must abort recovery, not masquerade as an unreadable file.
              await saveContentHash(photo.id, digest, pendingScanId);
              processed += 1;
              setHashingCount(processed);
            }
          }
          if (active) {
            const failures = await getPhotoHashFailureCount(pendingScanId);
            hashVerificationComplete = failures === 0;
            if (hashVerificationComplete) {
              await clearPendingPhotoHashScanId(pendingScanId);
            } else {
              setError(`上次扫描中有 ${failures} 张候选照片暂时无法读取，已保留任务并安排稍后重试。`);
            }
            setHashing(false);
          }
        }
      }

      const [candidates, exact, indexedCount, recentPhotos] = await Promise.all([
        getMetadataDuplicateCandidates(scanId),
        getExactDuplicateGroups(scanId),
        getIndexedPhotoCount(scanId),
        getRecentIndexedPhotos(scanId, 6)
      ]);
      let visualGroups: PerceptualCandidateGroup[] = [];
      try {
        visualGroups = await loadPerceptualGroups(scanId);
      } catch {
        // A visual-index read problem must not hide valid exact-duplicate results.
      }
      if (active) {
        setActiveScanId(scanId);
        setCandidateGroups(candidates);
        setExactDuplicateGroups(exact);
        setSimilarityGroups(visualGroups);
        setPhotos(recentPhotos);
        setTotalCount(indexedCount);
        setScannedCount(indexedCount);
        setScanComplete(hashVerificationComplete);
      }
      startupRecoverySucceeded = true;
    };
    restoreIndex().catch(() => {
      // Fail closed: a new scan must not replace an index that failed to restore.
      if (active) setError("恢复照片索引失败。为避免覆盖可恢复的数据，暂时锁定新扫描；重新打开应用后会再次尝试恢复。");
    }).finally(() => {
      if (active) recoveryReady.current = startupRecoverySucceeded;
    });
    return () => { active = false; };
  }, []);

  const cancelScan = useCallback(() => {
    scanRun.current += 1;
    visualRun.current += 1;
    setScanning(false);
    setHashing(false);
    setVisualAnalyzing(false);
  }, []);

  const scan = useCallback(async () => {
    if (!recoveryReady.current) {
      setError("正在恢复上次的照片索引，请稍后再开始新扫描。");
      return;
    }
    // Keep the scan lock until all in-flight SQLite writes have settled.
    // Cancel only invalidates the run; it must not allow a second scan to overlap.
    recoveryReady.current = false;
    const runId = ++scanRun.current;
    visualRun.current += 1;
    setVisualAnalyzing(false);
    let scanId = `${runId}-${Date.now()}`;
    let hashVerificationCompleted = false;
    setScanning(true);
    setHashing(false);
    setScanComplete(false);
    setHashingCount(0);
    setError(null);
    setSimilarityGroups([]);
    setVisualProgress(0);
    setVisualError(null);
    setPhotos([]);
    setTotalCount(null);
    setScannedCount(0);

    try {
      await recoverPendingTrashOperations();
      if (scanRun.current !== runId) return;
      // Request both media types together so Android 14+ shows one consistent
      // permission flow instead of leaving video access silently unrequested.
      let response = await MediaLibrary.getPermissionsAsync(false, ["photo"]);
      let photoPermission = await getMediaPermissionStatus("photo");
      let hasPhotoAccess = photoPermission === "granted" ||
        (response.granted && (response.accessPrivileges === "limited" || photoPermission === "limited"));
      const [videoResponse, videoPermission] = await Promise.all([
        MediaLibrary.getPermissionsAsync(false, ["video"]),
        getMediaPermissionStatus("video")
      ]);
      const hasVideoAccess = videoPermission === "granted" ||
        (videoResponse.granted && (videoResponse.accessPrivileges === "limited" || videoPermission === "limited"));
      // The first media scan asks for both types together, avoiding a second
      // permission round-trip when the user later opens the video section.
      if (!hasPhotoAccess || !hasVideoAccess) {
        await MediaLibrary.requestPermissionsAsync(false, ["photo", "video"]);
        response = await MediaLibrary.getPermissionsAsync(false, ["photo"]);
        photoPermission = await getMediaPermissionStatus("photo");
        hasPhotoAccess = photoPermission === "granted" ||
          (response.granted && (response.accessPrivileges === "limited" || photoPermission === "limited"));
      }
      if (scanRun.current !== runId) return;
      if (!hasPhotoAccess) {
        setPermission("denied");
        setError("需要照片访问权限才能读取相册。请在系统弹窗中允许照片访问。");
        return;
      }

      setPermission(photoPermission === "limited" || response.accessPrivileges === "limited" ? "limited" : "granted");

      const interrupted = await getInterruptedScan();
      if (scanRun.current !== runId) return;
      if (interrupted) {
        scanId = interrupted.scanId;
        // Restart from page one: opaque MediaLibrary cursors are not durable across process restarts.
        await saveScanCheckpoint(scanId, 0);
      } else {
        await beginOrResumeScan(scanId);
      }
      if (scanRun.current !== runId) return;

      let cursor: string | undefined;
      let hasNextPage = true;
      let count = 0;
      let indexWarningShown = false;
      while (hasNextPage && scanRun.current === runId) {
        const page = await MediaLibrary.getAssetsAsync({
          first: PAGE_SIZE,
          after: cursor,
          mediaType: ["photo"],
          sortBy: [[MediaLibrary.SortBy.creationTime, false]]
        });
        if (scanRun.current !== runId) break;

        const indexedRows = await getIndexedPhotoMetadata(page.assets.map((asset) => `${asset.id}::${asset.uri}`));
        const indexedById = new Map(indexedRows.map((row) => [row.id, row]));
        const batch = await Promise.all(page.assets.map(async (asset) => {
          const known = indexedById.get(`${asset.id}::${asset.uri}`);
          const unchanged = known !== undefined
            && known.modificationTime === asset.modificationTime
            && known.width === asset.width
            && known.height === asset.height;
          let fileSize: number | undefined = unchanged && known.fileSize !== null
            ? known.fileSize
            : undefined;
          if (!unchanged || known?.fileSize === null) {
            try {
              const localFile = new File(asset.uri);
              if (localFile.exists && localFile.size > 0) fileSize = localFile.size;
            } catch {
              // ContentResolver below is a second local-only metadata path.
            }
            if (fileSize === undefined) {
              try {
                const nativeSize = await getPhotoFileSize(asset.uri);
                if (nativeSize !== null && Number.isFinite(nativeSize) && nativeSize > 0) {
                  fileSize = nativeSize;
                }
              } catch {
                // Keep the asset indexed; never invent a size when providers deny access.
              }
            }
          }
          return {
            id: `${asset.id}::${asset.uri}`,
            uri: asset.uri,
            filename: asset.filename,
            width: asset.width,
            height: asset.height,
            creationTime: asset.creationTime,
            // Use the stable MediaLibrary timestamp consistently for change detection.
            modificationTime: asset.modificationTime,
            fileSize
          };
        }));

        setPhotos((previous) => previous.length >= 60 ? previous : previous.concat(batch.slice(0, 60 - previous.length)));
        if (!indexWarningShown) {
          try {
            await savePhotoBatch(batch, scanId);
          } catch {
            indexWarningShown = true;
            setError("照片已读取，但本地索引保存失败。请检查设备存储空间后重试。");
          }
        }
        if (scanRun.current !== runId) break;
        count += batch.length;
        setScannedCount(count);
        await saveScanCheckpoint(scanId, count);
        if (scanRun.current !== runId) break;
        setTotalCount(page.totalCount);
        cursor = page.endCursor;
        hasNextPage = page.hasNextPage && batch.length > 0;
      }

      if (scanRun.current === runId && !hasNextPage && !indexWarningShown) {
        // Reconcile stale rows and persist both recovery markers in one SQLite
        // transaction. A process death cannot leave the old generation deleted
        // while the new generation is still unmarked.
        await completePhotoEnumeration(
          scanId,
          response.accessPrivileges !== "limited" && !hasDetachedExternalVolumes()
        );
        setActiveScanId(scanId);
        const [initialCandidates, initialExact] = await Promise.all([
          getMetadataDuplicateCandidates(scanId),
          getExactDuplicateGroups(scanId)
        ]);
        setCandidateGroups(initialCandidates);
        setExactDuplicateGroups(initialExact);

        setHashing(true);
        let processed = 0;
        if (!isSha256Available()) {
          setError("当前安装包未包含本地 SHA-256 原生模块。候选照片会保留为待校验状态，不会被误判为完全重复。");
        } else {
          while (scanRun.current === runId) {
            const pending = await getUnhashedCandidatePhotos(scanId, HASH_BATCH_SIZE);
            if (scanRun.current !== runId) break;
            if (pending.length === 0) break;

            for (const photo of pending) {
              if (scanRun.current !== runId) break;
              let digest: string;
              try {
                digest = await computeSha256(photo.uri);
              } catch (hashError) {
                if (scanRun.current !== runId) break;
                // Isolate unreadable media; one damaged file must not block other candidates.
                await savePhotoHashFailure(photo, scanId, hashError);
                continue;
              }
              if (scanRun.current !== runId) break;
              // Keep database failures distinct from media-read failures.
              await saveContentHash(photo.id, digest, scanId);
              processed += 1;
              setHashingCount(processed);
            }
          }
          if (scanRun.current === runId) {
            const failures = await getPhotoHashFailureCount(scanId);
            if (failures > 0) {
              setError(`${failures} 张候选照片暂时无法读取，已跳过并安排稍后重试；其他照片仍会继续校验。`);
            } else {
              await clearPendingPhotoHashScanId(scanId);
              hashVerificationCompleted = true;
            }
          }
        }

        if (scanRun.current === runId) {
          const [candidates, exact] = await Promise.all([
            getMetadataDuplicateCandidates(scanId),
            getExactDuplicateGroups(scanId)
          ]);
          setCandidateGroups(candidates);
          setExactDuplicateGroups(exact);
        }
      }
    } catch (e) {
      if (scanRun.current === runId) {
        setError(e instanceof Error ? e.message : "读取或校验照片时出现未知错误。");
      }
    } finally {
      if (scanRun.current === runId) {
        setScanning(false);
        setHashing(false);
        setScanComplete(hashVerificationCompleted);
      }
      // A canceled run reaches here only after its current awaited DB operation settles.
      recoveryReady.current = true;
    }
  }, []);

  const loadMoreSimilarityPhotos = useCallback(async (groupKey: string) => {
    const requestRunId = scanRun.current;
    if (similarityPageRequests.current.has(groupKey)) return;
    const similarityGroup = similarityGroups.find((item) => item.key === groupKey);
    const group = similarityGroup;
    if (!group || group.photos.length >= group.totalCount) return;

    similarityPageRequests.current.add(groupKey);
    try {
      const nextIds = group.photoIds.slice(
        group.photos.length,
        Math.min(group.photos.length + PERCEPTUAL_DISPLAY_LIMIT, group.totalCount)
      );
      if (nextIds.length === 0) return;

      const nextPhotos = await getPhotosByIds(nextIds);
      if (requestRunId !== scanRun.current || !recoveryReady.current) return;
      const byId = new Map(nextPhotos.map((photo) => [photo.id, photo]));
      const orderedPhotos = nextIds
        .map((id) => byId.get(id))
        .filter((photo): photo is NonNullable<typeof photo> => photo !== undefined);

      if (similarityGroup) {
        setSimilarityGroups((current) => current.map((item) => {
          if (item.key !== groupKey) return item;
          const existingIds = new Set(item.photos.map((photo) => photo.id));
          return {
            ...item,
            photos: item.photos.concat(orderedPhotos.filter((photo) => !existingIds.has(photo.id)))
          };
        }));
      }
    } finally {
      similarityPageRequests.current.delete(groupKey);
    }
  }, [similarityGroups]);

  const loadMoreDuplicatePhotos = useCallback(async (groupKey: string, kind: "exact" | "candidate") => {
    const requestRunId = scanRun.current;
    const requestKey = `${kind}:${groupKey}`;
    if (duplicatePageRequests.current.has(requestKey)) return;
    const groups = kind === "exact" ? exactDuplicateGroups : candidateGroups;
    const group = groups.find((item) => item.key === groupKey);
    if (!group || group.photos.length >= group.totalCount) return;

    duplicatePageRequests.current.add(requestKey);
    try {
      const scanId = activeScanId ?? await getLastCompletedScanId();
      if (!scanId) return;
      const nextPhotos = await getDuplicateGroupPhotosPage(
        scanId, groupKey, kind, group.photos.length, PERCEPTUAL_DISPLAY_LIMIT
      );
      if (requestRunId !== scanRun.current || !recoveryReady.current) return;
      if (nextPhotos.length === 0) return;

      const updateGroups = (current: MetadataCandidateGroup[]) => current.map((item) => {
        if (item.key !== groupKey) return item;
        const existing = new Set(item.photos.map((photo) => photo.id));
        return {
          ...item,
          photos: item.photos.concat(nextPhotos.filter((photo) => !existing.has(photo.id)))
        };
      });
      if (kind === "exact") setExactDuplicateGroups(updateGroups);
      else setCandidateGroups(updateGroups);
    } finally {
      duplicatePageRequests.current.delete(requestKey);
    }
  }, [activeScanId, exactDuplicateGroups, candidateGroups]);

  const cancelVisualAnalysis = useCallback(() => {
    visualRun.current += 1;
    setVisualAnalyzing(false);
  }, []);

  const analyzeVisualSimilarity = useCallback(async () => {
    if (!recoveryReady.current || scanning || hashing) {
      setVisualError("请等待照片扫描或本地索引恢复完成后，再进行视觉相似分析。");
      return;
    }
    const runId = ++visualRun.current;
    let scanId = activeScanId;
    try {
      if (!scanId) scanId = await getLastCompletedScanId();
    } catch {
      if (visualRun.current === runId) setVisualError("无法读取本地扫描索引，请先重新扫描相册。");
      return;
    }
    if (visualRun.current !== runId) return;
    if (!scanId) {
      setVisualError("请先完成一次相册扫描，再开始视觉相似分析。");
      return;
    }

    if (!isPerceptualHashAvailable()) {
      setVisualError("当前安装包未包含 PhotoMind 本地视觉分析模块，需要在最终 Android 安装包中集成后才能使用。");
      return;
    }

    setVisualAnalyzing(true);
    setVisualProgress(0);
    setVisualError(null);
    let processed = 0;
    let failedCount = 0;

    try {
      await resetPerceptualHashErrors(scanId);
      while (visualRun.current === runId) {
        const pending = await getUnhashedPerceptualPhotos(scanId, 20);
        if (pending.length === 0) break;

        for (const photo of pending) {
          if (visualRun.current !== runId) break;
          try {
            const hash = await computePerceptualHash(photo.uri);
            if (visualRun.current !== runId) break;
            if (!/^[0-9a-f]{16}$/i.test(hash)) {
              throw new Error("视觉特征计算返回了无效签名。");
            }
            await savePerceptualHash(photo.id, hash.toLowerCase(), scanId);
            processed += 1;
            setVisualProgress(processed);
          } catch (e) {
            if (visualRun.current !== runId) break;
            failedCount += 1;
            const message = e instanceof Error ? e.message : "无法读取该照片的视觉特征。";
            await markPerceptualHashError(photo.id, message, scanId);
          }
        }
      }

      if (visualRun.current === runId) {
        const indexedGroups = await loadPerceptualGroups(scanId);
        setSimilarityGroups(indexedGroups);
        if (failedCount > 0) {
          setVisualError(`${failedCount} 张照片无法生成视觉特征，已跳过这些照片，其余照片仍会继续分析。再次开始可重试。`);
        }
      }
    } catch (e) {
      if (visualRun.current === runId) {
        setVisualError(e instanceof Error ? e.message : "读取本地视觉特征时出现错误。");
      }
    } finally {
      if (visualRun.current === runId) setVisualAnalyzing(false);
    }
  }, [activeScanId, scanning, hashing]);

  return {
    permission, photos, totalCount, scannedCount, scanComplete, scanning, hashing, hashingCount,
    error, candidateGroups, exactDuplicateGroups, similarityGroups,
    visualAnalyzing, visualProgress, visualError, analyzeVisualSimilarity, cancelVisualAnalysis, loadMoreSimilarityPhotos, loadMoreDuplicatePhotos,
    activeScanId, scan, cancelScan
  };
}
