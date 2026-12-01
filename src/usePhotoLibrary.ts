import { useCallback, useState } from "react";
import * as MediaLibrary from "expo-media-library";

export type LocalPhoto = {
  id: string;
  uri: string;
  filename: string;
  width: number;
  height: number;
  creationTime: number;
  fileSize?: number;
};

export function usePhotoLibrary() {
  const [permission, setPermission] = useState<"unknown" | "granted" | "limited" | "denied">("unknown");
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scan = useCallback(async () => {
    setScanning(true);
    setError(null);
    try {
      const current = await MediaLibrary.getPermissionsAsync(false, ["photo"]);
      let response = current;
      if (!current.granted && current.status !== "limited") {
        response = await MediaLibrary.requestPermissionsAsync(false, ["photo"]);
      }
      if (!response.granted && response.status !== "limited") {
        setPermission("denied");
        setError("需要照片访问权限才能读取相册。你可以在系统设置中允许访问。");
        return;
      }
      setPermission(response.accessPrivileges === "limited" ? "limited" : "granted");
      const page = await MediaLibrary.getAssetsAsync({
        first: 60,
        mediaType: ["photo"],
        sortBy: [[MediaLibrary.SortBy.creationTime, false]]
      });
      setPhotos(page.assets.map((asset) => ({
        id: asset.id,
        uri: asset.uri,
        filename: asset.filename,
        width: asset.width,
        height: asset.height,
        creationTime: asset.creationTime,
        fileSize: asset.fileSize
      })));
      setTotalCount(page.totalCount);
    } catch (e) {
      setError(e instanceof Error ? e.message : "读取相册时出现未知错误。");
    } finally {
      setScanning(false);
    }
  }, []);

  return { permission, photos, totalCount, scanning, error, scan };
}
