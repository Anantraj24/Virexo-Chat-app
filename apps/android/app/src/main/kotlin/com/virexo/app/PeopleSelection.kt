package com.virexo.app

import com.virexo.transport.Identity

internal enum class NewConversationMode { DIRECT, GROUP }

internal object PeopleSelection {
    const val maxMembers = 20

    fun results(accountId: String, hits: List<Identity>): List<Identity> =
        hits.filter { it.id != accountId }.distinctBy(Identity::id)

    fun toggle(accountId: String, selected: List<Identity>, person: Identity): List<Identity> {
        if (person.id == accountId) return selected
        if (selected.any { it.id == person.id }) return selected.filterNot { it.id == person.id }
        if (selected.size >= maxMembers) return selected
        return selected + person
    }

    fun validGroup(name: String, description: String, selected: List<Identity>): Boolean =
        name.trim().length in 1..100 && description.trim().length <= 500 &&
            selected.size in 1..maxMembers && selected.distinctBy(Identity::id).size == selected.size
}
