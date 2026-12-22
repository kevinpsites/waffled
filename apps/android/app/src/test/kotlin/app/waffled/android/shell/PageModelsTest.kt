package app.waffled.android.shell

import kotlin.test.Test
import kotlin.test.assertNotSame
import kotlin.test.assertSame

class PageModelsTest {
    @Test fun `a page still on the stack gets its own model back`() {
        val pages = PageModels()
        val recipe = pages.get("meals/1/recipe-a", "a") { Any() }
        pages.get("meals/2/recipe-b", "b") { Any() }
        assertSame(recipe, pages.get("meals/1/recipe-a", "a") { Any() })
    }

    @Test fun `the same page twice on a stack has two models`() {
        val pages = PageModels()
        assertNotSame(pages.get("meals/1/recipe-a", "a") { Any() }, pages.get("meals/3/recipe-a", "a") { Any() })
    }

    @Test fun `reopening a closed page starts fresh`() {
        val pages = PageModels()
        val first = pages.get("meals/1/recipe-a", "a") { Any() }
        pages.close("meals/1/recipe-a")
        assertNotSame(first, pages.get("meals/1/recipe-a", "a") { Any() })
    }
}
