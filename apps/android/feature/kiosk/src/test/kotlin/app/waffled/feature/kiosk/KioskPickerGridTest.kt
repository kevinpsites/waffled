package app.waffled.feature.kiosk

import kotlin.test.Test
import kotlin.test.assertEquals

/** The face grid: 160-220 wide cards, and a grid only as wide as its faces so they sit centred. */
class KioskPickerGridTest {

    @Test fun fourFacesFillALandscapeTablet() =
        assertEquals(KioskPickerGrid(columns = 4, width = 844f), KioskPickerGrid.fit(available = 844f, faces = 4))

    @Test fun aShortFamilyGetsANarrowerGridOfCappedCards() =
        assertEquals(KioskPickerGrid(columns = 2, width = 464f), KioskPickerGrid.fit(available = 844f, faces = 2))

    @Test fun aBigFamilyWraps() =
        assertEquals(KioskPickerGrid(columns = 4, width = 844f), KioskPickerGrid.fit(available = 844f, faces = 9))

    @Test fun aNarrowScreenKeepsOneFullWidthColumn() =
        assertEquals(KioskPickerGrid(columns = 1, width = 150f), KioskPickerGrid.fit(available = 150f, faces = 4))

    @Test fun noFacesStillGivesAColumn() =
        assertEquals(1, KioskPickerGrid.fit(available = 844f, faces = 0).columns)
}
