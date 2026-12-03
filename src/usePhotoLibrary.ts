import { useCallback, useEffect, useRef, useState } from "react";
import * as MediaLibrary from "expo-media-library";
import { File } from "expo-file-system";
import {
  getBurstCandidateGroups,
  getExactDuplicateGroups,
  getDuplicateGroupPhotosPage,
  getLastCompletedScanId,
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
  removeStaleIndexedPhotos,
  saveContentHash,
  savePerceptualHash,
  savePhotoBatch,
  setLastCompletedScanId,
  type BurstCandidateGroup,
  type MetadataCandidateGroup
} from "./photoDatabase";
import { computePerceptualHash, computeSha256, isPerceptualHashAvailable, isSha256Available } from "../modules/photo-features/src";
import { buildPerceptualGroups, type PerceptualCandidateGroup, type PerceptualPhoto } from "./perceptualGroups";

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
  const displayIds = references.flatMap((group) => group.photoIds.slice(0, PERCEPTUAL_DISPLAY_LIMIT));
  const photos = await getPhotosByIds(displayIds);
  const byId = new Map(photos.map((photo) => [photo.id, photo]));

  return references.map((group) => ({
    ...group,
    photos: group.photoIds
      .slice(0, PERCEPTUAL_DISPLAY_LIMIT)
      .map((id) => byId.get(id))
      .filter((photo): photo is NonNullable<typeof photo> => photo !== undefined)
  }));
}

