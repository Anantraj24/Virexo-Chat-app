package com.virexo.app

import com.virexo.transport.Identity
import org.junit.Assert.*
import org.junit.Test

class PeopleSelectionTest {
    private fun person(id: String) = Identity(id, id, id)

    @Test fun omitsSelfAndDeduplicatesSearchHits() {
        assertEquals(listOf(person("a"), person("b")),
            PeopleSelection.results("self", listOf(person("a"), person("self"), person("b"), person("a"))))
    }

    @Test fun selectionPersistsAcrossSearchesAndTogglesById() {
        val original = PeopleSelection.toggle("self", emptyList(), person("a"))
        assertEquals(original, PeopleSelection.toggle("self", original, person("self")))
        val both = PeopleSelection.toggle("self", original, person("b"))
        assertEquals(listOf(person("a"), person("b")), both)
        assertEquals(listOf(person("b")), PeopleSelection.toggle("self", both, Identity("a", "updated", "")))
    }

    @Test fun validatesNameLimitsAndCapsTheNumberOfSelectedMembers() {
        val max = (1..PeopleSelection.maxMembers).map { person("u$it") }
        assertEquals(max, PeopleSelection.toggle("self", max, person("extra")))
        assertTrue(PeopleSelection.validGroup(" Study group ", "", max))
        assertFalse(PeopleSelection.validGroup(" ", "", max))
        assertFalse(PeopleSelection.validGroup("g".repeat(101), "", max))
        assertFalse(PeopleSelection.validGroup("Valid", "x".repeat(501), max))
        assertFalse(PeopleSelection.validGroup("Valid", "", emptyList()))
        assertFalse(PeopleSelection.validGroup("Valid", "", listOf(person("a"), person("a"))))
    }
}
