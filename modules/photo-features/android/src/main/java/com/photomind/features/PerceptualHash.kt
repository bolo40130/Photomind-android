package com.photomind.features

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import kotlin.math.PI
import kotlin.math.cos
import java.util.Locale

/**
 * On-device perceptual fingerprint. Input is already decoded and EXIF-normalized.
 * The caller retains ownership of source; this helper owns only its scaled bitmap.
 */
object PerceptualHash {
  /**
   * Production URI pipeline shared by the Expo module and Android integration tests.
   * Decodes through ContentResolver, normalizes EXIF orientation, and bounds memory
   * before delegating to the deterministic bitmap fingerprint.
   */
  fun fromUri(context: Context, uri: Uri): String {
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
    return try {
      fromBitmap(oriented)
    } finally {
      oriented.recycle()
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
  fun fromBitmap(source: Bitmap): String {
    require(source.width > 0 && source.height > 0) { "Invalid image dimensions." }
    val scaled = if (source.width == 32 && source.height == 32) {
      source
    } else {
      Bitmap.createScaledBitmap(source, 32, 32, true)
    }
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
      // The caller owns source. createScaledBitmap may return source unchanged
      // when dimensions already match, so recycle only a distinct temporary bitmap.
      if (scaled !== source) scaled.recycle()
    }
  }

  fun hammingDistance(left: String, right: String): Int {
    require(left.matches(Regex("(?i)[0-9a-f]{16}")) && right.matches(Regex("(?i)[0-9a-f]{16}"))) {
      "Perceptual hashes must be 64-bit hexadecimal strings."
    }
    var bits = left.toULong(16) xor right.toULong(16)
    var count = 0
    while (bits != 0uL) {
      count += (bits and 1uL).toInt()
      bits = bits shr 1
    }
    return count
  }
}
