package com.photomind.features

import android.app.Activity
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
import kotlin.math.PI
import kotlin.math.cos

private const val TRASH_REQUEST_LIMIT = 500
private const val TRASH_REQUEST_CODE = 7341
private const val VIDEO_TRASH_REQUEST_CODE = 7342

class PhotoFeaturesModule : Module() {
  private var pendingTrashPromise: Promise? = null
  private var pendingTrashCount = 0
  private var pendingTrashAssetIds: List<String> = emptyList()
  private var pendingVideoTrashPromise: Promise? = null
  private var pendingVideoTrashCount = 0
  private var pendingVideoTrashAssetIds: List<String> = emptyList()

  override fun definition() = ModuleDefinition {
    Name("PhotoFeatures")

    Function("isSystemTrashAvailable") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
    }

    AsyncFunction("computePerceptualHash") { uriString: String ->
      computeHash(uriString)
    }
    AsyncFunction("computeSha256") { uriString: String ->
      computeSha256(uriString)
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

    AsyncFunction("moveAssetsToTrash") { assetIds: List<String>, promise: Promise ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
        throw IllegalStateException("Android 11 及以上版本才支持通过系统请求移入照片回收站。")
      }
      if (pendingTrashPromise != null || pendingVideoTrashPromise != null) {
        throw IllegalStateException("已有一个回收站请求正在等待系统确认。")
      }
      val ids = assetIds.map { rawId ->
        rawId.substringAfterLast('/').substringAfterLast(':').toLongOrNull()
          ?: throw IllegalArgumentException("照片索引无效，无法安全定位原始照片。")
      }.distinct()
      if (ids.isEmpty()) throw IllegalArgumentException("请先选择需要移入回收站的照片。")
      if (ids.size > TRASH_REQUEST_LIMIT) {
        throw IllegalArgumentException("单次最多选择 $TRASH_REQUEST_LIMIT 张照片，请分批操作。")
      }

      val context = appContext.reactContext
        ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      val collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
      val placeholders = ids.joinToString(",") { "?" }
      val selection = "${MediaStore.Images.Media._ID} IN ($placeholders)"
      val foundIds = mutableListOf<Long>()
      context.contentResolver.query(
        collection,
        arrayOf(MediaStore.Images.Media._ID),
        selection,
        ids.map { it.toString() }.toTypedArray(),
        null
      )?.use { cursor ->
        val idColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
        while (cursor.moveToNext()) foundIds.add(cursor.getLong(idColumn))
      }

      if (foundIds.isEmpty()) {
        throw IllegalStateException("所选照片已不存在或当前系统无法访问，请重新扫描相册。")
      }
      if (foundIds.size != ids.size) {
        throw IllegalStateException("部分照片已不存在或不可访问。为避免误操作，请重新扫描后再选择。")
      }

      val uris = foundIds.map { ContentUris.withAppendedId(collection, it) }
      val request = MediaStore.createTrashRequest(context.contentResolver, uris, true)
      pendingTrashCount = uris.size
      pendingTrashAssetIds = assetIds.distinct()
      pendingTrashPromise = promise
      try {
        appContext.throwingActivity.startIntentSenderForResult(
          request.intentSender,
          TRASH_REQUEST_CODE,
          null,
          0,
          0,
          0
        )
      } catch (error: Throwable) {
        pendingTrashPromise = null
        pendingTrashCount = 0
        pendingTrashAssetIds = emptyList()
        throw error
      }
    }

    AsyncFunction("moveVideoAssetsToTrash") { assetIds: List<String>, promise: Promise ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
        throw IllegalStateException("Android 11 及以上版本才支持通过系统请求移入视频回收站。")
      }
      if (pendingTrashPromise != null || pendingVideoTrashPromise != null) {
        throw IllegalStateException("已有一个回收站请求正在等待系统确认。")
      }
      val ids = assetIds.map { rawId ->
        rawId.substringAfterLast('/').substringAfterLast(':').toLongOrNull()
          ?: throw IllegalArgumentException("视频索引无效，无法安全定位原始视频。")
      }.distinct()
      if (ids.isEmpty()) throw IllegalArgumentException("请先选择需要移入回收站的视频。")
      if (ids.size > TRASH_REQUEST_LIMIT) {
        throw IllegalArgumentException("单次最多选择 $TRASH_REQUEST_LIMIT 个视频，请分批操作。")
      }

