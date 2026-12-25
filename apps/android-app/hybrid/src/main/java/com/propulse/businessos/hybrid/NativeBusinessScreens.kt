package com.propulse.businessos.hybrid

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import org.json.JSONObject

private val clay = Color(0xFF88352B)
private val paper = Color(0xFFF8F4F1)
private val ink = Color(0xFF2C1E1E)

@Composable
internal fun BusinessScreen(status: String, route: String?, props: JSONObject?, pending: JSONObject?, projectEdit: JSONObject?,
    saving: Boolean, back: () -> Unit, navigate: (String) -> Unit, save: (Map<String, String>) -> Unit,
    refreshNow: () -> Unit = {}) {
    val page = remember(route, props, pending?.toString(), projectEdit) {
        if (route == null || props == null) null else businessPage(route, props, pending, projectEdit)
    }
    var editing by remember(page?.editable) { mutableStateOf(false) }
    val module = route?.let(NativeDashboardPolicy::module)
    val registerList = module != null && module in NativeDashboardPolicy.registers &&
        route?.substringBefore('?') == "/dashboard/operations/$module"
    val directory = route?.let {
        it in NativeDashboardPolicy.directories || module == "quotations" || module == "operations" || registerList
    } == true
    val finance = module == "finance" || module == "expenses"
    val leads = route != null && module == "leads" &&
        props?.optBoolean("directoryComplete") == true
    var query by remember { mutableStateOf(if (leads) Uri.parse(route.orEmpty()).getQueryParameter("q").orEmpty() else "") }
    val rows = remember(page, query) {
        page?.entries.orEmpty().filter { !directory || query.isBlank() ||
            it.title.contains(query.trim(), true) || it.text.contains(query.trim(), true) }
    }
    MaterialTheme(colorScheme = lightColorScheme(
        primary = clay,
        onPrimary = Color.White,
        primaryContainer = Color(0xFFF3DDD6),
        onPrimaryContainer = clay,
        secondary = Color(0xFFB95238),
        background = paper,
        onBackground = ink,
        surface = Color.White,
        onSurface = ink,
    )) {
        Column(Modifier.fillMaxSize().background(paper).safeDrawingPadding().imePadding()) {
            Row(Modifier.fillMaxWidth().background(Brush.horizontalGradient(listOf(clay, Color(0xFFB95238))))
                .padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("BUSINESS OS", color = Color.White, style = MaterialTheme.typography.labelMedium)
                    Text(page?.title ?: "Workspace", color = Color.White, fontWeight = FontWeight.Bold,
                        style = MaterialTheme.typography.headlineSmall)
                }
                TextButton(onClick = refreshNow, enabled = !saving) { Text("Refresh", color = Color.White) }
                TextButton(onClick = back) { Text("Back", color = Color.White) }
            }
            if (finance) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = module == "finance",
                        onClick = { if (module != "finance") navigate("/dashboard/finance?tab=invoices") },
                        label = { Text("Invoices") })
                    FilterChip(selected = module == "expenses",
                        onClick = { if (module != "expenses") navigate("/dashboard/finance?tab=expenses") },
                        label = { Text("Expenses") })
                }
            }
            Text(if (props != null && page == null) "Record unavailable. Check access and sync again." else status,
                Modifier.padding(horizontal = 18.dp, vertical = 10.dp), style = MaterialTheme.typography.bodySmall)
            LazyColumn(contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (leads || directory) item {
                    OutlinedTextField(value = query, onValueChange = { query = it.take(80) },
                        label = { Text(when {
                            leads -> "Search leads"
                            route?.startsWith("/dashboard/quotations") == true && route != "/dashboard/quotations/packages" -> "Search this page"
                            else -> "Search saved records"
                        }) },
                        singleLine = true,
                        trailingIcon = if (!leads && query.isNotBlank()) ({
                            TextButton(onClick = { query = "" }) { Text("Clear") }
                        }) else null,
                        modifier = Modifier.fillMaxWidth())
                    if (leads) Row {
                        Button(onClick = {
                            navigate(Uri.parse("/dashboard/crm/leads").buildUpon().clearQuery()
                                .appendQueryParameter("q", query.trim()).build().toString())
                        }, enabled = query.isNotBlank()) { Text("Search") }
                        TextButton(onClick = { query = ""; navigate("/dashboard/crm/leads") }) { Text("Clear filters") }
                    }
                }
                if (page?.editable == true) item {
                    Button(onClick = { editing = true }, enabled = !saving) { Text(if (projectEdit == null) "Edit lead" else "Edit project") }
                }
                if (page != null && rows.isEmpty()) item {
                    Text(if (query.isBlank()) "No saved records in this view" else "No matching records")
                }
                items(rows) { entry ->
                    if (entry.heading) {
                        Text(entry.title, Modifier.padding(top = 12.dp), color = clay,
                            style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    } else {
                        val action = entry.link
                        Surface(modifier = Modifier.fillMaxWidth(), color = Color.White,
                            shape = RoundedCornerShape(16.dp), shadowElevation = 1.dp) {
                            Row(modifier = (if (action != null) Modifier.clickable { navigate(action) } else Modifier)
                                .padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                                    Text(entry.title, fontWeight = FontWeight.SemiBold, color = ink)
                                    if (entry.text.isNotBlank()) Text(entry.text, color = Color(0xFF705B55),
                                        style = MaterialTheme.typography.bodyMedium)
                                    entry.progress?.let { amount ->
                                        LinearProgressIndicator(progress = { amount / 100f },
                                            trackColor = Color(0xFFEDE2DD), modifier = Modifier.fillMaxWidth())
                                        Text("$amount%", style = MaterialTheme.typography.labelSmall)
                                    }
                                }
                                if (action != null) Text("›", color = clay, style = MaterialTheme.typography.headlineSmall)
                            }
                        }
                    }
                }
            }
        }
        if (editing && page?.editable == true && props != null) {
            val source = projectEdit?.getJSONObject("fields") ?: props.getJSONObject("lead")
            val recordVersion = projectEdit?.optInt("version", 0) ?: props.getJSONObject("lead").optInt("version", 0)
            RecordEditor(source, recordVersion, projectEdit != null, saving, { editing = false }, save)
        }
    }
}

@Composable
private fun RecordEditor(source: JSONObject, recordVersion: Int, project: Boolean, saving: Boolean,
    close: () -> Unit, save: (Map<String, String>) -> Unit) {
    val labels = if (project) projectFields else leadFields
    val initialVersion = remember { recordVersion }
    val original = remember { labels.keys.associateWith { source.label(it) } }
    var inputs by remember { mutableStateOf(original) }
    val stale = recordVersion != initialVersion
    val valid = inputs.getValue("name").isNotBlank()
    AlertDialog(onDismissRequest = { if (!saving) close() }, title = { Text(if (project) "Edit project" else "Edit lead") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (stale) Text("Record updated during sync. Cancel and reopen to edit the latest version.",
                    color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                labels.forEach { (field, title) ->
                    OutlinedTextField(value = inputs.getValue(field),
                        onValueChange = { inputs = inputs + (field to it.take(10000)) },
                        label = { Text(title) }, enabled = !saving && !stale, singleLine = field != "notes",
                        isError = field == "name" && !valid)
                }
            }
        },
        confirmButton = {
            Button(enabled = !saving && !stale && valid && inputs != original, onClick = { save(inputs) }) {
                Text(if (saving) "Saving…" else "Save on phone")
            }
        },
        dismissButton = { TextButton(onClick = close, enabled = !saving) { Text("Cancel") } })
}
