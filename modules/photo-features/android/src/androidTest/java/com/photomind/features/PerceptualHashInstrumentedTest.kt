package com.photomind.features

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream

@RunWith(AndroidJUnit4::class)
class PerceptualHashInstrumentedTest {
  private fun makeScene(variant: Int, width: Int = 640, height: Int = 480): Bitmap {
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    canvas.drawColor(Color.rgb(226, 218, 198))
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    // A deterministic, spatially rich scene with large and small features.
    paint.color = Color.rgb(35, 83, 112)
    canvas.drawRect(width * 0.08f, height * 0.12f, width * 0.44f, height * 0.78f, paint)
    paint.color = Color.rgb(190, 76, 48)
    canvas.drawCircle(width * 0.69f, height * 0.36f, height * 0.19f, paint)
    paint.color = Color.rgb(245, 190, 55)
    canvas.drawRect(width * 0.51f, height * 0.67f, width * 0.91f, height * 0.84f, paint)
    paint.color = Color.rgb(38, 118, 73)
    for (i in 0 until 7) {
      val x = width * (0.12f + i * 0.047f)
      canvas.drawCircle(x, height * (0.88f - (i % 3) * 0.035f), width * 0.012f, paint)
    }
    if (variant != 0) {
      paint.color = Color.argb(variant.coerceIn(1, 24), 255, 255, 255)
      canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
    }
    return bitmap
  }

  private fun jpegRoundTrip(source: Bitmap, quality: Int): Bitmap {
    val bytes = ByteArrayOutputStream()
    source.compress(Bitmap.CompressFormat.JPEG, quality, bytes)
    val decoded = BitmapFactoryCompat.decode(bytes.toByteArray())
    bytes.close()
    return decoded
  }

  @Test
  fun resizedCompressedCopiesAcrossQualitiesAreSuggestedAsSimilar() {
    val original = makeScene(0)
    try {
      val originalHash = PerceptualHash.fromBitmap(original)
      assertEquals(16, originalHash.length)

      // Exercise more than one common gallery transformation. Every candidate
      // still travels through Android Bitmap scaling and JPEG encode/decode.
      val variants = listOf(
        Triple(320, 240, 35),
        Triple(320, 240, 58),
        Triple(320, 240, 80),
        Triple(160, 120, 35),
        Triple(160, 120, 58),
        Triple(160, 120, 80)
      )
      for ((width, height, quality) in variants) {
        val resized = Bitmap.createScaledBitmap(original, width, height, true)
        val compressed = jpegRoundTrip(resized, quality)
        try {
          val transformedHash = PerceptualHash.fromBitmap(compressed)
          val distance = PerceptualHash.hammingDistance(originalHash, transformedHash)
          assertEquals(16, transformedHash.length)
          assertTrue(
            "Expected " + width + "x" + height + " JPEG quality " + quality +
              " to remain within the 8-bit candidate threshold; distance=" + distance,
            distance <= 8
          )
        } finally {
          resized.recycle()
          compressed.recycle()
        }
      }
    } finally {
      original.recycle()
    }
  }

