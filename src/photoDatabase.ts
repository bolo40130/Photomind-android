import * as SQLite from "expo-sqlite";
import type { LocalPhoto } from "./usePhotoLibrary";

const DATABASE_NAME = "photomind.db";
const DATABASE_SCHEMA_VERSION = 2;
let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function ensureColumns(
  db: SQLite.SQLiteDatabase,
  table: string,
  definitions: Array<{ name: string; definition: string }>
) {
  const columns = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
  const known = new Set(columns.map((column) => column.name));
  for (const column of definitions) {
    if (known.has(column.name)) continue;
    await db.execAsync(`ALTER TABLE ${table} ADD COLUMN ${column.name} ${column.definition}`);
  }
}

// Older installations may have created these retry tables before their
// composite key was enforced. Adding columns alone does not recreate a SQLite
// primary key, so deduplicate legacy rows and install an explicit unique index.
async function ensureHashFailureKeys(
  db: SQLite.SQLiteDatabase,
  table: "photo_hash_failures" | "video_hash_failures",
  indexName: "photo_hash_failures_key" | "video_hash_failures_key"
) {
  await db.execAsync(`
    DELETE FROM ${table}
    WHERE rowid IN (
      SELECT older.rowid
      FROM ${table} older
      WHERE EXISTS (
        SELECT 1 FROM ${table} newer
        WHERE newer.scan_id = older.scan_id
          AND newer.asset_id = older.asset_id
          AND (
            COALESCE(newer.updated_at, 0) > COALESCE(older.updated_at, 0)
            OR (COALESCE(newer.updated_at, 0) = COALESCE(older.updated_at, 0) AND newer.rowid > older.rowid)
          )
      )
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ${indexName}
      ON ${table}(scan_id, asset_id);
  `);
}

