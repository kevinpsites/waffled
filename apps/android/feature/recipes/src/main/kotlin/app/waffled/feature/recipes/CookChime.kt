package app.waffled.feature.recipes

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager

/** Cook Mode's own alarm sound: the phone's alarm tone, looping on the alarm volume. */
internal class CookChime(private val context: Context) {

    private var player: MediaPlayer? = null

    fun start() {
        if (player != null) return
        // `Ringtone` only loops from API 28, so this is a player.
        for (type in listOf(RingtoneManager.TYPE_ALARM, RingtoneManager.TYPE_RINGTONE, RingtoneManager.TYPE_NOTIFICATION)) {
            val sound = RingtoneManager.getActualDefaultRingtoneUri(context, type) ?: RingtoneManager.getDefaultUri(type) ?: continue
            val candidate = MediaPlayer()
            val playing = runCatching {
                candidate.setAudioAttributes(attributes)
                candidate.setDataSource(context, sound)
                candidate.isLooping = true
                candidate.prepare()
                candidate.start()
            }.isSuccess
            if (playing) {
                player = candidate
                return
            }
            candidate.release()
        }
    }

    fun stop() {
        player?.runCatching { stop() }
        player?.release()
        player = null
    }

    companion object {
        val attributes: AudioAttributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
    }
}