  @Test
  fun unrelatedSceneIsNotSuggestedAsSimilar() {
    val first = makeScene(0)
    val unrelated = Bitmap.createBitmap(640, 480, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(unrelated)
    canvas.drawColor(Color.BLACK)
    val paint = Paint()
    paint.color = Color.WHITE
    for (x in 0 until 640 step 32) {
      for (y in 0 until 480 step 32) {
        if ((x / 32 + y / 32) % 2 == 0) canvas.drawRect(x.toFloat(), y.toFloat(), (x + 32).toFloat(), (y + 32).toFloat(), paint)
      }
    }
    try {
      val distance = PerceptualHash.hammingDistance(
        PerceptualHash.fromBitmap(first),
        PerceptualHash.fromBitmap(unrelated)
      )
      assertTrue("Unrelated visual content must not fall within the 8-bit candidate threshold; distance=$distance", distance > 8)
    } finally {
      first.recycle()
      unrelated.recycle()
    }
  }

  @Test
  fun hashOf32PixelBitmapDoesNotRecycleCallerOwnedBitmap() {
    val bitmap = Bitmap.createBitmap(32, 32, Bitmap.Config.ARGB_8888)
    try {
      PerceptualHash.fromBitmap(bitmap)
      assertTrue("The helper must not recycle a caller-owned 32x32 bitmap", !bitmap.isRecycled)
    } finally {
      if (!bitmap.isRecycled) bitmap.recycle()
    }
  }


  @Test
  fun hashIsStableAcrossColorSpaceAndModerateBrightnessChanges() {
    val original = makeScene(0)
    val converted = Bitmap.createBitmap(original.width, original.height, Bitmap.Config.RGB_565)
    val canvas = Canvas(converted)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.color = Color.WHITE
    paint.alpha = 18
    canvas.drawBitmap(original, 0f, 0f, null)
    canvas.drawRect(0f, 0f, converted.width.toFloat(), converted.height.toFloat(), paint)
    try {
      val distance = PerceptualHash.hammingDistance(
        PerceptualHash.fromBitmap(original),
        PerceptualHash.fromBitmap(converted)
      )
      assertTrue(
        "Moderate color-depth/brightness changes should remain a similarity candidate; distance=$distance",
        distance <= 8
      )
    } finally {
      original.recycle()
      converted.recycle()
    }
  }

  @Test
  fun hashingScaledInputDoesNotRecycleCallerOwnedSource() {
    val bitmap = makeScene(0)
    try {
      PerceptualHash.fromBitmap(bitmap)
      assertTrue("The helper must retain caller ownership for non-32x32 input", !bitmap.isRecycled)
      // A second call verifies the same source remains readable after temporary
      // 32x32 scaling and cleanup.
      assertEquals(PerceptualHash.fromBitmap(bitmap), PerceptualHash.fromBitmap(bitmap))
    } finally {
      if (!bitmap.isRecycled) bitmap.recycle()
    }
  }

  @Test
  fun unrelatedPhotoLikeCompositionIsNotSuggestedAsSimilar() {
    val first = makeScene(0)
    val unrelated = Bitmap.createBitmap(640, 480, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(unrelated)
    canvas.drawColor(Color.rgb(15, 42, 88))
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.color = Color.rgb(235, 135, 55)
    canvas.drawRect(0f, 0f, 640f, 150f, paint)

    val landscape = Path().apply {
      moveTo(0f, 480f)
      lineTo(0f, 260f)
      lineTo(180f, 210f)
      lineTo(320f, 360f)
      lineTo(450f, 230f)
      lineTo(640f, 300f)
      lineTo(640f, 480f)
      close()
    }
    paint.color = Color.rgb(20, 125, 105)
    canvas.drawPath(landscape, paint)
    paint.color = Color.rgb(245, 245, 230)
    canvas.drawRect(30f, 30f, 170f, 210f, paint)
    paint.color = Color.rgb(230, 50, 80)
    canvas.drawCircle(520f, 120f, 90f, paint)
    paint.color = Color.WHITE
    paint.strokeWidth = 18f
    canvas.drawLine(0f, 180f, 640f, 400f, paint)

    try {
      val distance = PerceptualHash.hammingDistance(
        PerceptualHash.fromBitmap(first),
        PerceptualHash.fromBitmap(unrelated)
      )
      assertTrue(
        "A visually different composition must not fall within the 8-bit candidate threshold; distance=$distance",
        distance > 8
      )
    } finally {
      first.recycle()
      unrelated.recycle()
    }
  }

  @Test
  fun identicalPixelsHaveZeroDistance() {
    val bitmap = makeScene(0)
    try {
      val hash = PerceptualHash.fromBitmap(bitmap)
      assertEquals(0, PerceptualHash.hammingDistance(hash, hash))
    } finally {
      bitmap.recycle()
    }
  }
}

private object BitmapFactoryCompat {
  fun decode(bytes: ByteArray): Bitmap =
    android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
      ?: throw AssertionError("JPEG fixture could not be decoded")
}
