package app.waffled.feature.recipes

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import java.io.File

/** Named so the manifest can hold it beside another module's provider. */
class RecipePhotoProvider : FileProvider()

/** Where the camera app leaves a photo of a recipe until the import has read it. */
internal object RecipePhotoCapture {

    fun available(context: Context): Boolean =
        context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)

    /** The app declares CAMERA for the pantry scanner, so even handing off needs the grant. */
    fun granted(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    fun newUri(context: Context): Uri {
        val file = File.createTempFile("recipe_", ".jpg", folder(context).apply { mkdirs() })
        return FileProvider.getUriForFile(context, "${context.packageName}.recipephotos", file)
    }

    fun clear(context: Context) {
        folder(context).deleteRecursively()
    }

    private fun folder(context: Context) = File(context.cacheDir, "recipe_photos")
}
