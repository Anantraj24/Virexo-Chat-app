package com.virexo.app

import org.junit.Assert.*
import org.junit.Test

class EmailCodeInputTest {
    @Test
    fun normalizesEmailWithoutAcceptingInvalidAddresses() {
        assertEquals("user@example.test", EmailCodeInput.normalizedEmail(" User@Example.Test "))
        listOf("", "a@", "@example.test", "a b@example.test", "a@b@c", "x".repeat(255) + "@example.test")
            .forEach { assertNull(EmailCodeInput.normalizedEmail(it)) }
    }

    @Test
    fun retainsLeadingZeroAndAsciiDigitsOnly() {
        assertEquals("012345", EmailCodeInput.digits("01a2-3 4５56"))
        assertTrue(EmailCodeInput.validCode("012345"))
        assertFalse(EmailCodeInput.validCode("12345"))
        assertFalse(EmailCodeInput.validCode("12345５"))
        assertFalse(EmailCodeInput.validCode("1234567"))
    }

    @Test
    fun roundsCooldownUpUntilDeadline() {
        assertEquals(60L, EmailCodeInput.resendSeconds(61_000L, 1_000L))
        assertEquals(1L, EmailCodeInput.resendSeconds(61_000L, 60_999L))
        assertEquals(0L, EmailCodeInput.resendSeconds(61_000L, 61_000L))
        assertEquals(0L, EmailCodeInput.resendSeconds(61_000L, 62_000L))
    }
}
