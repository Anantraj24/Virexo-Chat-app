package com.virexo.app

internal data class CallAudioRoute(val id: Int, val label: String)

internal data class CallAudioRoutes(
    val choices: List<CallAudioRoute> = emptyList(),
    val selectedId: Int? = null,
    val selectedLabel: String = "System route",
    val feedback: String? = null,
)

/** Routing state is a platform observation, not a claim that an accepted request has taken effect. */
internal object CallAudioRoutePolicy {
    const val SYSTEM_DEFAULT = -1
    const val LEGACY_SPEAKER = -2

    fun modern(devices: List<CallAudioRoute>, current: CallAudioRoute?, feedback: String? = null): CallAudioRoutes {
        val clean = devices.filter { it.id >= 0 && it.label.isNotBlank() }.distinctBy { it.id }
            .sortedWith(compareBy<CallAudioRoute> { it.label }.thenBy { it.id })
        val observed = current?.takeIf { it.id >= 0 && it.label.isNotBlank() }
        return CallAudioRoutes(
            listOf(CallAudioRoute(SYSTEM_DEFAULT, "System default")) + clean,
            observed?.id,
            observed?.label ?: "System route",
            feedback,
        )
    }

    fun legacy(speaker: Boolean, feedback: String? = null) = CallAudioRoutes(
        listOf(CallAudioRoute(SYSTEM_DEFAULT, "System default"), CallAudioRoute(LEGACY_SPEAKER, "Speaker")),
        if (speaker) LEGACY_SPEAKER else null,
        if (speaker) "Speaker" else "System route",
        feedback,
    )

    fun mayRequest(routes: CallAudioRoutes, id: Int) = routes.choices.any { it.id == id }
}
