package com.photomind.features

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.content.ContentUris
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.MediaMetadataRetriever
import android.util.Base64
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.exifinterface.media.ExifInterface
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.util.Locale

private const val TRASH_REQUEST_LIMIT = 500

class PhotoFeaturesModule : Module() {
  private val trashRequestLock = Any()
  private var nextTrashRequestCode = Math.floorMod(System.nanoTime(), 50000L).toInt() + 10000
  private var pendingTrashRequestCode: Int? = null
  private var pendingTrashPromise: Promise? = null
  private var pendingTrashAssetIds: List<String> = emptyList()
  private var pendingTrashMediaUris: List<String> = emptyList()
  private var pendingVideoTrashPromise: Promise? = null
  private var pendingVideoTrashAssetIds: List<String> = emptyList()
  private var pendingVideoTrashMediaUris: List<String> = emptyList()

  override fun definition() = ModuleDefinition {
    Name("PhotoFeatures")

    Function("getMediaPermissionStatus") { mediaKind: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      val fullPermission = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> when (mediaKind) {
          "photo" -> Manifest.permission.READ_MEDIA_IMAGES
          "video" -> Manifest.permission.READ_MEDIA_VIDEO
          else -> throw IllegalArgumentException("Unsupported media kind.")
        }
        else -> Manifest.permission.READ_EXTERNAL_STORAGE
      }
      when {
        context.checkSelfPermission(fullPermission) == PackageManager.PERMISSION_GRANTED -> "granted"
        Build.VERSION.SDK_INT >= 34 &&
          context.checkSelfPermission("android.permission.READ_MEDIA_VISUAL_USER_SELECTED") == PackageManager.PERMISSION_GRANTED -> "limited"
        else -> "denied"
      }
    }

