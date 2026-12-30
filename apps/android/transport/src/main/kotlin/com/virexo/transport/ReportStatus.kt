package com.virexo.transport

import java.time.Instant

enum class ReportTarget(val field: String, val label: String) {
    USER("reportedUserId", "User"), MESSAGE("reportedMessageId", "Message"), CONVERSATION("reportedConversationId", "Conversation");
}
enum class ReportReason(val value: String, val label: String) {
    SPAM("spam", "Spam"), HARASSMENT("harassment", "Harassment"), INAPPROPRIATE("inappropriate", "Inappropriate content"), OTHER("other", "Other");
}
data class OwnReport(val id: String, val type: String, val reason: String, val status: String,
    val createdAt: Instant, val updatedAt: Instant)
data class OwnReportPage(val entries: List<OwnReport>, val next: String?)
