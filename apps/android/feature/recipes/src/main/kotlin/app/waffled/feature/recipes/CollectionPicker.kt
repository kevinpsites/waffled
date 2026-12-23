package app.waffled.feature.recipes

import androidx.compose.runtime.Immutable
import app.waffled.core.food.CollectionDTO
import app.waffled.core.food.FoodApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * The Add to collection sheet's state. With a [recipeId] every toggle saves at once; without
 * one (a recipe still being edited) a toggle only reports the choice through [onChange].
 */
class CollectionPicker(
    private val food: FoodApi,
    private val recipeId: String?,
    selected: List<String>,
    private val onChange: (List<String>) -> Unit,
    /** A toggle reached the server, so other screens can refetch. */
    private val onSaved: () -> Unit = {},
) {
    @Immutable
    data class State(
        val collections: List<CollectionDTO> = emptyList(),
        val selected: List<String> = emptyList(),
        val loading: Boolean = true,
        val loadFailed: Boolean = false,
        val failed: Boolean = false,
    )

    private val _state = MutableStateFlow(State(selected = selected))
    val state: StateFlow<State> = _state.asStateFlow()

    suspend fun load() {
        val found = runCatching { food.collections() }.getOrNull()
        _state.update { it.copy(collections = found.orEmpty(), loading = false, loadFailed = found == null) }
    }

    suspend fun toggle(id: String) {
        val adding = flip(id)
        _state.update { it.copy(failed = false) }
        val recipes = listOf(recipeId ?: return)
        val saved = runCatching {
            if (adding) food.addToCollection(id, recipeIds = recipes)
            else food.removeFromCollection(id, recipeIds = recipes)
        }
        if (saved.isSuccess) {
            onSaved()
        } else {
            // Only this one goes back: another toggle may have landed meanwhile.
            if ((id in _state.value.selected) == adding) flip(id)
            _state.update { it.copy(failed = true) }
        }
    }

    suspend fun create(name: String) {
        val trimmed = name.trim().ifEmpty { return }
        val made = runCatching { food.createCollection(trimmed) }.getOrNull()
        if (made == null) {
            _state.update { it.copy(failed = true) }
            return
        }
        _state.update { s ->
            s.copy(collections = (s.collections + made).sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name }))
        }
        toggle(made.id)
    }

    private fun flip(id: String): Boolean {
        val (ids, adding) = CollectionMembership.toggled(_state.value.selected, id)
        _state.update { it.copy(selected = ids) }
        onChange(ids)
        return adding
    }
}
