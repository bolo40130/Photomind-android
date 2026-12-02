package com.photomind.features

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.Locale
import kotlin.math.PI
import kotlin.math.cos

class PhotoFeaturesModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PhotoFeatures")

    AsyncFunction("computePerceptualHash") { uriString: String ->
      computeHash(uriString)
    }
  }

  private fun computeHash(uriString: String): String {
    val context = appContext.reactContext
      ?: throw IllegalStateException("PhotoMind Android context is unavailable.")
    val uri = Uri.parse(uriString)

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    val boundsStream = context.contentResolver.openInputStream(uri)
      ?: throw IllegalArgumentException("Unable to open the selected photo.")
    boundsStream.use { input ->
      BitmapFactory.decodeStream(input, null, bounds)
    }

    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
      throw IllegalArgumentException("The selected photo has invalid image dimensions.")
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

    val scaled = Bitmap.createScaledBitmap(decoded, 32, 32, true)
    if (scaled !== decoded) decoded.recycle()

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
}
