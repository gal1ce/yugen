package dev.gal1ce.media

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Base64
import android.util.Size
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap

/*
 * The library, read the way the phone itself reads it.
 *
 * Before this the app asked expo-media-library for every file one call at a
 * time, opened each one from javascript, read its ID3 tag byte by byte there
 * - cover picture and all - and sent every cover over the bridge to the page
 * as a megabyte of base64, where it was hashed and shrunk again. On a phone
 * that held the app's javascript thread for seconds, and every call the page
 * made (play, next) waited behind it.
 *
 * Here the media store answers for the whole library in one query - it has
 * already read the tags - and a cover is read off the file once, shrunk to
 * the three sizes the page draws, and kept as jpegs in the app's cache. The
 * page is handed a file:// url and the webview loads the picture itself.
 */
class MediaModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw CodedException("NO_CONTEXT", "the app has no context yet", null)

  private val dir: File
    get() = File(context.cacheDir, "covers").apply { mkdirs() }

  // the pictures the listener chose: kept with the app's files, not its cache.
  // the system empties a cache when space runs short, and a cut of a file's
  // own picture is made again - one the listener picked is not
  private val own_dir: File
    get() = File(context.filesDir, "covers").apply { mkdirs() }

  // a few covers at a time: each is a file opened and a picture decoded
  private val lanes = Semaphore(3)

  // one maker per track. the page asks for the same cover from several
  // places at once (the list, the player, the lock screen), and two makers
  // of one key wrote into the same .part file together: the jpeg that came
  // out of it was broken, and kept, since a cut on disk is never made again
  private val makers = ConcurrentHashMap<String, Mutex>()

  // how long a file is believed to have no picture before it is looked at again
  private val none_for = 24L * 60 * 60 * 1000

  // the short side of each cut, in pixels: a row's square, a card, the player
  private val edges = linkedMapOf("sm" to 160, "md" to 384, "lg" to 768)

  private fun uri_of(id: Long): Uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id)

  // the media store writes this where a file carries no tag of its own
  private fun tag(value: String?) = if (value == null || value == "<unknown>") "" else value.trim()

  private fun scan(): List<Map<String, Any>> {
    val projection = mutableListOf(
      MediaStore.Audio.Media._ID,
      MediaStore.Audio.Media.DISPLAY_NAME,
      MediaStore.Audio.Media.DURATION,
      MediaStore.Audio.Media.DATE_ADDED,
      MediaStore.Audio.Media.DATE_MODIFIED,
      MediaStore.Audio.Media.TITLE,
      MediaStore.Audio.Media.ARTIST,
      MediaStore.Audio.Media.ALBUM,
      MediaStore.Audio.Media.SIZE,
    )
    val selection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) "${MediaStore.Audio.Media.IS_PENDING} = 0" else null

    val out = mutableListOf<Map<String, Any>>()
    context.contentResolver.query(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, projection.toTypedArray(), selection, null, null)?.use { c ->
      val id = c.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
      val name = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME)
      val duration = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
      val added = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DATE_ADDED)
      val modified = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DATE_MODIFIED)
      val title = c.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE)
      val artist = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST)
      val album = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM)
      val size = c.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE)

      while (c.moveToNext()) {
        val key = c.getLong(id)
        out.add(
          mapOf(
            "id" to key.toString(),
            "name" to (c.getString(name) ?: continue),
            "uri" to uri_of(key).toString(),
            "duration" to c.getLong(duration),
            "added" to c.getLong(added),
            "modified" to c.getLong(modified),
            "title" to tag(c.getString(title)),
            "artist" to tag(c.getString(artist)),
            "album" to tag(c.getString(album)),
            "size" to c.getLong(size),
          )
        )
      }
    }
    return out
  }

  private fun file_of(key: String, size: String, under: File = dir) = File(under, "$key-$size.jpg")

  // the picture cut to each size, every one written before any is named, so
  // a page never asks for a size that is still being made
  private fun write_cuts(key: String, source: Bitmap, under: File = dir): Boolean {
    var ok = true
    for ((size, edge) in edges) {
      val scale = minOf(1f, edge.toFloat() / minOf(source.width, source.height))
      val cut = if (scale < 1f) Bitmap.createScaledBitmap(source, (source.width * scale).toInt().coerceAtLeast(1), (source.height * scale).toInt().coerceAtLeast(1), true) else source
      val target = file_of(key, size, under)
      val part = File(under, "${target.name}.${Thread.currentThread().id}.part")
      try {
        val written = FileOutputStream(part).use { cut.compress(Bitmap.CompressFormat.JPEG, if (size == "lg") 90 else 86, it) }
        if (!written || !part.renameTo(target)) {
          part.delete()
          ok = false
        }
      } catch (e: Exception) {
        part.delete()
        ok = false
      } finally {
        if (cut !== source) cut.recycle()
      }
    }
    return ok
  }

  // decoded no bigger than the largest cut needs: a 3000px scan off a tag is
  // read at a quarter of that, never whole
  private fun decode(bytes: ByteArray): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null

    val want = edges.values.max()
    var sample = 1
    while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= want) sample *= 2

    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
  }

  // what a look at a file's picture came to: the bytes, a file that has none,
  // or a file that could not be read this time (busy, being written, low on
  // memory) - which is no reason to stop asking
  private sealed interface Picture {
    class Found(val bytes: ByteArray) : Picture
    object None : Picture
    object Failed : Picture
  }

  private fun picture_of(id: Long): Picture {
    val retriever = MediaMetadataRetriever()
    var read = false
    try {
      retriever.setDataSource(context, uri_of(id))
      read = true
      retriever.embeddedPicture?.let { return Picture.Found(it) }
    } catch (_: Exception) {
    } finally {
      try { retriever.release() } catch (_: Exception) {}
    }

    // no picture in the tag: the system's own thumbnail, which knows a cover
    // kept beside the file (folder.jpg) and the album's art
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      try {
        val bitmap = context.contentResolver.loadThumbnail(uri_of(id), Size(768, 768), null)
        val stream = java.io.ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, 92, stream)
        bitmap.recycle()
        return Picture.Found(stream.toByteArray())
      } catch (_: java.io.FileNotFoundException) {
        // the system's way of saying there is no thumbnail to be had
      } catch (_: Exception) {
        return Picture.Failed
      }
    }
    return if (read) Picture.None else Picture.Failed
  }

  // the lg cut's url, made if it is not made yet; "" for a file with no picture
  private suspend fun cover(id: String, modified: Long): String {
    val key = "$id-$modified"
    val lg = file_of(key, "lg")
    if (lg.exists()) return Uri.fromFile(lg).toString()

    return makers.getOrPut(key) { Mutex() }.withLock {
      // made while this one waited its turn
      if (lg.exists()) return@withLock Uri.fromFile(lg).toString()
      lanes.withPermit { make(id, key, lg) }
    }
  }

  private fun make(id: String, key: String, lg: File): String {
    // a file found to have no picture is not opened again for a day. it used
    // to be for good, and a file that only could not be read at that moment
    // lost its cover from then on
    val none = File(dir, "$key.none")
    if (none.exists() && System.currentTimeMillis() - none.lastModified() < none_for) return ""

    val bytes = when (val found = picture_of(id.toLongOrNull() ?: return "")) {
      is Picture.Found -> found.bytes
      Picture.None -> {
        none.createNewFile()
        none.setLastModified(System.currentTimeMillis())
        return ""
      }
      Picture.Failed -> return ""
    }
    // a picture that will not decode may be memory running short: not kept as none
    val bitmap = decode(bytes) ?: return ""
    none.delete()

    return try {
      if (write_cuts(key, bitmap)) Uri.fromFile(lg).toString() else ""
    } finally {
      bitmap.recycle()
    }
  }

  override fun definition() = ModuleDefinition {
    Name("YugenMedia")

    // every audio file the media store knows about, with its tags
    AsyncFunction("scan") Coroutine { ->
      withContext(Dispatchers.IO) { scan() }
    }

    // [id, modified] pairs in, the lg cover url of each out, in the same order
    AsyncFunction("covers") Coroutine { items: List<List<String>> ->
      withContext(Dispatchers.IO) {
        coroutineScope {
          items.map { item ->
            // one picture that will not come (a decode out of memory is an Error,
            // not an Exception) is that one cover missing, not the whole batch
            async {
              try {
                cover(item.getOrNull(0) ?: "", item.getOrNull(1)?.toLongOrNull() ?: 0L)
              } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
              } catch (_: Throwable) {
                ""
              }
            }
          }.awaitAll()
        }
      }
    }

    // a picture the listener chose (bare base64), cut the same way under a
    // key of its own; the lg cut's url
    AsyncFunction("cut") Coroutine { base64: String, key: String ->
      withContext(Dispatchers.IO) {
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        val bitmap = decode(bytes) ?: return@withContext ""
        try {
          val under = own_dir
          if (write_cuts(key, bitmap, under)) Uri.fromFile(file_of(key, "lg", under)).toString() else ""
        } finally {
          bitmap.recycle()
        }
      }
    }

    // the cuts of tracks that have left the library, or of an older version of
    // a file, go: whatever is not named in `keep` (id-modified keys)
    AsyncFunction("prune") Coroutine { keep: List<String> ->
      withContext(Dispatchers.IO) {
        val alive = keep.toHashSet()
        var gone = 0
        dir.listFiles()?.forEach { file ->
          // <id>-<modified>-<size>.jpg[.part] or <id>-<modified>.none
          val stem = file.name.substringBefore('.')
          val parts = stem.split('-')
          val key = if (parts.size >= 3) "${parts[0]}-${parts[1]}" else stem
          if (stem.startsWith("own")) return@forEach
          if (key !in alive) {
            if (file.delete()) gone++
          }
        }
        gone
      }
    }
  }
}