async function getDatabase() {
  if (!databasePromise) {
    const initialization = (async () => {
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
          modification_time INTEGER NOT NULL DEFAULT 0,
          file_size INTEGER,
          content_hash TEXT,
          perceptual_hash TEXT,
          perceptual_error TEXT,
          indexed_at INTEGER NOT NULL,
          last_seen_scan_id TEXT
        );
        CREATE TABLE IF NOT EXISTS videos (
          asset_id TEXT PRIMARY KEY NOT NULL,
          uri TEXT NOT NULL,
          filename TEXT NOT NULL,
          width INTEGER NOT NULL,
          height INTEGER NOT NULL,
          creation_time INTEGER NOT NULL,
          modification_time INTEGER NOT NULL DEFAULT 0,
          duration REAL NOT NULL DEFAULT 0,
          file_size INTEGER,
          content_hash TEXT,
          indexed_at INTEGER NOT NULL,
          last_seen_scan_id TEXT
        );
        CREATE TABLE IF NOT EXISTS video_hash_failures (
          scan_id TEXT NOT NULL,
          asset_id TEXT NOT NULL,
          modification_time INTEGER NOT NULL,
          file_size INTEGER NOT NULL,
          width INTEGER NOT NULL,
          height INTEGER NOT NULL,
          duration REAL NOT NULL,
          error_message TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 1,
          next_retry_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY(scan_id, asset_id)
        );
        CREATE TABLE IF NOT EXISTS photo_hash_failures (
          scan_id TEXT NOT NULL,
          asset_id TEXT NOT NULL,
          modification_time INTEGER NOT NULL,
          file_size INTEGER NOT NULL,
          width INTEGER NOT NULL,
          height INTEGER NOT NULL,
          error_message TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 1,
          next_retry_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY(scan_id, asset_id)
        );
        CREATE TABLE IF NOT EXISTS scan_state (
          state_key TEXT PRIMARY KEY NOT NULL,
          state_value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS app_settings (
          setting_key TEXT PRIMARY KEY NOT NULL,
          setting_value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS pending_trash_operations (
          operation_id TEXT PRIMARY KEY NOT NULL,
          media_kind TEXT NOT NULL CHECK(media_kind IN ('photo','video')),
          asset_ids_json TEXT NOT NULL,
          media_uris_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);
      // Upgrade older local databases in place. CREATE TABLE IF NOT EXISTS does not
      // add columns to an existing table, so keep photo and video schemas explicit.
      await ensureColumns(db, "photos", [
        { name: "uri", definition: "TEXT NOT NULL DEFAULT ''" },
        { name: "filename", definition: "TEXT NOT NULL DEFAULT ''" },
        { name: "width", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "height", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "creation_time", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "modification_time", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "file_size", definition: "INTEGER" },
        { name: "content_hash", definition: "TEXT" },
        { name: "perceptual_hash", definition: "TEXT" },
        { name: "perceptual_error", definition: "TEXT" },
        { name: "indexed_at", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "last_seen_scan_id", definition: "TEXT" }
      ]);
      await ensureColumns(db, "videos", [
        { name: "uri", definition: "TEXT NOT NULL DEFAULT ''" },
        { name: "filename", definition: "TEXT NOT NULL DEFAULT ''" },
        { name: "width", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "height", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "creation_time", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "modification_time", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "duration", definition: "REAL NOT NULL DEFAULT 0" },
        { name: "file_size", definition: "INTEGER" },
        { name: "content_hash", definition: "TEXT" },
        { name: "indexed_at", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "last_seen_scan_id", definition: "TEXT" }
      ]);
      await ensureColumns(db, "photo_hash_failures", [
        { name: "scan_id", definition: "TEXT NOT NULL DEFAULT ''" },
        { name: "asset_id", definition: "TEXT NOT NULL DEFAULT ''" },
        { name: "modification_time", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "file_size", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "width", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "height", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "error_message", definition: "TEXT NOT NULL DEFAULT ''" },
        { name: "attempts", definition: "INTEGER NOT NULL DEFAULT 1" },
        { name: "next_retry_at", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "updated_at", definition: "INTEGER NOT NULL DEFAULT 0" }
      ]);
      await ensureColumns(db, "video_hash_failures", [
        { name: "scan_id", definition: "TEXT NOT NULL DEFAULT ''" },
        { name: "asset_id", definition: "TEXT NOT NULL DEFAULT ''" },
        { name: "modification_time", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "file_size", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "width", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "height", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "duration", definition: "REAL NOT NULL DEFAULT 0" },
        { name: "error_message", definition: "TEXT NOT NULL DEFAULT ''" },
        { name: "attempts", definition: "INTEGER NOT NULL DEFAULT 1" },
        { name: "next_retry_at", definition: "INTEGER NOT NULL DEFAULT 0" },
        { name: "updated_at", definition: "INTEGER NOT NULL DEFAULT 0" }
      ]);
      await ensureHashFailureKeys(db, "photo_hash_failures", "photo_hash_failures_key");
      await ensureHashFailureKeys(db, "video_hash_failures", "video_hash_failures_key");
      await db.execAsync(`
        CREATE INDEX IF NOT EXISTS videos_scan_size ON videos(last_seen_scan_id,file_size);
        CREATE INDEX IF NOT EXISTS videos_scan_hash ON videos(last_seen_scan_id,content_hash);
        CREATE INDEX IF NOT EXISTS videos_scan_time ON videos(last_seen_scan_id,creation_time DESC,asset_id ASC);
        CREATE INDEX IF NOT EXISTS video_hash_failures_retry
          ON video_hash_failures(scan_id, next_retry_at);
        CREATE INDEX IF NOT EXISTS photo_hash_failures_retry
          ON photo_hash_failures(scan_id, next_retry_at);
        CREATE INDEX IF NOT EXISTS photos_size_dimensions
          ON photos(file_size, width, height);
        CREATE INDEX IF NOT EXISTS photos_creation_time
          ON photos(creation_time);
        CREATE INDEX IF NOT EXISTS photos_scan_creation_asset
          ON photos(last_seen_scan_id, creation_time DESC, asset_id ASC);
        CREATE INDEX IF NOT EXISTS photos_scan_id
          ON photos(last_seen_scan_id);
        CREATE INDEX IF NOT EXISTS photos_perceptual_hash
          ON photos(last_seen_scan_id, perceptual_hash);
        CREATE INDEX IF NOT EXISTS photos_scan_content_hash
          ON photos(last_seen_scan_id, content_hash);
        CREATE INDEX IF NOT EXISTS photos_scan_size_dimensions
          ON photos(last_seen_scan_id, file_size, width, height);
      `);
      const schemaVersion = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
      if ((schemaVersion?.user_version ?? 0) < DATABASE_SCHEMA_VERSION) {
        await db.execAsync(`PRAGMA user_version = ${DATABASE_SCHEMA_VERSION}`);
      }
      return db;
    })();
    // Do not permanently cache a rejected initialization promise. A transient
    // SQLite open/migration failure must be retryable on the next database call.
    databasePromise = initialization.catch((error) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

export type PendingTrashOperation = {
  operationId: string;
  kind: "photo" | "video";
  assetIds: string[];
  mediaUris: string[];
  createdAt: number;
};

export async function createPendingTrashOperation(
  kind: "photo" | "video",
  assetIds: string[],
  mediaUris: string[]
): Promise<string> {
  const uniqueIds = Array.from(new Set(assetIds));
  if (uniqueIds.length === 0 || uniqueIds.length !== assetIds.length || mediaUris.length !== assetIds.length) {
    throw new Error("回收站操作记录不完整或包含重复媒体。");
  }
  const operationId = `trash-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const db = await getDatabase();
  await db.runAsync(
    "INSERT INTO pending_trash_operations(operation_id,media_kind,asset_ids_json,media_uris_json,created_at) VALUES(?,?,?,?,?)",
    operationId, kind, JSON.stringify(assetIds), JSON.stringify(mediaUris), Date.now()
  );
  return operationId;
}

export async function getPendingTrashOperations(): Promise<PendingTrashOperation[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    operation_id: string; media_kind: string; asset_ids_json: string;
    media_uris_json: string; created_at: number;
  }>("SELECT * FROM pending_trash_operations ORDER BY created_at ASC");
  return rows.map((row) => ({
    operationId: row.operation_id,
    kind: row.media_kind === "video" ? "video" : "photo",
    assetIds: JSON.parse(row.asset_ids_json) as string[],
    mediaUris: JSON.parse(row.media_uris_json) as string[],
    createdAt: row.created_at
  }));
}

export async function completePendingTrashOperation(operationId: string, confirmedAssetIds: string[]) {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<{ media_kind: string; asset_ids_json: string }>(
      "SELECT media_kind,asset_ids_json FROM pending_trash_operations WHERE operation_id=?",
      operationId
    );
    if (!row) return;
    const allowed = new Set(JSON.parse(row.asset_ids_json) as string[]);
    const confirmed = Array.from(new Set(confirmedAssetIds.filter((id) => allowed.has(id))));
    const table = row.media_kind === "video" ? "videos" : "photos";
    for (let offset = 0; offset < confirmed.length; offset += 400) {
      const batch = confirmed.slice(offset, offset + 400);
      if (batch.length === 0) continue;
      const placeholders = batch.map(() => "?").join(",");
      await db.runAsync(`DELETE FROM ${table} WHERE asset_id IN (${placeholders})`, ...batch);
    }
    await db.runAsync("DELETE FROM pending_trash_operations WHERE operation_id=?", operationId);
  });
}

export async function clearPendingTrashOperation(operationId: string) {
  const db = await getDatabase();
  await db.runAsync("DELETE FROM pending_trash_operations WHERE operation_id=?", operationId);
}

export type IndexedPhotoMetadata = {
  id: string;
  modificationTime: number;
  fileSize: number | null;
  width: number;
  height: number;
};

export async function getIndexedPhotoMetadata(assetIds: string[]): Promise<IndexedPhotoMetadata[]> {
  if (assetIds.length === 0) return [];
  const db = await getDatabase();
  const result: IndexedPhotoMetadata[] = [];
  const batchSize = 400;
  for (let offset = 0; offset < assetIds.length; offset += batchSize) {
    const batch = assetIds.slice(offset, offset + batchSize);
    const placeholders = batch.map(() => "?").join(", ");
    const rows = await db.getAllAsync<IndexedPhotoMetadata>(`
      SELECT asset_id AS id, modification_time AS modificationTime,
        file_size AS fileSize, width, height
      FROM photos
      WHERE asset_id IN (${placeholders})
    `, ...batch);
    result.push(...rows);
  }
  return result;
}

export async function savePhotoBatch(photos: LocalPhoto[], scanId: string) {
  if (photos.length === 0) return;
  const db = await getDatabase();
  const indexedAt = Date.now();

  await db.withTransactionAsync(async () => {
    for (const photo of photos) {
      await db.runAsync(
        `INSERT INTO photos (
          asset_id, uri, filename, width, height, creation_time,
          modification_time, file_size, indexed_at, last_seen_scan_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(asset_id) DO UPDATE SET
          uri = excluded.uri,
          filename = excluded.filename,
          width = excluded.width,
          height = excluded.height,
          creation_time = excluded.creation_time,
          content_hash = CASE
            WHEN photos.modification_time != excluded.modification_time
              OR photos.file_size IS NOT excluded.file_size
              OR photos.width != excluded.width
              OR photos.height != excluded.height
            THEN NULL ELSE photos.content_hash END,
          perceptual_hash = CASE
            WHEN photos.modification_time != excluded.modification_time
              OR photos.file_size IS NOT excluded.file_size
              OR photos.width != excluded.width
              OR photos.height != excluded.height
            THEN NULL ELSE photos.perceptual_hash END,
          perceptual_error = CASE
            WHEN photos.modification_time != excluded.modification_time
              OR photos.file_size IS NOT excluded.file_size
              OR photos.width != excluded.width
              OR photos.height != excluded.height
            THEN NULL ELSE photos.perceptual_error END,
          modification_time = excluded.modification_time,
          file_size = excluded.file_size,
          indexed_at = excluded.indexed_at,
          last_seen_scan_id = excluded.last_seen_scan_id`,
        photo.id,
        photo.uri,
        photo.filename,
        photo.width,
        photo.height,
        photo.creationTime,
        photo.modificationTime,
        photo.fileSize ?? null,
        indexedAt,
        scanId
      );
    }
  });
}

export async function getMediaUrisByIds(kind: "photo" | "video", assetIds: string[]): Promise<Array<{ id: string; uri: string }>> {
  const uniqueIds = Array.from(new Set(assetIds.filter((id) => typeof id === "string" && id.length > 0)));
  if (uniqueIds.length === 0) return [];
  const db = await getDatabase();
  const table = kind === "photo" ? "photos" : "videos";
  const results: Array<{ id: string; uri: string }> = [];
  for (let offset = 0; offset < uniqueIds.length; offset += 400) {
    const batch = uniqueIds.slice(offset, offset + 400);
    const placeholders = batch.map(() => "?").join(",");
    const rows = await db.getAllAsync<{ asset_id: string; uri: string }>(
      `SELECT asset_id,uri FROM ${table} WHERE asset_id IN (${placeholders})`,
      ...batch
    );
    results.push(...rows.map((row) => ({ id: row.asset_id, uri: row.uri })));
  }
  return results;
}

export async function removePhotosFromIndex(assetIds: string[]) {
  const uniqueIds = Array.from(new Set(assetIds.filter((id) => typeof id === "string" && id.length > 0)));
  if (uniqueIds.length === 0) return;

  const db = await getDatabase();
  // Keep each statement comfortably below SQLite's bind-parameter limit.
  const batchSize = 400;
  for (let offset = 0; offset < uniqueIds.length; offset += batchSize) {
    const batch = uniqueIds.slice(offset, offset + batchSize);
    const placeholders = batch.map(() => "?").join(", ");
    await db.runAsync(`DELETE FROM photos WHERE asset_id IN (${placeholders})`, ...batch);
  }
}

export async function completePhotoEnumeration(scanId: string, reconcileStale: boolean) {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    if (reconcileStale) {
      await db.runAsync(
        "DELETE FROM photos WHERE last_seen_scan_id IS NULL OR last_seen_scan_id != ?",
        scanId
      );
      // Retry metadata is retained only for unchanged assets in this generation.
      await db.runAsync(
        `DELETE FROM photo_hash_failures
         WHERE scan_id != ? OR NOT EXISTS (
           SELECT 1 FROM photos p
           WHERE p.asset_id=photo_hash_failures.asset_id
             AND p.last_seen_scan_id=photo_hash_failures.scan_id
             AND p.modification_time=photo_hash_failures.modification_time
             AND COALESCE(p.file_size,0)=photo_hash_failures.file_size
             AND p.width=photo_hash_failures.width
             AND p.height=photo_hash_failures.height
         )`,
        scanId
      );
    }
    // Commit stale reconciliation and both recovery markers atomically. If the
    // process dies, startup sees either the old complete generation or this one.
    await db.runAsync(
      "INSERT INTO scan_state(state_key,state_value) VALUES('pending_photo_hash_scan_id',?) ON CONFLICT(state_key) DO UPDATE SET state_value=excluded.state_value",
      scanId
    );
    await db.runAsync(
      "INSERT INTO scan_state(state_key,state_value) VALUES('last_completed_scan_id',?) ON CONFLICT(state_key) DO UPDATE SET state_value=excluded.state_value",
      scanId
    );
    await db.runAsync("DELETE FROM scan_state WHERE state_key IN ('active_scan_id','active_scan_count')");
  });
}

export async function removeStaleIndexedPhotos(scanId: string) {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    await db.runAsync("DELETE FROM photos WHERE last_seen_scan_id IS NULL OR last_seen_scan_id != ?", scanId);
    // Keep retry metadata only for assets still present in the completed generation.
    await db.runAsync(
      `DELETE FROM photo_hash_failures
       WHERE scan_id != ? OR NOT EXISTS (
         SELECT 1 FROM photos p
         WHERE p.asset_id=photo_hash_failures.asset_id
           AND p.last_seen_scan_id=photo_hash_failures.scan_id
           AND p.modification_time=photo_hash_failures.modification_time
           AND p.file_size=photo_hash_failures.file_size
           AND p.width=photo_hash_failures.width
           AND p.height=photo_hash_failures.height
       )`,
      scanId
    );
  });
}

export type InterruptedScan = { scanId: string; scannedCount: number };

export async function beginOrResumeScan(scanId: string) {
  const db = await getDatabase();
  await db.runAsync(
    "INSERT INTO scan_state (state_key, state_value) VALUES ('active_scan_id', ?) ON CONFLICT(state_key) DO UPDATE SET state_value = excluded.state_value",
    scanId
  );
  await db.runAsync(
    "INSERT INTO scan_state (state_key, state_value) VALUES ('active_scan_count', '0') ON CONFLICT(state_key) DO UPDATE SET state_value = '0'"
  );
}

export async function getInterruptedScan(): Promise<InterruptedScan | null> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ state_key: string; state_value: string }>(
    "SELECT state_key, state_value FROM scan_state WHERE state_key IN ('active_scan_id', 'active_scan_count')"
  );
  const values = new Map(rows.map((row) => [row.state_key, row.state_value]));
  const scanId = values.get("active_scan_id");
  if (!scanId) return null;
  const parsedCount = Number(values.get("active_scan_count") ?? "0");
  return { scanId, scannedCount: Number.isFinite(parsedCount) ? Math.max(0, parsedCount) : 0 };
}

export async function saveScanCheckpoint(scanId: string, scannedCount: number) {
  const db = await getDatabase();
  await db.runAsync(
    "UPDATE scan_state SET state_value = ? WHERE state_key = 'active_scan_count' AND EXISTS (SELECT 1 FROM scan_state WHERE state_key = 'active_scan_id' AND state_value = ?)",
    String(scannedCount),
    scanId
  );
}

export async function setLastCompletedScanId(scanId: string) {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "INSERT INTO scan_state (state_key, state_value) VALUES ('last_completed_scan_id', ?) ON CONFLICT(state_key) DO UPDATE SET state_value = excluded.state_value",
      scanId
    );
    await db.runAsync("DELETE FROM scan_state WHERE state_key IN ('active_scan_id', 'active_scan_count')");
  });
}

export async function getLastCompletedScanId() {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ state_value: string }>(
    "SELECT state_value FROM scan_state WHERE state_key = 'last_completed_scan_id'"
  );
  return row?.state_value ?? null;
}

export async function getIndexedPhotoCount(scanId: string): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ count: number }>(
    "SELECT COUNT(*) AS count FROM photos WHERE last_seen_scan_id=?",
    scanId
  );
  return row?.count ?? 0;
}

export async function getRecentIndexedPhotos(scanId: string, limit = 6): Promise<LocalPhoto[]> {
  const db = await getDatabase();
  return db.getAllAsync<LocalPhoto>(`
    SELECT asset_id AS id, uri, filename, width, height,
      creation_time AS creationTime, modification_time AS modificationTime,
      file_size AS fileSize
    FROM photos
    WHERE last_seen_scan_id=?
    ORDER BY creation_time DESC, asset_id ASC
    LIMIT ?
  `, scanId, Math.max(1, Math.min(24, Math.floor(limit))));
}

export async function getAppSetting(key: "home_recent_photos" | "video_thumbnails"): Promise<boolean | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ setting_value: string }>(
    "SELECT setting_value FROM app_settings WHERE setting_key=?",
    key
  );
  if (!row) return null;
  return row.setting_value === "true";
}

export async function setAppSetting(key: "home_recent_photos" | "video_thumbnails", value: boolean): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    "INSERT INTO app_settings(setting_key,setting_value) VALUES(?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value",
    key,
    value ? "true" : "false"
  );
}

export async function getAppSettingText(key: "video_folder_filter"): Promise<string | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ setting_value: string }>(
    "SELECT setting_value FROM app_settings WHERE setting_key=?",
    key
  );
  return row?.setting_value ?? null;
}

export async function setAppSettingText(key: "video_folder_filter", value: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    "INSERT INTO app_settings(setting_key,setting_value) VALUES(?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value",
    key,
    value
  );
}

export async function setPendingPhotoHashScanId(scanId: string) {
  const db = await getDatabase();
  await db.runAsync(
    "INSERT INTO scan_state(state_key,state_value) VALUES('pending_photo_hash_scan_id',?) ON CONFLICT(state_key) DO UPDATE SET state_value=excluded.state_value",
    scanId
  );
}

export async function getPendingPhotoHashScanId(): Promise<string | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ state_value: string }>(
    "SELECT state_value FROM scan_state WHERE state_key='pending_photo_hash_scan_id'"
  );
  return row?.state_value ?? null;
}

export async function clearPendingPhotoHashScanId(scanId: string) {
  const db = await getDatabase();
  await db.runAsync(
    "DELETE FROM scan_state WHERE state_key='pending_photo_hash_scan_id' AND state_value=?",
    scanId
  );
}

export async function getUnhashedCandidatePhotos(scanId: string, limit = 50) {
  const db = await getDatabase();
  return db.getAllAsync<{
    id: string;
    uri: string;
    filename: string;
    width: number;
    height: number;
    creationTime: number;
    modificationTime: number;
    fileSize: number;
  }>(`
    SELECT p.asset_id AS id, p.uri, p.filename, p.width, p.height,
      p.creation_time AS creationTime, p.modification_time AS modificationTime,
      COALESCE(p.file_size, 0) AS fileSize
    FROM photos p
    WHERE p.last_seen_scan_id = ?
      AND p.content_hash IS NULL
      AND EXISTS (
        SELECT 1 FROM photos q
        WHERE q.last_seen_scan_id = p.last_seen_scan_id
          AND q.asset_id != p.asset_id
          AND q.width = p.width
          AND q.height = p.height
          AND (
            (p.file_size IS NOT NULL AND p.file_size > 0 AND q.file_size = p.file_size)
            OR q.file_size IS NULL OR p.file_size IS NULL OR q.file_size <= 0
          )
      )
      AND NOT EXISTS (
        SELECT 1 FROM photo_hash_failures f
        WHERE f.scan_id=p.last_seen_scan_id AND f.asset_id=p.asset_id
          AND f.modification_time=p.modification_time AND f.file_size=COALESCE(p.file_size,0)
          AND f.width=p.width AND f.height=p.height AND f.next_retry_at>?
      )
    ORDER BY p.file_size DESC, p.asset_id ASC
    LIMIT ?
  `, scanId, Date.now(), limit);
}

export async function saveContentHash(assetId: string, hash: string, scanId: string) {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE photos SET content_hash = ? WHERE asset_id = ? AND last_seen_scan_id = ?",
      hash, assetId, scanId
    );
    await db.runAsync(
      "DELETE FROM photo_hash_failures WHERE scan_id=? AND asset_id=?",
      scanId, assetId
    );
  });
}

export async function savePhotoHashFailure(
  photo: { id: string; modificationTime: number; fileSize: number; width: number; height: number },
  scanId: string,
  error: unknown
) {
  const db = await getDatabase();
  const previous = await db.getFirstAsync<{ attempts: number }>(
    `SELECT attempts FROM photo_hash_failures
     WHERE scan_id=? AND asset_id=? AND modification_time=? AND file_size=?
       AND width=? AND height=?`,
    scanId, photo.id, photo.modificationTime, photo.fileSize, photo.width, photo.height
  );
  const attempts = (previous?.attempts ?? 0) + 1;
  const delayMs = attempts === 1 ? 60_000 : attempts === 2 ? 5 * 60_000
    : attempts === 3 ? 30 * 60_000 : 6 * 60 * 60 * 1000;
  const message = error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500);
  await db.runAsync(
    `INSERT INTO photo_hash_failures (
      scan_id,asset_id,modification_time,file_size,width,height,error_message,
      attempts,next_retry_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(scan_id,asset_id) DO UPDATE SET
      modification_time=excluded.modification_time,file_size=excluded.file_size,
      width=excluded.width,height=excluded.height,error_message=excluded.error_message,
      attempts=excluded.attempts,next_retry_at=excluded.next_retry_at,updated_at=excluded.updated_at`,
    scanId, photo.id, photo.modificationTime, photo.fileSize, photo.width, photo.height,
    message, attempts, Date.now()+delayMs, Date.now()
  );
}

export async function getPhotoHashFailureCount(scanId: string): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM photo_hash_failures f
     INNER JOIN photos p ON p.asset_id=f.asset_id
       AND p.last_seen_scan_id=f.scan_id
       AND p.modification_time=f.modification_time
       AND COALESCE(p.file_size,0)=f.file_size AND p.width=f.width AND p.height=f.height
     WHERE f.scan_id=?
       AND EXISTS (SELECT 1 FROM photos peer WHERE peer.last_seen_scan_id=p.last_seen_scan_id
         AND peer.width=p.width AND peer.height=p.height
         AND peer.asset_id!=p.asset_id
         AND (peer.file_size=p.file_size OR peer.file_size IS NULL OR p.file_size IS NULL OR peer.file_size<=0))`,
    scanId
  );
  return row?.count ?? 0;
}

export async function getUnhashedPerceptualPhotos(scanId: string, limit = 30) {
  const db = await getDatabase();
  return db.getAllAsync<{ id: string; uri: string }>(`
    SELECT asset_id AS id, uri
    FROM photos
    WHERE last_seen_scan_id = ?
      AND perceptual_hash IS NULL
      AND perceptual_error IS NULL
      AND width > 0 AND height > 0
      AND (
        content_hash IS NULL OR NOT EXISTS (
          SELECT 1
          FROM photos AS duplicate
          WHERE duplicate.last_seen_scan_id = photos.last_seen_scan_id
            AND duplicate.content_hash = photos.content_hash
            AND duplicate.asset_id != photos.asset_id
        )
      )
    ORDER BY creation_time DESC
    LIMIT ?
  `, scanId, limit);
}

export async function savePerceptualHash(assetId: string, hash: string, scanId: string) {
  const db = await getDatabase();
  await db.runAsync(
    "UPDATE photos SET perceptual_hash = ? WHERE asset_id = ? AND last_seen_scan_id = ?",
    hash,
    assetId,
    scanId
  );
}

export async function markPerceptualHashError(assetId: string, message: string, scanId: string) {
  const db = await getDatabase();
  await db.runAsync(
    "UPDATE photos SET perceptual_error = ? WHERE asset_id = ? AND last_seen_scan_id = ? AND perceptual_hash IS NULL",
    message.slice(0, 300),
    assetId,
    scanId
  );
}

export async function resetPerceptualHashErrors(scanId: string) {
  const db = await getDatabase();
  await db.runAsync(
    "UPDATE photos SET perceptual_error = NULL WHERE last_seen_scan_id = ? AND perceptual_hash IS NULL",
    scanId
  );
}

export type PerceptualHashRecord = {
  id: string;
  creationTime: number;
  perceptualHash: string;
};

export async function getPerceptualHashRecordsPage(
  scanId: string,
  limit = 500,
  cursor?: { creationTime: number; id: string }
) {
  const db = await getDatabase();
  const cursorClause = cursor
    ? "AND (creation_time < ? OR (creation_time = ? AND asset_id > ?))"
    : "";
  const params = cursor
    ? [scanId, cursor.creationTime, cursor.creationTime, cursor.id, limit]
    : [scanId, limit];
  return db.getAllAsync<PerceptualHashRecord>(`
    SELECT asset_id AS id, creation_time AS creationTime,
      perceptual_hash AS perceptualHash
    FROM photos
    WHERE last_seen_scan_id = ?
      AND perceptual_hash IS NOT NULL
      AND (
        content_hash IS NULL OR NOT EXISTS (
          SELECT 1
          FROM photos AS duplicate
          WHERE duplicate.last_seen_scan_id = photos.last_seen_scan_id
            AND duplicate.content_hash = photos.content_hash
            AND duplicate.asset_id != photos.asset_id
        )
      )
      ${cursorClause}
    ORDER BY creation_time DESC, asset_id ASC
    LIMIT ?
  `, ...params);
}

export async function getPhotosByIds(assetIds: string[]): Promise<MetadataCandidatePhoto[]> {
  if (assetIds.length === 0) return [];
  const db = await getDatabase();
  const result: MetadataCandidatePhoto[] = [];
  const batchSize = 400;
  for (let offset = 0; offset < assetIds.length; offset += batchSize) {
    const batch = assetIds.slice(offset, offset + batchSize);
    const placeholders = batch.map(() => "?").join(", ");
    const rows = await db.getAllAsync<{
      id: string;
      uri: string;
      filename: string;
      width: number;
      height: number;
      creationTime: number;
      fileSize: number | null;
    }>(`
      SELECT asset_id AS id, uri, filename, width, height,
        creation_time AS creationTime, file_size AS fileSize
      FROM photos
      WHERE asset_id IN (${placeholders})
    `, ...batch);
    result.push(...rows.map((row) => ({ ...row, fileSize: row.fileSize ?? 0 })));
  }
  return result;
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
  totalCount: number;
  photos: MetadataCandidatePhoto[];
};

export async function getMetadataDuplicateCandidates(scanId: string): Promise<MetadataCandidateGroup[]> {
  const db = await getDatabase();
  // Keep this compatible with older Android SQLite builds: correlated indexed
  // rank checks avoid requiring SQLite window-function support.
  const rows = await db.getAllAsync<{
    file_size: number; width: number; height: number; asset_id: string;
    uri: string; filename: string; creation_time: number; total_count: number;
  }>(`
    WITH eligible_buckets AS (
      SELECT file_size, width, height, COUNT(*) AS bucket_count
      FROM photos
      WHERE last_seen_scan_id = ? AND file_size IS NOT NULL AND file_size > 0
        AND width > 0 AND height > 0
      GROUP BY file_size, width, height
      HAVING COUNT(*) > 1
        AND SUM(CASE WHEN content_hash IS NULL THEN 1 ELSE 0 END) > 0
      ORDER BY bucket_count DESC, file_size DESC, width DESC, height DESC
    )
    SELECT p.file_size, p.width, p.height, p.asset_id, p.uri, p.filename, p.creation_time,
      (SELECT COUNT(*) FROM photos total
       WHERE total.last_seen_scan_id = p.last_seen_scan_id
         AND total.file_size = p.file_size AND total.width = p.width AND total.height = p.height
      ) AS total_count
    FROM photos p
    INNER JOIN eligible_buckets b
      ON b.file_size = p.file_size AND b.width = p.width AND b.height = p.height
    WHERE p.last_seen_scan_id = ?
      AND (
        SELECT COUNT(*)
        FROM photos ranked
        WHERE ranked.last_seen_scan_id = p.last_seen_scan_id
          AND ranked.file_size = p.file_size
          AND ranked.width = p.width
          AND ranked.height = p.height
          AND (
            ranked.creation_time > p.creation_time
            OR (ranked.creation_time = p.creation_time AND ranked.asset_id < p.asset_id)
          )
      ) < 40
    ORDER BY p.file_size DESC, p.width DESC, p.height DESC,
      p.creation_time DESC, p.asset_id ASC
  `, scanId, scanId);

  const groups = new Map<string, MetadataCandidateGroup>();
  for (const row of rows) {
    const key = `${row.file_size}-${row.width}x${row.height}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, fileSize: row.file_size, width: row.width, height: row.height, totalCount: row.total_count, photos: [] };
      groups.set(key, group);
    }
    group.photos.push({
      id: row.asset_id, uri: row.uri, filename: row.filename,
      width: row.width, height: row.height,
      creationTime: row.creation_time, fileSize: row.file_size
    });
  }
  return Array.from(groups.values()).filter((group) => group.photos.length > 1);
}

export async function getExactDuplicateGroups(scanId: string): Promise<MetadataCandidateGroup[]> {
  const db = await getDatabase();
  // One bounded query replaces the previous per-hash N+1 query loop.
  const rows = await db.getAllAsync<{
    content_hash: string; asset_id: string; uri: string; filename: string;
    width: number; height: number; creation_time: number; file_size: number; total_count: number;
  }>(`
    WITH eligible_hashes AS (
      SELECT content_hash, COUNT(*) AS hash_count
      FROM photos
      WHERE last_seen_scan_id = ? AND content_hash IS NOT NULL
      GROUP BY content_hash
      HAVING COUNT(*) > 1
      ORDER BY hash_count DESC, content_hash ASC
    )
    SELECT p.content_hash, p.asset_id, p.uri, p.filename, p.width, p.height,
      p.creation_time, p.file_size,
      (SELECT COUNT(*) FROM photos total
       WHERE total.last_seen_scan_id = p.last_seen_scan_id
         AND total.content_hash = p.content_hash
      ) AS total_count
    FROM photos p
    INNER JOIN eligible_hashes h ON h.content_hash = p.content_hash
    WHERE p.last_seen_scan_id = ?
      AND (
        SELECT COUNT(*)
        FROM photos ranked
        WHERE ranked.last_seen_scan_id = p.last_seen_scan_id
          AND ranked.content_hash = p.content_hash
          AND (
            ranked.creation_time > p.creation_time
            OR (ranked.creation_time = p.creation_time AND ranked.asset_id < p.asset_id)
          )
      ) < 40
    ORDER BY p.content_hash ASC, p.creation_time DESC, p.asset_id ASC
  `, scanId, scanId);

  const groups = new Map<string, MetadataCandidateGroup>();
  for (const row of rows) {
    let group = groups.get(row.content_hash);
    if (!group) {
      group = {
        key: row.content_hash, fileSize: row.file_size ?? 0,
        width: row.width, height: row.height, totalCount: row.total_count, photos: []
      };
      groups.set(row.content_hash, group);
    }
    group.photos.push({
      id: row.asset_id, uri: row.uri, filename: row.filename,
      width: row.width, height: row.height,
      creationTime: row.creation_time, fileSize: row.file_size ?? 0
    });
  }
  return Array.from(groups.values()).filter((group) => group.photos.length > 1);
}


export async function getDuplicateGroupPhotosPage(
  scanId: string,
  groupKey: string,
  kind: "exact" | "candidate",
  offset: number,
  limit = 24
): Promise<MetadataCandidatePhoto[]> {
  const db = await getDatabase();
  const predicate = kind === "exact"
    ? "content_hash = ?"
    : "file_size || '-' || width || 'x' || height = ?";
  const rows = await db.getAllAsync<{
    id: string; uri: string; filename: string; width: number;
    height: number; creationTime: number; fileSize: number | null;
  }>(`
    SELECT asset_id AS id, uri, filename, width, height,
      creation_time AS creationTime, file_size AS fileSize
    FROM photos
    WHERE last_seen_scan_id = ? AND ${predicate}
    ORDER BY creation_time DESC, asset_id ASC
    LIMIT ? OFFSET ?
  `, scanId, groupKey, limit, Math.max(0, offset));
  return rows.map((row) => ({ ...row, fileSize: row.fileSize ?? 0 }));
}

export type BurstCandidateGroup = {
  key: string;
  width: number;
  height: number;
  startTime: number;
  endTime: number;
  photoIds: string[];
  totalCount: number;
  photos: MetadataCandidatePhoto[];
};

export async function getBurstCandidateGroups(scanId: string): Promise<BurstCandidateGroup[]> {
  const db = await getDatabase();
  const pageSize = 500;
  const maxGapMs = 2500;
  let cursor: { width: number; height: number; creationTime: number; id: string } | undefined;
  let currentIds: string[] = [];
  let currentWidth = 0;
  let currentHeight = 0;
  let currentStartTime = 0;
  let previousTime = 0;
  const references: Omit<BurstCandidateGroup, "photos">[] = [];

  const finishGroup = () => {
    if (currentIds.length >= 3 && references.length < 100) {
      references.push({
        key: `burst-${currentIds[0]}`,
        width: currentWidth,
        height: currentHeight,
        startTime: currentStartTime,
        endTime: previousTime,
        photoIds: currentIds,
        totalCount: currentIds.length
      });
    }
    currentIds = [];
  };

  while (references.length < 100) {
    const cursorClause = cursor
      ? `AND (
          width > ? OR
          (width = ? AND height > ?) OR
          (width = ? AND height = ? AND (
            creation_time > ? OR (creation_time = ? AND asset_id > ?)
          ))
        )`
      : "";
    const params = cursor
      ? [scanId, cursor.width, cursor.width, cursor.height, cursor.width, cursor.height,
          cursor.creationTime, cursor.creationTime, cursor.id, pageSize]
      : [scanId, pageSize];
    const rows = await db.getAllAsync<{
      id: string;
      width: number;
      height: number;
      creationTime: number;
    }>(`
      SELECT asset_id AS id, width, height, creation_time AS creationTime
      FROM photos
      WHERE last_seen_scan_id = ? AND creation_time > 0
      ${cursorClause}
      ORDER BY width ASC, height ASC, creation_time ASC, asset_id ASC
      LIMIT ?
    `, ...params);

    if (rows.length === 0) break;
    for (const row of rows) {
      const sameSequence = currentIds.length > 0
        && row.width === currentWidth
        && row.height === currentHeight
        && row.creationTime >= previousTime
        && row.creationTime - previousTime <= (row.creationTime > 100_000_000_000 ? maxGapMs : maxGapMs / 1000);

      if (!sameSequence) {
        finishGroup();
        if (references.length >= 100) break;
        currentWidth = row.width;
        currentHeight = row.height;
        currentStartTime = row.creationTime;
      }
      currentIds.push(row.id);
      previousTime = row.creationTime;
    }
    const last = rows[rows.length - 1];
    cursor = { width: last.width, height: last.height, creationTime: last.creationTime, id: last.id };
    if (rows.length < pageSize || references.length >= 100) break;
  }

  finishGroup();
  const displayIds = references.flatMap((group) => group.photoIds.slice(0, 24));
  const loadedPhotos = await getPhotosByIds(displayIds);
  const byId = new Map(loadedPhotos.map((photo) => [photo.id, photo]));
  return references.map((group) => ({
    ...group,
    photos: group.photoIds.slice(0, 24)
      .map((id) => byId.get(id))
      .filter((photo): photo is MetadataCandidatePhoto => photo !== undefined)
  }));
}


// Video duplicates use a separate index and scan generation from photos.
export type LocalVideoRecord = {
  id: string;
  uri: string;
  filename: string;
  width: number;
  height: number;
  creationTime: number;
  modificationTime: number;
  duration: number;
  fileSize?: number;
};

export type VideoDuplicateItem = LocalVideoRecord & { fileSize: number };
export type VideoDuplicateGroup = {
  key: string;
  fileSize: number;
  totalCount: number;
  videos: VideoDuplicateItem[];
};

export async function getIndexedVideoMetadata(ids: string[]) {
  if (ids.length === 0) return [];
  const db = await getDatabase();
  const result: { id: string; modificationTime: number; fileSize: number | null; width: number; height: number; duration: number }[] = [];
  for (let offset = 0; offset < ids.length; offset += 400) {
    const batch = ids.slice(offset, offset + 400);
    const placeholders = batch.map(() => "?").join(",");
    const rows = await db.getAllAsync<{ id: string; modificationTime: number; fileSize: number | null; width: number; height: number; duration: number }>(
      `SELECT asset_id AS id, modification_time AS modificationTime, file_size AS fileSize, width, height, duration FROM videos WHERE asset_id IN (${placeholders})`,
      ...batch
    );
    result.push(...rows);
  }
  return result;
}

export async function saveVideoBatch(videos: LocalVideoRecord[], scanId: string) {
  if (videos.length === 0) return;
  const db = await getDatabase();
  const indexedAt = Date.now();
  await db.withTransactionAsync(async () => {
    for (const video of videos) {
      await db.runAsync(
        `INSERT INTO videos (asset_id,uri,filename,width,height,creation_time,modification_time,duration,file_size,indexed_at,last_seen_scan_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(asset_id) DO UPDATE SET
          uri=excluded.uri, filename=excluded.filename, width=excluded.width, height=excluded.height,
          creation_time=excluded.creation_time, modification_time=excluded.modification_time,
          duration=excluded.duration, file_size=excluded.file_size, indexed_at=excluded.indexed_at,
          last_seen_scan_id=excluded.last_seen_scan_id,
          content_hash=CASE WHEN videos.modification_time != excluded.modification_time
            OR videos.file_size IS NOT excluded.file_size OR videos.duration != excluded.duration
            THEN NULL ELSE videos.content_hash END`,
        video.id,video.uri,video.filename,video.width,video.height,video.creationTime,
        video.modificationTime,video.duration,video.fileSize ?? null,indexedAt,scanId
      );
    }
  });
}

export async function removeStaleIndexedVideos(scanId: string) {
  const db = await getDatabase();
  await db.runAsync("DELETE FROM videos WHERE last_seen_scan_id IS NOT ?", scanId);
}

// Preserve the last completed video index while a new generation is being
// enumerated. The backup survives process death and is restored on next launch
// unless the new generation reached the hash-stage recovery checkpoint.
export async function beginVideoScanBackup() {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    await db.execAsync("CREATE TABLE IF NOT EXISTS videos_scan_backup AS SELECT * FROM videos WHERE 0");
    await db.runAsync("DELETE FROM videos_scan_backup");
    await db.runAsync("INSERT INTO videos_scan_backup SELECT * FROM videos");
    const previousCompleted = await db.getFirstAsync<{state_value:string}>(
      "SELECT state_value FROM scan_state WHERE state_key='last_completed_video_scan_id'"
    );
    const previousPending = await db.getFirstAsync<{state_value:string}>(
      "SELECT state_value FROM scan_state WHERE state_key='pending_video_hash_scan_id'"
    );
    await db.runAsync(
      "INSERT INTO scan_state(state_key,state_value) VALUES('video_scan_backup_completed_id',?) ON CONFLICT(state_key) DO UPDATE SET state_value=excluded.state_value",
      previousCompleted?.state_value ?? ""
    );
    await db.runAsync(
      "INSERT INTO scan_state(state_key,state_value) VALUES('video_scan_backup_pending_id',?) ON CONFLICT(state_key) DO UPDATE SET state_value=excluded.state_value",
      previousPending?.state_value ?? ""
    );
    await db.runAsync(
      "INSERT INTO scan_state(state_key,state_value) VALUES('video_scan_backup_active','1') ON CONFLICT(state_key) DO UPDATE SET state_value='1'"
    );
  });
}

export async function recoverVideoScanBackup() {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    const marker = await db.getFirstAsync<{ state_value: string }>(
      "SELECT state_value FROM scan_state WHERE state_key='video_scan_backup_active'"
    );
    if (!marker) return;

    const currentPending = await db.getFirstAsync<{state_value:string}>(
      "SELECT state_value FROM scan_state WHERE state_key='pending_video_hash_scan_id'"
    );
    const backupPending = await db.getFirstAsync<{state_value:string}>(
      "SELECT state_value FROM scan_state WHERE state_key='video_scan_backup_pending_id'"
    );
    // A changed pending ID means enumeration reached its durable checkpoint;
    // keep the new generation and simply retire the old snapshot.
    if ((currentPending?.state_value ?? "") !== (backupPending?.state_value ?? "")) {
      await db.runAsync("DELETE FROM videos_scan_backup");
    } else {
      await db.execAsync("CREATE TABLE IF NOT EXISTS videos_scan_backup AS SELECT * FROM videos WHERE 0");
      await db.runAsync("DELETE FROM videos");
      await db.runAsync("INSERT INTO videos SELECT * FROM videos_scan_backup");
      const previousCompleted = await db.getFirstAsync<{state_value:string}>(
        "SELECT state_value FROM scan_state WHERE state_key='video_scan_backup_completed_id'"
      );
      const previousPending = await db.getFirstAsync<{state_value:string}>(
        "SELECT state_value FROM scan_state WHERE state_key='video_scan_backup_pending_id'"
      );
      if (previousCompleted?.state_value) {
        await db.runAsync(
          "INSERT INTO scan_state(state_key,state_value) VALUES('last_completed_video_scan_id',?) ON CONFLICT(state_key) DO UPDATE SET state_value=excluded.state_value",
          previousCompleted.state_value
        );
      } else {
        await db.runAsync("DELETE FROM scan_state WHERE state_key='last_completed_video_scan_id'");
      }
      if (previousPending?.state_value) {
        await db.runAsync(
          "INSERT INTO scan_state(state_key,state_value) VALUES('pending_video_hash_scan_id',?) ON CONFLICT(state_key) DO UPDATE SET state_value=excluded.state_value",
          previousPending.state_value
        );
      } else {
        await db.runAsync("DELETE FROM scan_state WHERE state_key='pending_video_hash_scan_id'");
      }
      await db.runAsync("DELETE FROM videos_scan_backup");
    }
    await db.runAsync(
      "DELETE FROM scan_state WHERE state_key IN ('video_scan_backup_active','video_scan_backup_completed_id','video_scan_backup_pending_id')"
    );
  });
}

export async function discardVideoScanBackup() {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    await db.runAsync("DELETE FROM videos_scan_backup");
    await db.runAsync("DELETE FROM scan_state WHERE state_key IN ('video_scan_backup_active','video_scan_backup_completed_id','video_scan_backup_pending_id')");
  });
}


export async function getUnhashedVideoCandidates(scanId: string, limit = 40): Promise<VideoDuplicateItem[]> {
  const db = await getDatabase();
  const now = Date.now();
  return db.getAllAsync<VideoDuplicateItem>(
    `SELECT v.asset_id AS id,v.uri,v.filename,v.width,v.height,v.creation_time AS creationTime,
      v.modification_time AS modificationTime,v.duration,COALESCE(v.file_size,0) AS fileSize
     FROM videos v
     WHERE v.last_seen_scan_id=? AND v.content_hash IS NULL
       AND EXISTS (SELECT 1 FROM videos peer WHERE peer.last_seen_scan_id=v.last_seen_scan_id
         AND peer.asset_id!=v.asset_id
         AND (
           (v.file_size IS NOT NULL AND v.file_size>0 AND peer.file_size=v.file_size)
           OR ((v.file_size IS NULL OR v.file_size<=0 OR peer.file_size IS NULL OR peer.file_size<=0)
             AND peer.width=v.width AND peer.height=v.height AND peer.duration=v.duration)
         ))
       AND NOT EXISTS (
         SELECT 1 FROM video_hash_failures f
         WHERE f.scan_id=v.last_seen_scan_id AND f.asset_id=v.asset_id
           AND f.modification_time=v.modification_time AND f.file_size=COALESCE(v.file_size,0)
           AND f.width=v.width AND f.height=v.height AND f.duration=v.duration
           AND f.next_retry_at>?
       )
     ORDER BY v.file_size DESC,v.asset_id ASC LIMIT ?`,
    scanId,now,limit
  );
}

export async function saveVideoContentHash(id: string, digest: string, scanId: string) {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE videos SET content_hash=? WHERE asset_id=? AND last_seen_scan_id=?",
      digest,id,scanId
    );
    await db.runAsync(
      "DELETE FROM video_hash_failures WHERE scan_id=? AND asset_id=?",
      scanId,id
    );
  });
}

export async function saveVideoHashFailure(video: VideoDuplicateItem, scanId: string, error: unknown) {
  const db = await getDatabase();
  const previous = await db.getFirstAsync<{ attempts: number }>(
    `SELECT attempts FROM video_hash_failures
     WHERE scan_id=? AND asset_id=? AND modification_time=? AND file_size=?
       AND width=? AND height=? AND duration=?`,
    scanId,video.id,video.modificationTime,video.fileSize,video.width,video.height,video.duration
  );
  const attempts = (previous?.attempts ?? 0) + 1;
  const delayMs = Math.min(6 * 60 * 60 * 1000, attempts === 1 ? 60_000 : attempts === 2 ? 5 * 60_000 : attempts === 3 ? 30 * 60_000 : 6 * 60 * 60 * 1000);
  const message = error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500);
  await db.runAsync(
    `INSERT INTO video_hash_failures (
      scan_id,asset_id,modification_time,file_size,width,height,duration,
      error_message,attempts,next_retry_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(scan_id,asset_id) DO UPDATE SET
      modification_time=excluded.modification_time,file_size=excluded.file_size,
      width=excluded.width,height=excluded.height,duration=excluded.duration,
      error_message=excluded.error_message,attempts=excluded.attempts,
      next_retry_at=excluded.next_retry_at,updated_at=excluded.updated_at`,
    scanId,video.id,video.modificationTime,video.fileSize,video.width,video.height,video.duration,
    message,attempts,Date.now()+delayMs,Date.now()
  );
}

export async function getVideoHashFailureCount(scanId: string): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM video_hash_failures f
     INNER JOIN videos v ON v.asset_id=f.asset_id
       AND v.last_seen_scan_id=f.scan_id
       AND v.modification_time=f.modification_time
       AND COALESCE(v.file_size,0)=f.file_size
       AND v.width=f.width AND v.height=f.height AND v.duration=f.duration
     WHERE f.scan_id=?
       AND EXISTS (SELECT 1 FROM videos peer WHERE peer.last_seen_scan_id=v.last_seen_scan_id
         AND peer.asset_id!=v.asset_id
         AND ((v.file_size>0 AND peer.file_size=v.file_size)
           OR ((v.file_size IS NULL OR v.file_size<=0 OR peer.file_size IS NULL OR peer.file_size<=0)
             AND peer.width=v.width AND peer.height=v.height AND peer.duration=v.duration))`,
    scanId
  );
  return row?.count ?? 0;
}

export async function getExactDuplicateVideoGroups(scanId: string): Promise<VideoDuplicateGroup[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    content_hash:string; asset_id:string; uri:string; filename:string; width:number; height:number;
    creation_time:number; modification_time:number; duration:number; file_size:number; total_count:number;
  }>(
    `WITH eligible AS (
      SELECT content_hash,COUNT(*) AS n FROM videos
      WHERE last_seen_scan_id=? AND content_hash IS NOT NULL
      GROUP BY content_hash HAVING COUNT(*)>1
      ORDER BY n DESC,content_hash ASC
    ), ranked AS (
      SELECT v.content_hash,v.asset_id,v.uri,v.filename,v.width,v.height,v.creation_time,
        v.modification_time,v.duration,v.file_size,
        COUNT(*) OVER (PARTITION BY v.content_hash) AS total_count,
        ROW_NUMBER() OVER (PARTITION BY v.content_hash ORDER BY v.creation_time DESC,v.asset_id ASC) AS row_number
      FROM videos v INNER JOIN eligible e ON e.content_hash=v.content_hash
      WHERE v.last_seen_scan_id=?
    )
    SELECT content_hash,asset_id,uri,filename,width,height,creation_time,modification_time,
      duration,file_size,total_count
    FROM ranked WHERE row_number<=24
    ORDER BY content_hash,row_number`,
    scanId,scanId
  );
  const groups=new Map<string,VideoDuplicateGroup>();
  for(const row of rows){
    let group=groups.get(row.content_hash);
    if(!group){group={key:row.content_hash,fileSize:row.file_size,totalCount:row.total_count,videos:[]};groups.set(row.content_hash,group);}
    group.videos.push({id:row.asset_id,uri:row.uri,filename:row.filename,width:row.width,height:row.height,
      creationTime:row.creation_time,modificationTime:row.modification_time,duration:row.duration,fileSize:row.file_size});
  }
  return Array.from(groups.values());
}

export async function getMoreDuplicateVideoItems(scanId: string, contentHash: string, offset: number, limit = 24): Promise<VideoDuplicateItem[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    asset_id:string; uri:string; filename:string; width:number; height:number;
    creation_time:number; modification_time:number; duration:number; file_size:number;
  }>(
    `SELECT asset_id,uri,filename,width,height,creation_time,modification_time,duration,file_size
     FROM videos WHERE last_seen_scan_id=? AND content_hash=?
     ORDER BY creation_time DESC,asset_id ASC LIMIT ? OFFSET ?`,
    scanId,contentHash,limit,offset
  );
  return rows.map((row)=>({
    id:row.asset_id,uri:row.uri,filename:row.filename,width:row.width,height:row.height,
    creationTime:row.creation_time,modificationTime:row.modification_time,duration:row.duration,fileSize:row.file_size
  }));
}

export async function getIndexedVideoCount(scanId: string): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ count: number }>(
    "SELECT COUNT(*) AS count FROM videos WHERE last_seen_scan_id=?",
    scanId
  );
  return row?.count ?? 0;
}

export async function getLastCompletedVideoScanId() {
  const db=await getDatabase();
  const row=await db.getFirstAsync<{state_value:string}>("SELECT state_value FROM scan_state WHERE state_key='last_completed_video_scan_id'");
  return row?.state_value ?? null;
}

export async function setLastCompletedVideoScanId(scanId:string) {
  const db=await getDatabase();
  await db.runAsync("INSERT INTO scan_state(state_key,state_value) VALUES('last_completed_video_scan_id',?) ON CONFLICT(state_key) DO UPDATE SET state_value=excluded.state_value",scanId);
}

export async function setPendingVideoHashScanId(scanId: string) {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "INSERT INTO scan_state(state_key,state_value) VALUES('pending_video_hash_scan_id',?) ON CONFLICT(state_key) DO UPDATE SET state_value=excluded.state_value",
      scanId
    );
    // A new fully enumerated generation supersedes retry records from older scans.
    await db.runAsync("DELETE FROM video_hash_failures WHERE scan_id != ?", scanId);
  });
}

