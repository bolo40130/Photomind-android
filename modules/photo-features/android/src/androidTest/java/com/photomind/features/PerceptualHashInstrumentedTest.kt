package com.photomind.features

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.LinearGradient
import android.graphics.Shader
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.io.File
import android.net.Uri
import android.graphics.Matrix
import androidx.exifinterface.media.ExifInterface
import java.security.MessageDigest
import kotlin.random.Random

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

  private fun makeLandscapePhoto(): Bitmap {
    val width = 640
    val height = 480
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)

    // A richer photographic-style fixture: continuous gradients, overlapping
    // terrain, reflections, foliage and fine texture rather than flat test bars.
    paint.shader = LinearGradient(
      0f, 0f, 0f, 300f,
      Color.rgb(65, 123, 177), Color.rgb(210, 224, 225),
      Shader.TileMode.CLAMP
    )
    canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
    paint.shader = null

    paint.color = Color.rgb(255, 226, 158)
    canvas.drawCircle(505f, 92f, 43f, paint)

    val distant = Path().apply {
      moveTo(0f, 290f)
      lineTo(115f, 135f)
      lineTo(205f, 250f)
      lineTo(325f, 118f)
      lineTo(470f, 270f)
      lineTo(565f, 165f)
      lineTo(640f, 250f)
      lineTo(640f, 480f)
      lineTo(0f, 480f)
      close()
    }
    paint.color = Color.rgb(91, 119, 125)
    canvas.drawPath(distant, paint)

    val nearer = Path().apply {
      moveTo(0f, 310f)
      lineTo(155f, 230f)
      lineTo(285f, 318f)
      lineTo(415f, 218f)
      lineTo(555f, 315f)
      lineTo(640f, 275f)
      lineTo(640f, 480f)
      lineTo(0f, 480f)
      close()
    }
    paint.color = Color.rgb(57, 103, 78)
    canvas.drawPath(nearer, paint)

    paint.shader = LinearGradient(
      0f, 300f, 0f, 480f,
      Color.rgb(79, 143, 151), Color.rgb(28, 79, 93),
      Shader.TileMode.CLAMP
    )
    canvas.drawRect(0f, 300f, 640f, 480f, paint)
    paint.shader = null

    // Irregular shoreline and a small cluster of trees.
    paint.color = Color.rgb(35, 83, 58)
    val shoreline = Path().apply {
      moveTo(0f, 355f)
      lineTo(100f, 335f)
      lineTo(195f, 370f)
      lineTo(310f, 345f)
      lineTo(410f, 380f)
      lineTo(510f, 350f)
      lineTo(640f, 365f)
      lineTo(640f, 480f)
      lineTo(0f, 480f)
      close()
    }
    canvas.drawPath(shoreline, paint)
    for (tree in 0 until 8) {
      val x = 35f + tree * 37f
      val trunk = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.rgb(83, 61, 43)
        strokeWidth = 7f
      }
      canvas.drawLine(x, 355f - (tree % 3) * 13f, x + 2f, 300f - (tree % 3) * 13f, trunk)
      paint.color = when (tree % 3) {
        0 -> Color.rgb(39, 93, 57)
        1 -> Color.rgb(54, 116, 68)
        else -> Color.rgb(71, 128, 74)
      }
      canvas.drawCircle(x, 296f - (tree % 3) * 13f, 22f + (tree % 2) * 5f, paint)
    }

    // Deterministic fine detail mimics foliage and water texture while keeping
    // the same underlying photograph stable across test runs.
    val random = Random(20261208)
    for (index in 0 until 1500) {
      val x = random.nextFloat() * width
      val y = 250f + random.nextFloat() * 230f
      val alpha = 18 + random.nextInt(45)
      paint.color = if (index % 2 == 0) {
        Color.argb(alpha, 225, 222, 177)
      } else {
        Color.argb(alpha, 12, 39, 48)
      }
      canvas.drawCircle(x, y, 0.6f + random.nextFloat() * 1.7f, paint)
    }
    return bitmap
  }

  private fun readPhotoAssetBytes(name: String): ByteArray =
    InstrumentationRegistry.getInstrumentation().context.assets.open(name).use { it.readBytes() }

  private fun readPhotoAsset(name: String): Bitmap {
    val bytes = readPhotoAssetBytes(name)
    val options = BitmapFactory.Options().apply {
      inSampleSize = 4
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
      ?: throw AssertionError("Real photo fixture could not be decoded: $name")
  }

  private fun jpegBytes(source: Bitmap, quality: Int): ByteArray {
    val bytes = ByteArrayOutputStream()
    source.compress(Bitmap.CompressFormat.JPEG, quality, bytes)
    return bytes.toByteArray().also { bytes.close() }
  }

  private fun jpegRoundTrip(source: Bitmap, quality: Int): Bitmap =
    BitmapFactoryCompat.decode(jpegBytes(source, quality))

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
  fun photographicLandscapeRemainsSimilarAfterResizeAndJpegCompression() {
    val original = makeLandscapePhoto()
    val resized = Bitmap.createScaledBitmap(original, 384, 288, true)
    val compressed = jpegRoundTrip(resized, 48)
    try {
      val distance = PerceptualHash.hammingDistance(
        PerceptualHash.fromBitmap(original),
        PerceptualHash.fromBitmap(compressed)
      )
      assertTrue(
        "A resized, JPEG-compressed landscape photo should remain within the 8-bit threshold; distance=$distance",
        distance <= 8
      )
    } finally {
      original.recycle()
      resized.recycle()
      compressed.recycle()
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
  fun realCameraPhotographWithDifferentSha256RemainsSimilarAcrossResizeAndCompressionLevels() {
    val originalBytes = readPhotoAssetBytes("real-landscape.jpg")
    val original = readPhotoAsset("real-landscape.jpg")
    try {
      val originalHash = PerceptualHash.fromBitmap(original)
      val originalSha = MessageDigest.getInstance("SHA-256").digest(originalBytes)

      // Exercise multiple realistic gallery transformations while preserving
      // the source aspect ratio. This catches thresholds that only work for
      // one hand-picked JPEG quality or one resize factor.
      val variants = listOf(
        0.25f to 35,
        0.25f to 80,
        0.50f to 42,
        0.50f to 90,
        0.75f to 35,
        0.75f to 80
      )
      for ((scale, quality) in variants) {
        val resized = Bitmap.createScaledBitmap(
          original,
          (original.width * scale).toInt().coerceAtLeast(1),
          (original.height * scale).toInt().coerceAtLeast(1),
          true
        )
        try {
          val transformedBytes = jpegBytes(resized, quality)
          val transformedSha = MessageDigest.getInstance("SHA-256").digest(transformedBytes)
          assertFalse(
            "A resized/recompressed photo at scale=$scale quality=$quality must have a different SHA-256",
            originalSha.contentEquals(transformedSha)
          )
          val transformed = BitmapFactoryCompat.decode(transformedBytes)
          try {
            val distance = PerceptualHash.hammingDistance(
              originalHash,
              PerceptualHash.fromBitmap(transformed)
            )
            assertTrue(
              "A real camera JPEG at scale=$scale quality=$quality should remain within threshold 8; distance=$distance",
              distance <= 8
            )
          } finally {
            transformed.recycle()
          }
        } finally {
          resized.recycle()
        }
      }
    } finally {
      original.recycle()
    }
  }

  @Test
  fun unrelatedRealPhotographsRemainSeparateAcrossResizeAndCompression() {
    val landscape = readPhotoAsset("real-landscape.jpg")
    val cityStreet = readPhotoAsset("real-city-street.jpg")
    try {
      val landscapeHash = PerceptualHash.fromBitmap(landscape)
      val baselineDistance = PerceptualHash.hammingDistance(
        landscapeHash,
        PerceptualHash.fromBitmap(cityStreet)
      )
      assertTrue(
        "Distinct real photographs must not be grouped at threshold 8; distance=$baselineDistance",
        baselineDistance > 8
      )

      // Negative controls must survive the same common transformations as the
      // positive fixture. This guards against a threshold that only works for
      // the original full-resolution pair.
      for ((scale, quality) in listOf(
        0.25f to 35,
        0.25f to 80,
        0.50f to 42,
        0.50f to 90,
        0.75f to 35,
        0.75f to 80
      )) {
        val resized = Bitmap.createScaledBitmap(
          cityStreet,
          (cityStreet.width * scale).toInt().coerceAtLeast(1),
          (cityStreet.height * scale).toInt().coerceAtLeast(1),
          true
        )
        val compressed = jpegRoundTrip(resized, quality)
        try {
          val distance = PerceptualHash.hammingDistance(
            landscapeHash,
            PerceptualHash.fromBitmap(compressed)
          )
          assertTrue(
            "Unrelated real photographs must remain separate after scale=$scale, quality=$quality; distance=$distance",
            distance > 8
          )
        } finally {
          resized.recycle()
          compressed.recycle()
        }
      }
    } finally {
      landscape.recycle()
      cityStreet.recycle()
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

  @Test
  fun productionUriPipelineMatchesResizedJpegAndExifNormalizedCameraCopy() {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val originalBytes = readPhotoAssetBytes("real-landscape.jpg")
    val originalFile = File(context.cacheDir, "photomind-source-${System.nanoTime()}.jpg")
    val resizedFile = File(context.cacheDir, "photomind-resized-${System.nanoTime()}.jpg")
    val exifRotatedFile = File(context.cacheDir, "photomind-exif-${System.nanoTime()}.jpg")
    originalFile.writeBytes(originalBytes)

    val originalBitmap = BitmapFactory.decodeByteArray(originalBytes, 0, originalBytes.size)
      ?: throw AssertionError("Could not decode real JPEG integration fixture.")
    val resized = Bitmap.createScaledBitmap(
      originalBitmap,
      (originalBitmap.width * 0.35f).toInt().coerceAtLeast(1),
      (originalBitmap.height * 0.35f).toInt().coerceAtLeast(1),
      true
    )
    val physicallyRotated = Bitmap.createBitmap(
      originalBitmap,
      0,
      0,
      originalBitmap.width,
      originalBitmap.height,
      Matrix().apply { postRotate(90f) },
      true
    )

    try {
      resizedFile.writeBytes(jpegBytes(resized, 42))
      exifRotatedFile.writeBytes(jpegBytes(physicallyRotated, 90))
      ExifInterface(exifRotatedFile.absolutePath).apply {
        setAttribute(
          ExifInterface.TAG_ORIENTATION,
          ExifInterface.ORIENTATION_ROTATE_270.toString()
        )
        saveAttributes()
      }

      val originalHash = PerceptualHash.fromUri(context, Uri.fromFile(originalFile))
      val resizedHash = PerceptualHash.fromUri(context, Uri.fromFile(resizedFile))
      val exifHash = PerceptualHash.fromUri(context, Uri.fromFile(exifRotatedFile))

      val resizedDistance = PerceptualHash.hammingDistance(originalHash, resizedHash)
      assertTrue(
        "The production ContentResolver pipeline must match a resized/recompressed JPEG; distance=$resizedDistance",
        resizedDistance <= 8
      )
      val exifDistance = PerceptualHash.hammingDistance(originalHash, exifHash)
      assertTrue(
        "The production URI pipeline must normalize EXIF orientation before comparison; distance=$exifDistance",
        exifDistance <= 8
      )
    } finally {
      originalBitmap.recycle()
      resized.recycle()
      physicallyRotated.recycle()
      originalFile.delete()
      resizedFile.delete()
      exifRotatedFile.delete()
    }
  }

}

private object BitmapFactoryCompat {
  fun decode(bytes: ByteArray): Bitmap =
    android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
      ?: throw AssertionError("JPEG fixture could not be decoded")
}
