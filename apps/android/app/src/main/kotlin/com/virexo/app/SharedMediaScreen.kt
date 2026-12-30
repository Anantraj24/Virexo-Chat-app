package com.virexo.app

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

@Composable
internal fun SharedMediaScreen(ui: ChatUi, model: ChatViewModel) {
    val gallery = ui.galleryState ?: return
    if (!gallery.scoped(ui.identity?.id, ui.room?.id) || ui.cachedHistory) return
    val export = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) {
        model.exportGalleryAttachment(it)
    }
    val format = remember { DateTimeFormatter.ofLocalizedDateTime(FormatStyle.SHORT).withZone(ZoneId.systemDefault()) }
    val categories = listOf(null to "All files", "image" to "Images", "video" to "Videos", "audio" to "Audio", "document" to "Documents")
    var filtersOpen by remember(gallery.accountId, gallery.roomId) { mutableStateOf(false) }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Box {
                OutlinedButton(onClick = { filtersOpen = true }, enabled = !ui.busy) {
                    Text(categories.first { it.first == gallery.type }.second)
                }
                DropdownMenu(expanded = filtersOpen, onDismissRequest = { filtersOpen = false }) {
                    categories.forEach { (kind, title) ->
                        DropdownMenuItem(text = { Text(title) }, onClick = { filtersOpen = false; model.filterGallery(kind) })
                    }
                }
            }
            TextButton(onClick = model::refreshGallery, enabled = !ui.busy) { Text("Refresh") }
        }
        if (gallery.entries == null && !ui.busy) Text("Refresh to check the latest shared files.")
        if (gallery.entries?.isEmpty() == true) Text("No shared private files in this category.")
        Text("Choose a file to save a copy. Access is checked again before downloading.",
            style = MaterialTheme.typography.bodySmall)
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            items(gallery.entries.orEmpty(), key = { it.attachment.id }) { entry ->
                val file = entry.attachment
                Card(Modifier.fillMaxWidth()) {
                    Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Column(Modifier.weight(1f)) {
                            Text(file.filename, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text("${file.type.replaceFirstChar { it.uppercase() }} · ${(file.size + 1023) / 1024} KiB",
                                style = MaterialTheme.typography.bodySmall)
                            Text(format.format(entry.createdAt), style = MaterialTheme.typography.bodySmall)
                        }
                        TextButton(onClick = {
                            model.beginGalleryExport(file.id)?.let { filename ->
                                try { export.launch(filename) }
                                catch (_: android.content.ActivityNotFoundException) { model.exportGalleryAttachment(null) }
                                catch (_: SecurityException) { model.exportGalleryAttachment(null) }
                            }
                        }, enabled = !ui.busy) { Text("Save copy") }
                    }
                }
            }
            if (gallery.next != null) item(key = "gallery-more") {
                TextButton(onClick = model::moreGallery, enabled = !ui.busy) { Text("Older files") }
            }
        }
    }
}
