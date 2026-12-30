package com.virexo.app

import org.junit.Assert.*
import org.junit.Test

class ImagePreviewPolicyTest {
    @Test fun reducesLargeImagesAndPreservesSmallOnes() {
        assertEquals(1, ImagePreviewPolicy.sampleSize(1200, 1600))
        assertEquals(2, ImagePreviewPolicy.sampleSize(1601, 100))
        assertEquals(4, ImagePreviewPolicy.sampleSize(6000, 4000))
    }

    @Test fun rejectsInvalidOrExcessiveDimensionsWithoutIntegerOverflow() {
        assertThrows(IllegalArgumentException::class.java) { ImagePreviewPolicy.sampleSize(0, 80) }
        assertThrows(IllegalArgumentException::class.java) { ImagePreviewPolicy.sampleSize(10_000, 10_000) }
        assertThrows(IllegalArgumentException::class.java) { ImagePreviewPolicy.sampleSize(Int.MAX_VALUE, Int.MAX_VALUE) }
    }
}
