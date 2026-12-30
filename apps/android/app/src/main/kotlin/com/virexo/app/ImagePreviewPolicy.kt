package com.virexo.app

internal object ImagePreviewPolicy {
    private const val maxSide = 1600
    private const val maxSourcePixels = 40_000_000L

    fun sampleSize(width: Int, height: Int): Int {
        require(width > 0 && height > 0 && width.toLong() * height.toLong() <= maxSourcePixels) {
            "Image is too large or cannot be previewed."
        }
        var sample = 1
        while ((maxOf(width, height).toLong() + sample - 1) / sample > maxSide) sample *= 2
        return sample
    }
}
