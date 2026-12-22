package app.waffled.feature.recipes

import app.waffled.core.food.RecipeCookDTO
import kotlinx.serialization.json.JsonObject

/** Stand-ins for the server and the phone's alarm, shared by the cook-session suites. */
object CookFakes {

    class Alarm : CookAlarm {
        val scheduled = mutableListOf<Pair<String, CookTimerLink>>()
        val cancelled = mutableListOf<String>()
        val rung = mutableListOf<String>()
        var stopped = 0
        var canRing = true
        private var stopHandler: ((String) -> Unit)? = null

        /** Stop, tapped on a timer's notification. */
        fun tapStop(timerId: String) = stopHandler!!(timerId)

        override fun schedule(timer: CookTimer, link: CookTimerLink) {
            scheduled += timer.id to link
        }

        override fun cancel(timerId: String) {
            cancelled += timerId
        }

        override fun ring(timer: CookTimer, link: CookTimerLink): Boolean {
            if (canRing) rung += timer.id
            return canRing
        }

        override fun onStopped(handler: (String) -> Unit) {
            stopHandler = handler
        }

        override fun stop() {
            stopped += 1
        }
    }

    class Api(
        val details: Map<String, RecipeDetailDTO> = emptyMap(),
        val meals: Map<String, MealDTO> = emptyMap(),
    ) : CookApi {
        /** Every log, as "night e1 {…}" or "recipe r1 {…}". */
        val logged = mutableListOf<String>()
        var failOn: Set<String> = emptySet()
        var matches: List<RecipeMatch> = emptyList()
        val matchedFor = mutableListOf<String>()
        var cooks: Map<String, List<RecipeCookDTO>> = emptyMap()

        override suspend fun recipeDetail(id: String) = details[id] ?: error("no such recipe $id")
        override suspend fun meal(id: String) = meals[id] ?: error("no such meal $id")

        override suspend fun logCook(recipeId: String, body: JsonObject) = log("recipe", recipeId, body)
        override suspend fun markNightCooked(entryId: String, body: JsonObject) = log("night", entryId, body)
        private fun log(kind: String, id: String, body: JsonObject) {
            check(id !in failOn) { "offline" }
            logged += "$kind $id $body"
        }

        override suspend fun recipeCooks(recipeId: String) = cooks[recipeId] ?: error("offline")

        override suspend fun pantryForRecipe(recipeId: String): List<RecipeMatch> {
            matchedFor += recipeId
            return matches
        }
    }
}
