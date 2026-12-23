package app.waffled.core.design

import kotlin.test.Test
import kotlin.test.assertEquals

/** The twin of `apps/ios/Tests/SearchPickTests.swift`. */
class SearchPickTest {
    private val tags = listOf("weeknight", "freezer", "crème", "kid free", "fresh")

    private fun ordered(query: String, chosen: String? = null) =
        SearchPick.ordered(tags, query, { it }, { it == chosen })

    @Test
    fun theOpeningChoiceLeadsUntilASearch() {
        assertEquals(listOf("fresh", "weeknight", "freezer", "crème", "kid free"), ordered("", "fresh"))
        assertEquals(listOf("freezer", "fresh", "kid free"), ordered("fre", "kid free"))
    }

    @Test
    fun matchingIgnoresCaseAccentsAndOuterSpaces() {
        assertEquals(listOf("crème"), ordered(" CREME "))
        assertEquals(emptyList(), ordered("tofu"))
    }

    @Test
    fun emptyTextNamesTheSearch() {
        assertEquals("No tags match ‘tofu’", SearchPick.emptyText("tags", " tofu "))
        assertEquals("No tags yet.", SearchPick.emptyText("tags", " "))
    }
}
