import * as SQLite from "expo-sqlite";
import type { LocalPhoto } from "./usePhotoLibrary";

const DATABASE_NAME = "photomind.db";
let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDatabase() {
  if (!databasePromise) {
    databasePromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS photos (
          asset_id TEXT PRIMARY KEY NOT NULL,
          uri TEXT NOT NULL,
          filename TEXT NOT NULL,
          width INTEGER NOT NULL,
          height INTEGER NOT NULL,
          creation_time INTEGER NOT NULL,
          file_size INTEGER,
          content_hash TEXT,
          perceptual_hash TEXT,
          indexed_at INTEGER NOT NULL,
          last_seen_scan_id TEXT
        );
        CREATE INDEX IF NOT EXISTS photos_size_dimensions
          ON photos(file_size, width, height);
        CREATE INDEX IF NOT EXISTS photos_creation_time
          ON photos(creation_time);
      `);
      const columns = await db.getAllAsync<{ name: string }>("PRAGMA table_info(photos)");
      if (!columns.some((column) => column.name === "last_seen_scan_id")) {
        await db.execAsync("ALTER TABLE photos ADD COLUMN last_seen_scan_id TEXT");
      }
      return db;
    })();
  }
  return databasePromise;
}

export async function savePhotoBatch(photos: LocalPhoto[], scanId: string) {
  if (photos.length === 0) return;
  const db = await getDatabase();
  const indexedAt = Date.now();

  for (const photo of photos) {
    await db.runAsync(
      `INSERT INTO photos (
        asset_id, uri, filename, width, height, creation_time,
        file_size, indexed_at, last_seen_scan_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(asset_id) DO UPDATE SET
        uri = excluded.uri,
        filename = excluded.filename,
        width = excluded.width,
        height = excluded.height,
        creation_time = excluded.creation_time,
        file_size = excluded.file_size,
        indexed_at = excluded.indexed_at,
        last_seen_scan_id = excluded.last_seen_scan_id`,
      photo.id,
      photo.uri,
      photo.filename,
      photo.width,
      photo.height,
      photo.creationTime,
      photo.fileSize ?? null,
      indexedAt,
      scanId
    );
  }
}

export async function removeStaleIndexedPhotos(scanId: string) {
  const db = await getDatabase();
  await db.runAsync("DELETE FROM photos WHERE last_seen_scan_id IS NULL OR last_seen_scan_id != ?", scanId);
}

export async function getIndexedPhotoCount() {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ count: number }>(
    "SELECT COUNT(*) AS count FROM photos"
  );
  return row?.count ?? 0;
}

export type MetadataCandidatePhoto = {
  id: string;
  uri: string;
  filename: string;
  width: number;
  height: number;
  creationTime: number;
  fileSize: number;
};

export type MetadataCandidateGroup = {
  key: string;
  fileSize: number;
  width: number;
  height: number;
  photos: MetadataCandidatePhoto[];
};

export async function getMetadataDuplicateCandidates(): Promise<MetadataCandidateGroup[]> {
  const db = await getDatabase();
  const buckets = await db.getAllAsync<{
    file_size: number;
    width: number;
    height: number;
  }>(`
    SELECT file_size, width, height
    FROM photos
    WHERE file_size IS NOT NULL AND file_size > 0
      AND width > 0 AND height > 0
    GROUP BY file_size, width, height
    HAVING COUNT(*) > 1
    ORDER BY COUNT(*) DESC
    LIMIT 80
  `);

  const groups: MetadataCandidateGroup[] = [];
  for (const bucket of buckets) {
    const rows = await db.getAllAsync<{
      asset_id: string;
      uri: string;
      filename: string;
      width: number;
      height: number;
      creation_time: number;
      file_size: number;
    }>(`
      SELECT asset_id, uri, filename, width, height, creation_time, file_size
      FROM photos
      WHERE file_size = ? AND width = ? AND height = ?
      ORDER BY creation_time DESC
      LIMIT 40
    `, bucket.file_size, bucket.width, bucket.height);

    if (rows.length < 2) continue;
    groups.push({
      key: `${bucket.file_size}-${bucket.width}x${bucket.height}`,
      fileSize: bucket.file_size,
      width: bucket.width,
      height: bucket.height,
      photos: rows.map((row) => ({
        id: row.asset_id,
        uri: row.uri,
        filename: row.filename,
        width: row.width,
        height: row.height,
        creationTime: row.creation_time,
        fileSize: row.file_size
      }))
    });
  }
  return groups;
}