    AsyncFunction("openVideo") { uriString: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      val sourceUri = Uri.parse(uriString)
      val playbackUri = resolveVideoPlaybackUri(context, sourceUri)
      val viewIntent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(playbackUri, "video/*")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        clipData = ClipData.newUri(context.contentResolver, "PhotoMind video", playbackUri)
      }
      val chooser = Intent.createChooser(viewIntent, "选择视频播放器").apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        clipData = viewIntent.clipData
      }
      context.startActivity(chooser)
      true
    }

    Function("isSystemTrashAvailable") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
    }

    Function("hasDetachedExternalVolumes") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
        false
      } else {
        val context = appContext.reactContext
          ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
        val mountedVolumes = MediaStore.getExternalVolumeNames(context)
        MediaStore.getRecentExternalVolumeNames(context).any { it !in mountedVolumes }
      }
    }

    AsyncFunction("verifyTrashedAssets") { assetIds: List<String>, mediaUris: List<String>, mediaKind: String ->
      verifyTrashedAssetsAfterRestart(assetIds, mediaUris, mediaKind)
    }

    AsyncFunction("resolveTrashMediaUris") { assetIds: List<String>, mediaUris: List<String>, mediaKind: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      val expectedType = when (mediaKind) {
        "photo" -> "images"
        "video" -> "video"
        else -> throw IllegalArgumentException("Unsupported media kind.")
      }
      resolveTrashMedia(context, assetIds, mediaUris, expectedType).map { it.uri.toString() }
    }

    AsyncFunction("computePerceptualHash") { uriString: String ->
      computeHash(uriString)
    }
    AsyncFunction("computeSha256") { uriString: String ->
      computeSha256(uriString)
    }

    AsyncFunction("getPhotoFileSize") { uriString: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      val uri = Uri.parse(uriString)
      val queriedSize = context.contentResolver.query(
        uri,
        arrayOf(OpenableColumns.SIZE),
        null,
        null,
        null
      )?.use { cursor ->
        if (cursor.moveToFirst() && !cursor.isNull(0)) {
          cursor.getLong(0).takeIf { it > 0L }
        } else null
      }
      queriedSize ?: context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { descriptor ->
        descriptor.length.takeIf { it > 0L }
      }
    }

    AsyncFunction("getVideoFileSize") { uriString: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      val uri = Uri.parse(uriString)
      val queriedSize = context.contentResolver.query(
        uri,
        arrayOf(OpenableColumns.SIZE),
        null,
        null,
        null
      )?.use { cursor ->
        if (cursor.moveToFirst() && !cursor.isNull(0)) {
          cursor.getLong(0).takeIf { it > 0L }
        } else null
      }
      queriedSize ?: context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { descriptor ->
        descriptor.length.takeIf { it > 0L }
      }
    }

    AsyncFunction("getVideoThumbnail") { uriString: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      val retriever = MediaMetadataRetriever()
      try {
        retriever.setDataSource(context, Uri.parse(uriString))
        val frame = retriever.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
          ?: throw IllegalArgumentException("无法生成该视频的预览缩略图。")
        val scale = minOf(1f, 320f / maxOf(frame.width, frame.height))
        val scaled = if (scale < 1f) {
          Bitmap.createScaledBitmap(
            frame,
            (frame.width * scale).toInt().coerceAtLeast(1),
            (frame.height * scale).toInt().coerceAtLeast(1),
            true
          )
        } else frame
        if (scaled !== frame) frame.recycle()
        val output = ByteArrayOutputStream()
        try {
          scaled.compress(Bitmap.CompressFormat.JPEG, 72, output)
          Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
        } finally {
          scaled.recycle()
          output.close()
        }
      } finally {
        retriever.release()
      }
    }

    AsyncFunction("moveAssetsToTrash") { assetIds: List<String>, mediaUris: List<String>, promise: Promise ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
        throw IllegalStateException("Android 11 及以上版本才支持通过系统请求移入照片回收站。")
      }
      if (assetIds.isEmpty()) throw IllegalArgumentException("请先选择需要移入回收站的照片。")
      if (assetIds.size > TRASH_REQUEST_LIMIT) throw IllegalArgumentException("单次最多选择 $TRASH_REQUEST_LIMIT 张照片，请分批操作。")
      val context = appContext.reactContext ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      val media = resolveTrashMedia(context, assetIds, mediaUris, "images")
      val request = MediaStore.createTrashRequest(context.contentResolver, media.map { it.uri }, true)
      synchronized(trashRequestLock) {
        if (pendingTrashPromise != null || pendingVideoTrashPromise != null) {
          throw IllegalStateException("已有一个回收站请求正在等待系统确认。")
        }
        val requestCode = nextTrashRequestCode
        nextTrashRequestCode = if (nextTrashRequestCode >= 59999) 10000 else nextTrashRequestCode + 1
        pendingTrashRequestCode = requestCode
        pendingTrashAssetIds = media.map { it.assetId }
        pendingTrashMediaUris = media.map { it.uri.toString() }
        pendingTrashPromise = promise
        try {
          appContext.throwingActivity.startIntentSenderForResult(request.intentSender, requestCode, null, 0, 0, 0)
        } catch (error: Throwable) {
          pendingTrashPromise = null
          pendingTrashRequestCode = null
          pendingTrashAssetIds = emptyList()
          pendingTrashMediaUris = emptyList()
          throw error
        }
      }
    }

    AsyncFunction("moveVideoAssetsToTrash") { assetIds: List<String>, mediaUris: List<String>, promise: Promise ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
        throw IllegalStateException("Android 11 及以上版本才支持通过系统请求移入视频回收站。")
      }
      if (assetIds.isEmpty()) throw IllegalArgumentException("请先选择需要移入回收站的视频。")
      if (assetIds.size > TRASH_REQUEST_LIMIT) throw IllegalArgumentException("单次最多选择 $TRASH_REQUEST_LIMIT 个视频，请分批操作。")
      val context = appContext.reactContext ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      val media = resolveTrashMedia(context, assetIds, mediaUris, "video")
      val request = MediaStore.createTrashRequest(context.contentResolver, media.map { it.uri }, true)
      synchronized(trashRequestLock) {
        if (pendingTrashPromise != null || pendingVideoTrashPromise != null) {
          throw IllegalStateException("已有一个回收站请求正在等待系统确认。")
        }
        val requestCode = nextTrashRequestCode
        nextTrashRequestCode = if (nextTrashRequestCode >= 59999) 10000 else nextTrashRequestCode + 1
        pendingTrashRequestCode = requestCode
        pendingVideoTrashAssetIds = media.map { it.assetId }
        pendingVideoTrashMediaUris = media.map { it.uri.toString() }
        pendingVideoTrashPromise = promise
        try {
          appContext.throwingActivity.startIntentSenderForResult(request.intentSender, requestCode, null, 0, 0, 0)
        } catch (error: Throwable) {
          pendingVideoTrashPromise = null
          pendingTrashRequestCode = null
          pendingVideoTrashAssetIds = emptyList()
          pendingVideoTrashMediaUris = emptyList()
          throw error
        }
      }
    }

    OnActivityResult { _, payload ->
      val pending = synchronized(trashRequestLock) {
        if (pendingTrashRequestCode != payload.requestCode) {
          null
        } else {
          pendingTrashRequestCode = null
          val photoPromise = pendingTrashPromise
          val videoPromise = pendingVideoTrashPromise
          val result = when {
            photoPromise != null -> Triple(photoPromise, pendingTrashAssetIds, pendingTrashMediaUris)
            videoPromise != null -> Triple(videoPromise, pendingVideoTrashAssetIds, pendingVideoTrashMediaUris)
            else -> null
          }
          pendingTrashPromise = null
          pendingTrashAssetIds = emptyList()
          pendingTrashMediaUris = emptyList()
          pendingVideoTrashPromise = null
          pendingVideoTrashAssetIds = emptyList()
          pendingVideoTrashMediaUris = emptyList()
          result
        }
      }
      if (pending != null) {
        val (promise, expectedIds, expectedUris) = pending
        if (payload.resultCode != Activity.RESULT_OK) {
          promise.resolve(mapOf("status" to "cancelled", "count" to 0, "assetIds" to emptyList<String>()))
        } else {
          promise.resolve(resolveConfirmedTrashIds(expectedIds, expectedUris))
        }
      }
    }
  }

  private data class TrashMedia(val assetId: String, val uri: Uri)

  private fun resolveTrashMedia(
    context: android.content.Context,
    assetIds: List<String>,
    mediaUriStrings: List<String>,
    expectedType: String
  ): List<TrashMedia> {
    if (assetIds.size != mediaUriStrings.size) {
      throw IllegalArgumentException("媒体索引与原始 URI 数量不匹配，请重新扫描。")
    }
    val volumeNames = MediaStore.getExternalVolumeNames(context)
    val resolved = assetIds.indices.map { index ->
      // Legacy Expo MediaLibrary IDs are MediaStore numeric IDs. The app index
      // adds the original file URI to avoid collisions between equal IDs on
      // different storage volumes.
      val storedId = assetIds[index].substringBefore("::")
      val requestedId = storedId.toLongOrNull()
        ?: throw IllegalArgumentException("媒体索引不包含有效的 MediaStore ID。")
      if (requestedId <= 0L) throw IllegalArgumentException("媒体索引不包含有效的 MediaStore ID。")
      val rawUri = Uri.parse(mediaUriStrings[index])
      val collectionForVolume: (String) -> Uri = if (expectedType == "images") {
        { volume -> MediaStore.Images.Media.getContentUri(volume) }
      } else {
        { volume -> MediaStore.Video.Media.getContentUri(volume) }
      }

      val resolvedUri = when {
        rawUri.scheme == "content" && rawUri.authority == "media" -> {
          val segments = rawUri.pathSegments
          if (segments.size != 4 || segments[1] != expectedType || segments[2] != "media" ||
            segments[3].toLongOrNull() != requestedId) {
            throw IllegalArgumentException("媒体 URI 格式、类型或索引不匹配，请重新扫描。")
          }
          val volume = segments[0]
          if (!volumeNames.contains(volume)) {
            throw IllegalStateException("无法安全识别媒体所在的外部存储卷，已停止回收站操作。")
          }
          // The URI was resolved and persisted before the system prompt. Reuse
          // this exact volume-scoped URI even after IS_TRASHED becomes 1.
          ContentUris.withAppendedId(collectionForVolume(volume), requestedId)
        }
        rawUri.scheme == "file" && rawUri.authority.isNullOrEmpty() -> {
          val filePath = rawUri.path?.takeIf { it.startsWith("/") }
            ?: throw IllegalArgumentException("媒体文件路径无效，请重新扫描。")
          val matches = mutableListOf<Uri>()
          volumeNames.forEach { volume ->
            val collection = collectionForVolume(volume)
            val selection = "${MediaStore.MediaColumns._ID}=? AND ${MediaStore.MediaColumns.DATA}=?"
            context.contentResolver.query(
              collection,
              arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.VOLUME_NAME),
              selection,
              arrayOf(requestedId.toString(), filePath),
              null
            )?.use { cursor ->
              while (cursor.moveToNext()) {
                val idColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
                val volumeColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.VOLUME_NAME)
                if (cursor.getLong(idColumn) == requestedId && cursor.getString(volumeColumn) == volume) {
                  matches.add(ContentUris.withAppendedId(collection, requestedId))
                }
              }
            } ?: throw IllegalStateException("无法查询媒体存储卷，请确认设备存储已连接。")
          }
          if (matches.size != 1) {
            throw IllegalStateException(
              if (matches.isEmpty()) "无法在当前存储卷中找到所选媒体，可能已移动或存储卡已卸载。"
              else "所选媒体在多个存储卷中存在冲突，已停止回收站操作。"
            )
          }
          matches.single()
        }
        else -> throw IllegalArgumentException("媒体 URI 来源不受支持，请重新扫描后再试。")
      }
      TrashMedia(assetIds[index], resolvedUri)
    }
    if (resolved.map { it.assetId }.distinct().size != resolved.size ||
      resolved.map { it.uri }.distinct().size != resolved.size) {
      throw IllegalArgumentException("所选媒体包含重复或冲突的索引，请重新扫描。")
    }
    return resolved
  }

  private fun verifyTrashedAssetsAfterRestart(
    assetIds: List<String>,
    mediaUris: List<String>,
    mediaKind: String
  ): Map<String, Any> {
    return try {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
        return mapOf("resolved" to false, "assetIds" to emptyList<String>())
      }
      val context = appContext.reactContext
        ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      val expectedType = when (mediaKind) {
        "photo" -> "images"
        "video" -> "video"
        else -> throw IllegalArgumentException("Unsupported media kind.")
      }
      val media = resolveTrashMedia(context, assetIds, mediaUris, expectedType)
      val confirmedIds = mutableListOf<String>()
      var fullyResolved = true
      media.forEach { item ->
        val queryArgs = Bundle().apply {
          putInt(MediaStore.QUERY_ARG_MATCH_TRASHED, MediaStore.MATCH_INCLUDE)
        }
        val state = context.contentResolver.query(
          item.uri,
          arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.IS_TRASHED),
          queryArgs,
          null
        )?.use { cursor ->
          if (!cursor.moveToFirst()) null
          else {
            val idColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
            val trashedColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.IS_TRASHED)
            val expectedId = item.uri.lastPathSegment?.toLongOrNull()
            if (cursor.getLong(idColumn) != expectedId || cursor.moveToNext()) null
            else cursor.getInt(trashedColumn)
          }
        }
        when (state) {
          1 -> confirmedIds.add(item.assetId)
          0 -> Unit
          else -> fullyResolved = false
        }
      }
      mapOf("resolved" to fullyResolved, "assetIds" to confirmedIds)
    } catch (_: Throwable) {
      mapOf("resolved" to false, "assetIds" to emptyList<String>())
    }
  }

  private fun resolveConfirmedTrashIds(
    expectedAssetIds: List<String>,
    expectedMediaUris: List<String>
  ): Map<String, Any> {
    return try {
      val context = appContext.reactContext
        ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      if (expectedAssetIds.size != expectedMediaUris.size) {
        throw IllegalStateException("回收站核验信息不完整。")
      }
      val confirmedIds = mutableListOf<String>()
      expectedAssetIds.indices.forEach { index ->
        val itemUri = Uri.parse(expectedMediaUris[index])
        val queryArgs = Bundle().apply {
          putInt(MediaStore.QUERY_ARG_MATCH_TRASHED, MediaStore.MATCH_INCLUDE)
        }
        val trashed = context.contentResolver.query(
          itemUri,
          arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.IS_TRASHED),
          queryArgs,
          null
        )?.use { cursor ->
          if (!cursor.moveToFirst()) {
            throw IllegalStateException("Unable to resolve a requested MediaStore row.")
          } else {
            val idColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
            val trashedColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.IS_TRASHED)
            val expectedId = itemUri.lastPathSegment?.toLongOrNull()
            val matches = cursor.getLong(idColumn) == expectedId && cursor.getInt(trashedColumn) == 1
            matches && !cursor.moveToNext()
          }
        } ?: throw IllegalStateException("Unable to verify Android trash state.")
        if (trashed) confirmedIds.add(expectedAssetIds[index])
      }
      val status = when {
        confirmedIds.isEmpty() -> "unverified"
        confirmedIds.size == expectedAssetIds.size -> "trashed"
        else -> "partial"
      }
      mapOf("status" to status, "count" to confirmedIds.size, "assetIds" to confirmedIds)
    } catch (_: Throwable) {
      mapOf("status" to "unverified", "count" to 0, "assetIds" to emptyList<String>())
    }
  }

  /**
   * Android forbids sharing file:// URIs with another application. Expo MediaLibrary
   * can return file:// paths on some devices, so resolve that path back to its
   * volume-scoped MediaStore content URI before creating the chooser intent.
   */
  private fun resolveVideoPlaybackUri(context: android.content.Context, sourceUri: Uri): Uri {
    return when (sourceUri.scheme) {
      "content" -> sourceUri
      "file" -> {
        if (!sourceUri.authority.isNullOrEmpty()) {
          throw IllegalArgumentException("视频文件地址无效，请重新扫描后再试。")
        }
        val filePath = sourceUri.path?.takeIf { it.startsWith("/") }
          ?: throw IllegalArgumentException("视频文件路径无效，请重新扫描后再试。")
        val matches = mutableListOf<Uri>()
        MediaStore.getExternalVolumeNames(context).forEach { volume ->
          val collection = MediaStore.Video.Media.getContentUri(volume)
          context.contentResolver.query(
            collection,
            arrayOf(MediaStore.MediaColumns._ID),
            "${MediaStore.MediaColumns.DATA}=?",
            arrayOf(filePath),
            null
          )?.use { cursor ->
            val idColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
            while (cursor.moveToNext()) {
              matches.add(ContentUris.withAppendedId(collection, cursor.getLong(idColumn)))
            }
          } ?: throw IllegalStateException("无法读取视频媒体索引，请检查存储权限后重试。")
        }
        when (matches.size) {
          1 -> matches.single()
          0 -> throw IllegalStateException("无法在 Android 媒体库中定位该视频。请重新扫描后再试。")
          else -> throw IllegalStateException("该视频对应多个媒体索引，已停止打开以避免选错文件。")
        }
      }
      else -> throw IllegalArgumentException("不支持的视频地址，请重新扫描后再试。")
    }
  }

  private fun computeSha256(uriString: String): String {
    val context = appContext.reactContext
      ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
    val uri = Uri.parse(uriString)
    val digest = MessageDigest.getInstance("SHA-256")
    val stream = context.contentResolver.openInputStream(uri)
      ?: throw IllegalArgumentException("Unable to open the selected media item for hashing.")

    stream.use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        if (count > 0) digest.update(buffer, 0, count)
      }
    }

    return digest.digest().joinToString("") { byte ->
      "%02x".format(Locale.US, byte.toInt() and 0xff)
    }
  }

  private fun computeHash(uriString: String): String {
    val context = appContext.reactContext
      ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
    return PerceptualHash.fromUri(context, Uri.parse(uriString))
  }

}
