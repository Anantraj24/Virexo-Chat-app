package com.virexo.transport

import org.junit.Assume.assumeTrue
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class ReportTransportTest {
    @Test fun reportsVisibleTargetsAndListsOnlyOwnStatusAcrossDevices() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable API only", origin != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val name = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER"))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val owner = VirexoApi(local, allowLocalHttp = true)
        val sibling = VirexoApi(local, allowLocalHttp = true)
        val peer = VirexoApi(local, allowLocalHttp = true)
        val outsider = VirexoApi(local, allowLocalHttp = true)
        val a = owner.login(name, password)
        assertEquals(a.id, sibling.login(name, password).id)
        val b = peer.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER")), password)
        val c = outsider.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_OUTSIDER_USER")), password)
        try {
            val room = owner.createGroup(a.id, "Report transport fixture", "", listOf(b.id)).id
            val message = peer.sendText(room, "Report check fixture", "report-test-fixture")
            val id = owner.submitReport(a.id, ReportTarget.MESSAGE, message, ReportReason.SPAM, "Synthetic context")
            assertEquals(id, sibling.submitReport(a.id, ReportTarget.MESSAGE, message, ReportReason.OTHER, "Retry"))
            val roomReport = owner.submitReport(a.id, ReportTarget.CONVERSATION, room, ReportReason.OTHER, "")
            val userReport = owner.submitReport(a.id, ReportTarget.USER, b.id, ReportReason.HARASSMENT, "")
            val all = sibling.ownReports(a.id).entries
            assertEquals(setOf(id, roomReport, userReport), all.map { it.id }.toSet())
            val page = sibling.ownReports(a.id, limit = 1)
            val cursor = assertNotNull(page.next)
            val second = owner.ownReports(a.id, cursor, limit = 1)
            val third = owner.ownReports(a.id, assertNotNull(second.next), limit = 1)
            assertEquals(all.map { it.id }, (page.entries + second.entries + third.entries).map { it.id })
            assertEquals("spam", all.single { it.id == id }.reason)
            assertEquals("pending", all.single { it.id == id }.status)
            assertTrue(outsider.ownReports(c.id).entries.isEmpty())
            assertEquals(404, assertFailsWith<ApiFailure> { outsider.ownReports(c.id, id) }.status)
            assertEquals(404, assertFailsWith<ApiFailure> { outsider.submitReport(c.id, ReportTarget.MESSAGE, message, ReportReason.SPAM, "") }.status)
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { peer.ownReports(a.id) }.code)
        } finally {
            listOf(owner, sibling, peer, outsider).forEach { runCatching { it.logout() } }
        }
    }
}