export function usePhotoLibrary() {
  const [permission, setPermission] = useState<"unknown" | "granted" | "limited" | "denied">("unknown");
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [hashing, setHashing] = useState(false);
  const [hashingCount, setHashingCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [candidateGroups, setCandidateGroups] = useState<MetadataCandidateGroup[]>([]);
  const [exactDuplicateGroups, setExactDuplicateGroups] = useState<MetadataCandidateGroup[]>([]);
  const [burstGroups, setBurstGroups] = useState<BurstCandidateGroup[]>([]);
  const [similarityGroups, setSimilarityGroups] = useState<PerceptualCandidateGroup[]>([]);
  const [visualAnalyzing, setVisualAnalyzing] = useState(false);
  const [visualProgress, setVisualProgress] = useState(0);
  const [visualError, setVisualError] = useState<string | null>(null);
  const [activeScanId, setActiveScanId] = useState<string | null>(null);
  const scanRun = useRef(0);
  const visualRun = useRef(0);
  const duplicatePageRequests = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    getLastCompletedScanId()
      .then(async (scanId) => {
        if (!scanId) return;
        const [candidates, exact, bursts, perceptualGroups] = await Promise.all([
          getMetadataDuplicateCandidates(scanId),
          getExactDuplicateGroups(scanId),
          getBurstCandidateGroups(scanId),
          loadPerceptualGroups(scanId)
        ]);
        if (active) {
          setActiveScanId(scanId);
          setCandidateGroups(candidates);
          setExactDuplicateGroups(exact);
          setBurstGroups(bursts);
          setSimilarityGroups(perceptualGroups);
        }
      })
      .catch(() => {
        // A missing or unavailable local index must not block app startup.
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
    const runId = ++scanRun.current;
    visualRun.current += 1;
    setVisualAnalyzing(false);
    let scanId = `${runId}-${Date.now()}`;
    setScanning(true);
    setHashing(false);
    setHashingCount(0);
    setError(null);
    setSimilarityGroups([]);
    setVisualProgress(0);
    setVisualError(null);
    setPhotos([]);
    setTotalCount(null);
    setScannedCount(0);

    try {
      const current = await MediaLibrary.getPermissionsAsync(false, ["photo"]);
      let response = current;
      if (!current.granted && current.accessPrivileges !== "limited") {
        response = await MediaLibrary.requestPermissionsAsync(false, ["photo"]);
      }
      if (scanRun.current !== runId) return;
      if (!response.granted && response.accessPrivileges !== "limited") {
        setPermission("denied");
        setError("需要照片访问权限才能读取相册。你可以在系统设置中允许访问。");
        return;
      }

      setPermission(response.accessPrivileges === "limited" ? "limited" : "granted");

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

        const indexedRows = await getIndexedPhotoMetadata(page.assets.map((asset) => asset.id));
        const indexedById = new Map(indexedRows.map((row) => [row.id, row]));
        const batch = page.assets.map((asset) => {
          const known = indexedById.get(asset.id);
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
              // Keep the asset in the index even if its size cannot be read right now.
            }
          }
          return {
            id: asset.id,
            uri: asset.uri,
            filename: asset.filename,
            width: asset.width,
            height: asset.height,
            creationTime: asset.creationTime,
            // Use the stable MediaLibrary timestamp consistently for change detection.
            modificationTime: asset.modificationTime,
            fileSize
          };
        });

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
        if (response.accessPrivileges !== "limited") {
          await removeStaleIndexedPhotos(scanId);
        }
        await setLastCompletedScanId(scanId);
        setActiveScanId(scanId);
        const [initialCandidates, initialExact, initialBursts, initialPerceptualGroups] = await Promise.all([
          getMetadataDuplicateCandidates(scanId),
          getExactDuplicateGroups(scanId),
          getBurstCandidateGroups(scanId),
          loadPerceptualGroups(scanId)
        ]);
        setCandidateGroups(initialCandidates);
        setExactDuplicateGroups(initialExact);
        setBurstGroups(initialBursts);
        setSimilarityGroups(initialPerceptualGroups);

        setHashing(true);
        let processed = 0;
        let hashFailed = false;
        if (!isSha256Available()) {
          setError("当前安装包未包含本地 SHA-256 原生模块。候选照片会保留为待校验状态，不会被误判为完全重复。");
        } else {
          while (scanRun.current === runId && !hashFailed) {
            const pending = await getUnhashedCandidatePhotos(scanId, HASH_BATCH_SIZE);
            if (pending.length === 0) break;

            for (const photo of pending) {
              if (scanRun.current !== runId) break;
              try {
                const digest = await computeSha256(photo.uri);
                if (scanRun.current !== runId) break;
                await saveContentHash(photo.id, digest, scanId);
                processed += 1;
                setHashingCount(processed);
              } catch {
                setError("部分候选照片无法读取，未将其误判为重复。稍后可以重新扫描再试。");
                hashFailed = true;
                break;
              }
            }
          }
        }

        if (scanRun.current === runId) {
          const [candidates, exact, bursts] = await Promise.all([
            getMetadataDuplicateCandidates(scanId),
            getExactDuplicateGroups(scanId),
            getBurstCandidateGroups(scanId)
          ]);
          setCandidateGroups(candidates);
          setExactDuplicateGroups(exact);
          setBurstGroups(bursts);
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
      }
    }
  }, []);

  const loadMoreSimilarityPhotos = useCallback(async (groupKey: string) => {
    const similarityGroup = similarityGroups.find((item) => item.key === groupKey);
    const burstGroup = burstGroups.find((item) => item.key === groupKey);
    const group = similarityGroup ?? burstGroup;
    if (!group || group.photos.length >= group.totalCount) return;

    const nextIds = group.photoIds.slice(
      group.photos.length,
      Math.min(group.photos.length + PERCEPTUAL_DISPLAY_LIMIT, group.totalCount)
    );
    if (nextIds.length === 0) return;

    const nextPhotos = await getPhotosByIds(nextIds);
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
    } else {
      setBurstGroups((current) => current.map((item) => {
        if (item.key !== groupKey) return item;
        const existingIds = new Set(item.photos.map((photo) => photo.id));
        return {
          ...item,
          photos: item.photos.concat(orderedPhotos.filter((photo) => !existingIds.has(photo.id)))
        };
      }));
    }
  }, [similarityGroups, burstGroups]);

  const loadMoreDuplicatePhotos = useCallback(async (groupKey: string, kind: "exact" | "candidate") => {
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
  }, [activeScanId]);

  return {
    permission, photos, totalCount, scannedCount, scanning, hashing, hashingCount,
    error, candidateGroups, exactDuplicateGroups, burstGroups, similarityGroups,
    visualAnalyzing, visualProgress, visualError, analyzeVisualSimilarity, cancelVisualAnalysis, loadMoreSimilarityPhotos, loadMoreDuplicatePhotos,
    activeScanId, scan, cancelScan
  };
}
