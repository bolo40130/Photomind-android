import { useCallback, useEffect, useRef, useState } from "react";
import * as MediaLibrary from "expo-media-library";
import { getMetadataDuplicateCandidates, removeStaleIndexedPhotos, savePhotoBatch, type MetadataCandidateGroup } from "./photoDatabase";

export type LocalPhoto = {
  id: string;
  uri: string;
  filename: string;
  width: number;
  height: number;
  creationTime: number;
  fileSize?: number;
};

const PAGE_SIZE = 100;

export function usePhotoLibrary() {
  const [permission, setPermission] = useState<"unknown" | "granted" | "limited" | "denied">("unknown");
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [candidateGroups, setCandidateGroups] = useState<MetadataCandidateGroup[]>([]);
  const scanRun = useRef(0);

  useEffect(() => {
    let active = true;
    getMetadataDuplicateCandidates()
      .then((groups) => { if (active) setCandidateGroups(groups); })
      .catch(() => { /* An empty or unavailable local index should not block app startup. */ });
    return () => { active = false; };
  }, []);

  const cancelScan = useCallback(() => {
    scanRun.current += 1;
    setScanning(false);
  }, []);

  const scan = useCallback(async () => {
    const runId = ++scanRun.current;
    const scanId = `${runId}-${Date.now()}`;
    setScanning(true);
    setError(null);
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

        const batch = page.assets.map((asset) => ({
          id: asset.id,
          uri: asset.uri,
          filename: asset.filename,
          width: asset.width,
          height: asset.height,
          creationTime: asset.creationTime,
          fileSize: asset.fileSize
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
        setTotalCount(page.totalCount);
        cursor = page.endCursor;
        hasNextPage = page.hasNextPage && batch.length > 0;
      }
      if (scanRun.current === runId) {
        if (!hasNextPage && !indexWarningShown && response.accessPrivileges !== "limited") {
          await removeStaleIndexedPhotos(scanId);
        }
        setCandidateGroups(await getMetadataDuplicateCandidates());
      }
    } catch (e) {
      if (scanRun.current === runId) {
        setError(e instanceof Error ? e.message : "读取相册时出现未知错误。");
      }
    } finally {
      if (scanRun.current === runId) setScanning(false);
    }
  }, []);

  return { permission, photos, totalCount, scannedCount, scanning, error, candidateGroups, scan, cancelScan };
}
