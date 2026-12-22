package app.waffled.core.design

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Live voice dictation via the platform [SpeechRecognizer] — the Android twin of the iOS
 * `Dictation` (SFSpeechRecognizer). Streams a running transcript into [transcript]; the
 * caller mirrors it into its text field.
 *
 * [rememberDictation] makes one that asks for the microphone itself; [start] alone needs
 * RECORD_AUDIO already granted. Must be created and driven on the main thread, as SpeechRecognizer requires.
 */
class Dictation(private val context: Context) {

    internal var askForMicrophone: () -> Unit = {}

    private val _isListening = MutableStateFlow(false)
    val isListening: StateFlow<Boolean> = _isListening.asStateFlow()

    private val _transcript = MutableStateFlow("")
    val transcript: StateFlow<String> = _transcript.asStateFlow()

    /** True once we know recognition can't run (no permission, no recognizer service). */
    private val _unavailable = MutableStateFlow(false)
    val unavailable: StateFlow<Boolean> = _unavailable.asStateFlow()

    private var recognizer: SpeechRecognizer? = null

    fun markUnavailable() {
        _unavailable.value = true
    }

    /** Starts or stops, asking for the microphone the first time. */
    fun toggle() {
        val granted = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        when {
            _isListening.value -> stop()
            granted -> start()
            else -> askForMicrophone()
        }
    }

    fun start() {
        if (_isListening.value) return
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            markUnavailable()
            return
        }
        // The last session may still be finishing, and its words would land in this one. Not on a
        // new recognizer: cancelling before it connects reports an error.
        recognizer?.cancel()
        val r = recognizer ?: SpeechRecognizer.createSpeechRecognizer(context).also {
            it.setRecognitionListener(listener)
            recognizer = it
        }
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        }
        _transcript.value = ""
        _isListening.value = true
        r.startListening(intent)
    }

    fun stop() {
        if (!_isListening.value) return
        _isListening.value = false
        recognizer?.stopListening()
    }

    /** Stops and drops what is still being worked out; after [stop] a last transcript can arrive. */
    fun cancel() {
        _isListening.value = false
        recognizer?.cancel()
    }

    /** Release the recognizer — call when the sheet leaves composition. */
    fun destroy() {
        _isListening.value = false
        recognizer?.destroy()
        recognizer = null
    }

    private fun best(results: Bundle?): String? =
        results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.takeIf { it.isNotBlank() }

    private val listener = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) = Unit
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit

        override fun onPartialResults(partialResults: Bundle?) {
            best(partialResults)?.let { _transcript.value = it }
        }

        override fun onResults(results: Bundle?) {
            best(results)?.let { _transcript.value = it }
            _isListening.value = false
        }

        override fun onError(error: Int) {
            if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) markUnavailable()
            _isListening.value = false
        }
    }
}

/** A [Dictation] that lives as long as the caller and asks for the microphone when first used. */
@Composable
fun rememberDictation(): Dictation {
    val context = LocalContext.current.applicationContext
    val dictation = remember { Dictation(context) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) dictation.start() else dictation.markUnavailable()
    }
    dictation.askForMicrophone = { permission.launch(Manifest.permission.RECORD_AUDIO) }
    DisposableEffect(dictation) { onDispose { dictation.destroy() } }
    return dictation
}

/** What was [typed] before dictating, with what was [heard] after it. */
fun dictatedAfter(typed: String, heard: String): String =
    listOf(typed.trim(), heard.trim()).filter { it.isNotEmpty() }.joinToString(" ")