      val context = appContext.reactContext
        ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      val collection = MediaStore.Video.Media.EXTERNAL_CONTENT_URI
      val placeholders = ids.joinToString(",") { "?" }
      val selection = "${MediaStore.Video.Media._ID} IN ($placeholders)"
      val foundIds = mutableListOf<Long>()
      context.contentResolver.query(
        collection,
        arrayOf(MediaStore.Video.Media._ID),
        selection,
        ids.map { it.toString() }.toTypedArray(),
        null
      )?.use { cursor ->
        val idColumn = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID)
        while (cursor.moveToNext()) foundIds.add(cursor.getLong(idColumn))
      }

      if (foundIds.isEmpty()) {
        throw IllegalStateException("所选视频已不存在或当前系统无法访问，请重新扫描相册。")
      }
      if (foundIds.size != ids.size) {
        throw IllegalStateException("部分视频已不存在或不可访问。为避免误操作，请重新扫描后再选择。")
      }

      val uris = foundIds.map { ContentUris.withAppendedId(collection, it) }
      val request = MediaStore.createTrashRequest(context.contentResolver, uris, true)
      pendingVideoTrashCount = uris.size
      pendingVideoTrashAssetIds = assetIds.distinct()
      pendingVideoTrashPromise = promise
      try {
        appContext.throwingActivity.startIntentSenderForResult(
          request.intentSender,
          VIDEO_TRASH_REQUEST_CODE,
          null,
          0,
          0,
          0
        )
      } catch (error: Throwable) {
        pendingVideoTrashPromise = null
        pendingVideoTrashCount = 0
        pendingVideoTrashAssetIds = emptyList()
        throw error
      }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode == TRASH_REQUEST_CODE) {
        val promise = pendingTrashPromise
        val expectedIds = pendingTrashAssetIds
        pendingTrashPromise = null
        pendingTrashCount = 0
        pendingTrashAssetIds = emptyList()
        if (promise != null) {
          if (payload.resultCode != Activity.RESULT_OK) {
            promise.resolve(mapOf("status" to "cancelled", "count" to 0, "assetIds" to emptyList<String>()))
          } else {
            val result = resolveConfirmedTrashIds(
              MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
              expectedIds
            )
            promise.resolve(result)
          }
        }
      } else if (payload.requestCode == VIDEO_TRASH_REQUEST_CODE) {
        val promise = pendingVideoTrashPromise
        val expectedIds = pendingVideoTrashAssetIds
        pendingVideoTrashPromise = null
        pendingVideoTrashCount = 0
        pendingVideoTrashAssetIds = emptyList()
        if (promise != null) {
          if (payload.resultCode != Activity.RESULT_OK) {
            promise.resolve(mapOf("status" to "cancelled", "count" to 0, "assetIds" to emptyList<String>()))
          } else {
            val result = resolveConfirmedTrashIds(
              MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
              expectedIds
            )
            promise.resolve(result)
          }
        }
      }
    }
  }

  private fun resolveConfirmedTrashIds(collection: Uri, expectedAssetIds: List<String>): Map<String, Any> {
    return try {
      val context = appContext.reactContext
        ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
      val numericIds = expectedAssetIds.mapNotNull { raw ->
        raw.substringAfterLast('/').substringAfterLast(':').toLongOrNull()
      }.distinct()
      if (numericIds.isEmpty()) {
        return mapOf("status" to "unverified", "count" to 0, "assetIds" to emptyList<String>())
      }
      val placeholders = numericIds.joinToString(",") { "?" }
      val selection = "${MediaStore.MediaColumns.IS_TRASHED}=1 AND ${MediaStore.MediaColumns._ID} IN ($placeholders)"
      val confirmed = mutableSetOf<Long>()
      // Trashed rows are hidden from ordinary MediaStore queries by default.
      // Explicitly include them so the confirmation check can see IS_TRASHED=1.
      val queryArgs = Bundle().apply {
        putInt(MediaStore.QUERY_ARG_MATCH_TRASHED, MediaStore.MATCH_INCLUDE)
        putString(android.content.ContentResolver.QUERY_ARG_SQL_SELECTION, selection)
        putStringArray(
          android.content.ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS,
          numericIds.map { it.toString() }.toTypedArray()
        )
      }
      val cursor = context.contentResolver.query(
        collection,
        arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.IS_TRASHED),
        queryArgs,
        null
      ) ?: throw IllegalStateException("Unable to verify Android trash state.")
      cursor.use {
        val idColumn = it.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
        val trashedColumn = it.getColumnIndexOrThrow(MediaStore.MediaColumns.IS_TRASHED)
        while (it.moveToNext()) {
          if (it.getInt(trashedColumn) == 1) confirmed.add(it.getLong(idColumn))
        }
      }
      val confirmedAssetIds = expectedAssetIds.distinct().filter { raw ->
        raw.substringAfterLast('/').substringAfterLast(':').toLongOrNull() in confirmed
      }
      val status = when {
        confirmedAssetIds.isEmpty() -> "unverified"
        confirmedAssetIds.size == expectedAssetIds.distinct().size -> "trashed"
        else -> "partial"
      }
      mapOf("status" to status, "count" to confirmedAssetIds.size, "assetIds" to confirmedAssetIds)
    } catch (_: Throwable) {
      // The OS may have accepted the request, but without a confirmed IS_TRASHED
      // state the JS layer must keep every index row and reconcile on a later scan.
      mapOf("status" to "unverified", "count" to 0, "assetIds" to emptyList<String>())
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
    val uri = Uri.parse(uriString)

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    val boundsStream = context.contentResolver.openInputStream(uri)
      ?: throw IllegalArgumentException("Unable to open the selected photo.")
    boundsStream.use { input -> BitmapFactory.decodeStream(input, null, bounds) }

    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
      throw IllegalArgumentException("The selected photo has invalid image dimensions.")
    }

    val orientation = try {
      context.contentResolver.openInputStream(uri)?.use { input ->
        ExifInterface(input).getAttributeInt(
          ExifInterface.TAG_ORIENTATION,
          ExifInterface.ORIENTATION_NORMAL
        )
      } ?: ExifInterface.ORIENTATION_NORMAL
    } catch (_: Exception) {
      ExifInterface.ORIENTATION_NORMAL
    }

    var sampleSize = 1
    while (bounds.outWidth / sampleSize > 64 || bounds.outHeight / sampleSize > 64) {
      sampleSize *= 2
    }

    val options = BitmapFactory.Options().apply {
      inSampleSize = sampleSize
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val decoded = context.contentResolver.openInputStream(uri)?.use { input ->
      BitmapFactory.decodeStream(input, null, options)
    } ?: throw IllegalArgumentException("Unable to decode the selected photo.")

    val oriented = applyExifOrientation(decoded, orientation)
    if (oriented !== decoded) decoded.recycle()
    val scaled = Bitmap.createScaledBitmap(oriented, 32, 32, true)
    if (scaled !== oriented) oriented.recycle()

    try {
      val pixels = Array(32) { y ->
        DoubleArray(32) { x ->
          val color = scaled.getPixel(x, y)
          val red = (color shr 16) and 0xff
          val green = (color shr 8) and 0xff
          val blue = color and 0xff
          0.299 * red + 0.587 * green + 0.114 * blue
        }
      }

      val cosine = Array(8) { frequency ->
        DoubleArray(32) { position ->
          cos((2.0 * position + 1.0) * frequency * PI / 64.0)
        }
      }

      val horizontal = Array(32) { y ->
        DoubleArray(8) { u ->
          var sum = 0.0
          for (x in 0 until 32) sum += pixels[y][x] * cosine[u][x]
          sum
        }
      }

      val coefficients = Array(8) { v ->
        DoubleArray(8) { u ->
          var sum = 0.0
          for (y in 0 until 32) sum += horizontal[y][u] * cosine[v][y]
          sum
        }
      }

      val acValues = ArrayList<Double>(63)
      for (v in 0 until 8) {
        for (u in 0 until 8) {
          if (v != 0 || u != 0) acValues.add(coefficients[v][u])
        }
      }
      acValues.sort()
      val median = acValues[acValues.size / 2]

      var hash = 0L
      for (v in 0 until 8) {
        for (u in 0 until 8) {
          hash = hash shl 1
          if (coefficients[v][u] > median) hash = hash or 1L
        }
      }
      return String.format(Locale.US, "%016x", hash)
    } finally {
      scaled.recycle()
    }
  }

  private fun applyExifOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
    val matrix = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.setScale(1f, -1f)
      ExifInterface.ORIENTATION_TRANSPOSE -> {
        matrix.setRotate(90f)
        matrix.postScale(-1f, 1f)
      }
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)
      ExifInterface.ORIENTATION_TRANSVERSE -> {
        matrix.setRotate(-90f)
        matrix.postScale(-1f, 1f)
      }
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-90f)
      else -> return bitmap
    }
    return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
  }
}