export async function getPendingVideoHashScanId(): Promise<string | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ state_value: string }>(
    "SELECT state_value FROM scan_state WHERE state_key='pending_video_hash_scan_id'"
  );
  return row?.state_value ?? null;
}

export async function clearPendingVideoHashScanId(scanId: string) {
  const db = await getDatabase();
  await db.runAsync(
    "DELETE FROM scan_state WHERE state_key='pending_video_hash_scan_id' AND state_value=?",
    scanId
  );
}


export async function removeVideosFromIndex(assetIds: string[]) {
  const uniqueIds = Array.from(new Set(assetIds.filter((id) => typeof id === "string" && id.length > 0)));
  if (uniqueIds.length === 0) return;
  const db = await getDatabase();
  for (let offset = 0; offset < uniqueIds.length; offset += 400) {
    const batch = uniqueIds.slice(offset, offset + 400);
    const placeholders = batch.map(() => "?").join(",");
    await db.runAsync(`DELETE FROM videos WHERE asset_id IN (${placeholders})`, ...batch);
  }
}


export async function getVideoMetadataCandidates(scanId: string): Promise<VideoDuplicateItem[]> {
  const db = await getDatabase();
  return db.getAllAsync<VideoDuplicateItem>(
    `SELECT asset_id AS id,uri,filename,width,height,creation_time AS creationTime,
      modification_time AS modificationTime,duration,COALESCE(file_size,0) AS fileSize
     FROM videos WHERE last_seen_scan_id=? ORDER BY asset_id ASC`,
    scanId
  );
}
