package com.propulse.businessos.hybrid

import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject

private val clay = Color(0xFF88352B)
private val terracotta = Color(0xFFB95238)
private val claySoft = Color(0xFFF3DDD6)
private val paper = Color(0xFFF8F4F1)
private val hairline = Color(0xFFEDE2DD)
private val ink = Color(0xFF2C1E1E)
private val muted = Color(0xFF705B55)
private val goodBg = Color(0xFFE6F4EA)
private val goodFg = Color(0xFF1E6E3B)
private val warnBg = Color(0xFFFFF4E0)
private val warnFg = Color(0xFF8F5400)
private val dangerBg = Color(0xFFFCE8E6)
private val dangerFg = Color(0xFFB3261E)

private fun JSONObject.jsonRows(field: String): List<JSONObject> {
    val array = optJSONArray(field) ?: return emptyList()
    return (0 until array.length()).mapNotNull { array.optJSONObject(it) }
}

private data class NavTab(val label: String, val badge: String, val route: String, val matches: (String?) -> Boolean)

private val bottomTabs = listOf(
    NavTab("Home", "H", "/dashboard") { it == "dashboard" },
    NavTab("Leads", "L", "/dashboard/crm/leads") { it == "leads" || it?.startsWith("lead-workspaces:") == true },
    NavTab("Projects", "P", "/dashboard/projects") { it == "projects" || it?.startsWith("project-workspaces:") == true },
    NavTab("Quotes", "Q", "/dashboard/quotations") { it == "quotations" || it == "packages" || it?.startsWith("quotation-workspaces:") == true },
    NavTab("Finance", "₹", "/dashboard/finance?tab=invoices") { it == "finance" || it == "expenses" },
)

private val tileColors = listOf(
    Color(0xFF88352B), Color(0xFF2B6B6B), Color(0xFF4A5888), Color(0xFF9C5E1F),
    Color(0xFF6B4E71), Color(0xFF3E704D), Color(0xFFA0433E), Color(0xFF4B647A),
)

private fun statusTone(raw: String): Pair<Color, Color>? {
    val value = raw.trim().lowercase()
    return when {
        value.isEmpty() -> null
        listOf("overdue", "blocked", "rejected", "cancel", "failed", "lost").any { it in value } -> dangerBg to dangerFg
        listOf("on hold", "pending", "draft", "in_progress", "in progress", "ongoing", "partial", "sent", "review").any { it in value } -> warnBg to warnFg
        listOf("paid", "completed", "approved", "verified", "active", "connected", "won", "done", "closed").any { it in value } -> goodBg to goodFg
        else -> null
    }
}

private fun extractBadge(text: String): String? =
    text.split("·").map { it.trim() }.firstOrNull { statusTone(it) != null && it.length <= 22 }

@Composable
internal fun BusinessScreen(status: String, route: String?, props: JSONObject?, pending: JSONObject?, projectEdit: JSONObject?,
    saving: Boolean, back: () -> Unit, navigate: (String) -> Unit, save: (Map<String, String>) -> Unit,
    refreshNow: () -> Unit = {}, openFull: ((String) -> Unit)? = null) {
    val page = remember(route, props, pending?.toString(), projectEdit) {
        if (route == null || props == null) null else businessPage(route, props, pending, projectEdit)
    }
    var editing by remember(page?.editable) { mutableStateOf(false) }
    val module = route?.let(NativeDashboardPolicy::module)
    val isDashboard = module == "dashboard" && props != null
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
    val offline = status.contains("Offline", true) || status.contains("unavailable", true)
    val teamText = remember(props, isDashboard) {
        if (!isDashboard) "" else props?.optJSONObject("team")?.let { t ->
            if (t.isNull("active")) "" else "${t.label("active")}" +
                if (t.isNull("total")) " active team" else " of ${t.label("total")} team active"
        }.orEmpty()
    }
    MaterialTheme(colorScheme = lightColorScheme(
        primary = clay,
        onPrimary = Color.White,
        primaryContainer = claySoft,
        onPrimaryContainer = clay,
        secondary = terracotta,
        background = paper,
        onBackground = ink,
        surface = Color.White,
        onSurface = ink,
    )) {
        Column(Modifier.fillMaxSize().background(paper).safeDrawingPadding().imePadding()) {
            HeaderBar(
                title = page?.title ?: "Workspace",
                subtitle = if (props != null && page == null) "Record unavailable. Check access and sync again." else status,
                teamBadge = teamText,
                offline = offline,
                loading = status.startsWith("Opening", true) || status.startsWith("Refreshing", true),
                saving = saving,
                isDashboard = isDashboard,
                openFull = if (route != null && openFull != null) ({ openFull(route) }) else null,
                back = back,
                refreshNow = refreshNow,
            )
            if (finance) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = module == "finance",
                        onClick = { if (module != "finance") navigate("/dashboard/finance?tab=invoices") },
                        label = { Text("Invoices", fontWeight = FontWeight.Medium) })
                    FilterChip(selected = module == "expenses",
                        onClick = { if (module != "expenses") navigate("/dashboard/finance?tab=expenses") },
                        label = { Text("Expenses", fontWeight = FontWeight.Medium) })
                    Spacer(Modifier.weight(1f))
                    Text("${rows.count { !it.heading }} items", Modifier.align(Alignment.CenterVertically),
                        color = muted, style = MaterialTheme.typography.labelMedium)
                }
            }
            Box(Modifier.weight(1f).fillMaxWidth()) {
                if (isDashboard && props != null) {
                    DashboardFeed(props = props, navigate = navigate)
                } else {
                    ModuleFeed(
                        page = page,
                        rows = rows,
                        leads = leads,
                        directory = directory,
                        route = route,
                        module = module,
                        query = query,
                        saving = saving,
                        projectEdit = projectEdit,
                        onQuery = { query = it.take(80) },
                        onSearchLeads = {
                            navigate(Uri.parse("/dashboard/crm/leads").buildUpon().clearQuery()
                                .appendQueryParameter("q", query.trim()).build().toString())
                        },
                        onClearLeads = { query = ""; navigate("/dashboard/crm/leads") },
                        onEdit = { editing = true },
                        navigate = navigate,
                    )
                }
            }
            BottomNavBar(currentModule = module, navigate = navigate)
        }
        if (editing && page?.editable == true && props != null) {
            val source = projectEdit?.getJSONObject("fields") ?: props.getJSONObject("lead")
            val recordVersion = projectEdit?.optInt("version", 0) ?: props.getJSONObject("lead").optInt("version", 0)
            RecordEditor(source, recordVersion, projectEdit != null, saving, { editing = false }, save)
        }
    }
}

@Composable
private fun HeaderBar(
    title: String,
    subtitle: String,
    teamBadge: String,
    offline: Boolean,
    loading: Boolean,
    saving: Boolean,
    isDashboard: Boolean,
    openFull: (() -> Unit)?,
    back: () -> Unit,
    refreshNow: () -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(bottomStart = 24.dp, bottomEnd = 24.dp),
        color = Color.Transparent,
        shadowElevation = 4.dp,
    ) {
        Column(
            Modifier.fillMaxWidth()
                .background(Brush.horizontalGradient(listOf(clay, terracotta)))
                .padding(horizontal = 16.dp, vertical = if (isDashboard) 16.dp else 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Row(
                    Modifier.clip(RoundedCornerShape(50)).background(Color.White.copy(alpha = 0.16f))
                        .padding(horizontal = 10.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Box(Modifier.size(7.dp).clip(CircleShape)
                        .background(if (offline) Color(0xFFFFD180) else Color(0xFF9BE7A8)))
                    Text("BUSINESS OS", color = Color.White, fontSize = 10.sp,
                        fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp)
                }
                Spacer(Modifier.weight(1f))
                if (openFull != null) {
                    TextButton(
                        onClick = openFull,
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                    ) { Text("Full", color = Color.White, fontWeight = FontWeight.SemiBold) }
                }
                TextButton(
                    onClick = refreshNow,
                    enabled = !saving,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                ) { Text("Refresh", color = Color.White, fontWeight = FontWeight.SemiBold) }
                TextButton(
                    onClick = back,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                ) { Text("Back", color = Color.White, fontWeight = FontWeight.SemiBold) }
            }
            Text(title, color = Color.White, fontWeight = FontWeight.Bold,
                style = MaterialTheme.typography.headlineSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(subtitle, color = Color.White.copy(alpha = 0.88f),
                    style = MaterialTheme.typography.bodySmall, maxLines = 1,
                    overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (teamBadge.isNotBlank()) {
                    Text(teamBadge, color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Medium,
                        modifier = Modifier.clip(RoundedCornerShape(50))
                            .background(Color.White.copy(alpha = 0.18f))
                            .padding(horizontal = 10.dp, vertical = 3.dp))
                }
            }
            if (loading) {
                LinearProgressIndicator(
                    color = Color.White,
                    trackColor = Color.White.copy(alpha = 0.25f),
                    modifier = Modifier.fillMaxWidth().height(3.dp).clip(RoundedCornerShape(50)),
                )
            }
        }
    }
}

@Composable
private fun DashboardFeed(props: JSONObject, navigate: (String) -> Unit) {
    val metrics = remember(props) { props.jsonRows("metrics") }
    val links = remember(props) {
        (props.jsonRows("navigation") + props.jsonRows("actions"))
            .distinctBy { it.label("href") }
            .filter {
                val href = it.label("href")
                href != "/dashboard" && NativeDashboardPolicy.module(href) != null
            }
    }
    val attention = remember(props) { props.jsonRows("attention") }
    val projects = remember(props) { props.jsonRows("projects") }
    val finance = remember(props) { props.optJSONObject("finance") }
    val recentInvoices = remember(props) { props.jsonRows("invoices") }
    val recentExpenses = remember(props) { props.jsonRows("expenses") }

    LazyColumn(
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (metrics.isNotEmpty()) {
            item { SectionTitle("Business overview", "${metrics.size} key metrics") }
            items(metrics.withIndex().toList().chunked(2)) { pair ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    pair.forEach { (idx, metric) ->
                        KpiCard(
                            title = metric.label("title"),
                            value = metric.label("value").ifBlank { "—" },
                            detail = metric.label("detail"),
                            accent = tileColors[idx % tileColors.size],
                            href = metric.label("href").takeIf { NativeDashboardPolicy.module(it) != null },
                            modifier = Modifier.weight(1f),
                            navigate = navigate,
                        )
                    }
                    if (pair.size == 1) Spacer(Modifier.weight(1f))
                }
            }
        }

        item {
            AttentionCard(attention = attention, navigate = navigate)
        }

        if (finance != null) {
            item {
                FinanceOverviewCard(finance = finance, navigate = navigate)
            }
        }

        if (links.isNotEmpty()) {
            item { SectionTitle("Workspace modules", "Tap to open") }
            items(links.withIndex().toList().chunked(2)) { pair ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    pair.forEach { (index, link) ->
                        val label = link.label("label").ifBlank { link.label("title") }
                        val href = link.label("href")
                        WorkspaceTile(
                            label = label,
                            detail = link.label("detail"),
                            accent = tileColors[index % tileColors.size],
                            modifier = Modifier.weight(1f),
                            onClick = { navigate(href) },
                        )
                    }
                    if (pair.size == 1) Spacer(Modifier.weight(1f))
                }
            }
        }

        if (projects.isNotEmpty()) {
            item {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    SectionTitle("Active projects", "${projects.size} tracked")
                    Spacer(Modifier.weight(1f))
                    TextButton(onClick = { navigate("/dashboard/projects") }) {
                        Text("View all", color = clay, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
            items(projects) { project ->
                val pct = project.optInt("step", -1).coerceIn(0, 100)
                val href = "/dashboard/projects/" + project.label("id")
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(16.dp),
                    color = Color.White,
                    border = BorderStroke(1.dp, hairline),
                    shadowElevation = 1.dp,
                ) {
                    Column(
                        Modifier.clickable {
                            if (NativeDashboardPolicy.module(href) != null) navigate(href)
                        }.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(project.label("name"), fontWeight = FontWeight.SemiBold, color = ink,
                                modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (project.optInt("step", -1) in 0..100) {
                                Text("$pct%", color = clay, fontWeight = FontWeight.Bold, fontSize = 12.sp,
                                    modifier = Modifier.clip(RoundedCornerShape(50)).background(claySoft)
                                        .padding(horizontal = 10.dp, vertical = 3.dp))
                            }
                        }
                        if (project.optInt("step", -1) in 0..100) {
                            LinearProgressIndicator(
                                progress = { pct / 100f },
                                color = clay,
                                trackColor = hairline,
                                modifier = Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(50)),
                            )
                        }
                    }
                }
            }
        }

        if (recentInvoices.isNotEmpty()) {
            item { SectionTitle("Recent invoices", "Latest billing") }
            items(recentInvoices) { inv ->
                LedgerRowCard(
                    title = inv.label("party"),
                    meta = listOf(inv.label("number"), inv.label("date")).filter { it.isNotBlank() }.joinToString(" · "),
                    amount = inv.label("total"),
                    status = inv.label("status"),
                    onClick = { navigate("/dashboard/finance?tab=invoices") },
                )
            }
        }

        if (recentExpenses.isNotEmpty()) {
            item { SectionTitle("Recent expenses", "Latest bills") }
            items(recentExpenses) { exp ->
                LedgerRowCard(
                    title = exp.label("party"),
                    meta = listOf(exp.label("number"), exp.label("date")).filter { it.isNotBlank() }.joinToString(" · "),
                    amount = exp.label("total"),
                    status = exp.label("status"),
                    onClick = { navigate("/dashboard/finance?tab=expenses") },
                )
            }
        }
    }
}

@Composable
private fun KpiCard(
    title: String,
    value: String,
    detail: String,
    accent: Color,
    href: String?,
    modifier: Modifier = Modifier,
    navigate: (String) -> Unit,
) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(18.dp),
        color = Color.White,
        border = BorderStroke(1.dp, hairline),
        shadowElevation = 2.dp,
    ) {
        Column(
            Modifier.then(if (href != null) Modifier.clickable { navigate(href) } else Modifier)
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.width(4.dp).height(16.dp).clip(RoundedCornerShape(4.dp)).background(accent))
                Text(title, color = muted, style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text(value, color = ink, fontSize = 22.sp, fontWeight = FontWeight.Bold,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (detail.isNotBlank()) {
                Text(detail, color = muted, style = MaterialTheme.typography.bodySmall,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun WorkspaceTile(
    label: String,
    detail: String,
    accent: Color,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val mono = label.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "W"
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(16.dp),
        color = Color.White,
        border = BorderStroke(1.dp, hairline),
        shadowElevation = 1.dp,
    ) {
        Row(
            Modifier.clickable(onClick = onClick).padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                Modifier.size(38.dp).clip(RoundedCornerShape(12.dp)).background(accent.copy(alpha = 0.14f)),
                contentAlignment = Alignment.Center,
            ) {
                Text(mono, color = accent, fontWeight = FontWeight.Bold, fontSize = 15.sp)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(label, color = ink, fontWeight = FontWeight.SemiBold, fontSize = 13.sp,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (detail.isNotBlank()) {
                    Text(detail, color = muted, fontSize = 11.sp,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

@Composable
private fun AttentionCard(attention: List<JSONObject>, navigate: (String) -> Unit) {
    val empty = attention.isEmpty()
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = if (empty) goodBg else warnBg,
        border = BorderStroke(1.dp, if (empty) Color(0xFFC5E3CC) else Color(0xFFF3D59B)),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (empty) "All caught up" else "Needs attention (${attention.size})",
                    color = if (empty) goodFg else warnFg,
                    fontWeight = FontWeight.Bold,
                    style = MaterialTheme.typography.titleSmall,
                )
            }
            if (empty) {
                Text("Nothing urgent is waiting for review right now.",
                    color = goodFg.copy(alpha = 0.9f), style = MaterialTheme.typography.bodySmall)
            } else {
                attention.forEach { item ->
                    val href = item.label("href").takeIf { NativeDashboardPolicy.module(it) != null }
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = Color.White,
                    ) {
                        Row(
                            Modifier.then(if (href != null) Modifier.clickable { navigate(href) } else Modifier)
                                .padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(item.label("title"), color = ink, fontWeight = FontWeight.SemiBold,
                                    style = MaterialTheme.typography.bodyMedium)
                                val sub = listOf(item.label("detail"), item.label("status"))
                                    .filter { it.isNotBlank() }.joinToString(" · ")
                                if (sub.isNotBlank()) Text(sub, color = muted, style = MaterialTheme.typography.bodySmall)
                            }
                            if (href != null) Text("›", color = clay, fontSize = 22.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FinanceOverviewCard(finance: JSONObject, navigate: (String) -> Unit) {
    val graph = remember(finance) { finance.jsonRows("graph") }
    val maxVal = remember(graph) { graph.maxOfOrNull { it.optDouble("total", 0.0) }?.coerceAtLeast(1.0) ?: 1.0 }
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        color = Color.White,
        border = BorderStroke(1.dp, hairline),
        shadowElevation = 2.dp,
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("Finance snapshot", color = ink, fontWeight = FontWeight.Bold,
                    style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                Text("Open ›", color = clay, fontWeight = FontWeight.SemiBold, fontSize = 13.sp,
                    modifier = Modifier.clickable { navigate("/dashboard/finance?tab=invoices") })
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Surface(
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(14.dp),
                    color = paper,
                ) {
                    Column(
                        Modifier.clickable { navigate("/dashboard/finance?tab=invoices") }.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text("Invoiced", color = muted, style = MaterialTheme.typography.labelSmall)
                        Text(finance.label("invoiced").ifBlank { "—" }, color = goodFg,
                            fontSize = 18.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        finance.label("issuedCount").takeIf { it.isNotBlank() }?.let {
                            Text("$it issued", color = muted, fontSize = 11.sp)
                        }
                    }
                }
                Surface(
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(14.dp),
                    color = paper,
                ) {
                    Column(
                        Modifier.clickable { navigate("/dashboard/finance?tab=expenses") }.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text("Expenses", color = muted, style = MaterialTheme.typography.labelSmall)
                        Text(finance.label("expenses").ifBlank { "—" }, color = clay,
                            fontSize = 18.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        finance.label("recordedCount").takeIf { it.isNotBlank() }?.let {
                            Text("$it bills", color = muted, fontSize = 11.sp)
                        }
                    }
                }
            }
            if (graph.isNotEmpty()) {
                Text("Invoice value trend", color = muted, style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold)
                Row(
                    Modifier.fillMaxWidth().height(110.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.Bottom,
                ) {
                    graph.take(6).forEach { bar ->
                        val ratio = (bar.optDouble("total", 0.0) / maxVal).toFloat().coerceIn(0.06f, 1f)
                        Column(
                            Modifier.weight(1f).fillMaxHeight(),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Bottom,
                        ) {
                            Box(
                                Modifier.fillMaxWidth(0.72f)
                                    .height((ratio * 80f).dp)
                                    .clip(RoundedCornerShape(topStart = 8.dp, topEnd = 8.dp))
                                    .background(Brush.verticalGradient(listOf(terracotta, clay))),
                            )
                            Spacer(Modifier.height(6.dp))
                            Text(bar.label("name"), color = muted, fontSize = 10.sp,
                                maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun LedgerRowCard(title: String, meta: String, amount: String, status: String, onClick: () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = Color.White,
        border = BorderStroke(1.dp, hairline),
    ) {
        Row(
            Modifier.clickable(onClick = onClick).padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(title.ifBlank { "Entry" }, color = ink, fontWeight = FontWeight.SemiBold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (meta.isNotBlank()) Text(meta, color = muted, style = MaterialTheme.typography.bodySmall,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (amount.isNotBlank()) Text(amount, color = ink, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                if (status.isNotBlank()) StatusPill(status)
            }
        }
    }
}

@Composable
private fun ModuleFeed(
    page: BusinessPage?,
    rows: List<Entry>,
    leads: Boolean,
    directory: Boolean,
    route: String?,
    module: String?,
    query: String,
    saving: Boolean,
    projectEdit: JSONObject?,
    onQuery: (String) -> Unit,
    onSearchLeads: () -> Unit,
    onClearLeads: () -> Unit,
    onEdit: () -> Unit,
    navigate: (String) -> Unit,
) {
    LazyColumn(
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        if (leads || directory) item {
            OutlinedTextField(
                value = query,
                onValueChange = onQuery,
                label = { Text(when {
                    leads -> "Search leads"
                    route?.startsWith("/dashboard/quotations") == true && route != "/dashboard/quotations/packages" -> "Search this page"
                    else -> "Search saved records"
                }) },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                trailingIcon = if (!leads && query.isNotBlank()) ({
                    TextButton(onClick = { onQuery("") }) { Text("Clear", color = clay) }
                }) else null,
                modifier = Modifier.fillMaxWidth(),
            )
            if (leads) Row(
                Modifier.padding(top = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Button(onClick = onSearchLeads, enabled = query.isNotBlank()) { Text("Search") }
                TextButton(onClick = onClearLeads) { Text("Clear filters") }
            }
        }
        if (page?.editable == true) item {
            Button(
                onClick = onEdit,
                enabled = !saving,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) { Text(if (projectEdit == null) "Edit lead details" else "Edit project details", fontWeight = FontWeight.SemiBold) }
        }
        if (page != null && rows.isEmpty()) item {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                color = Color.White,
                border = BorderStroke(1.dp, hairline),
            ) {
                Text(
                    if (query.isBlank()) "No saved records in this view" else "No matching records",
                    Modifier.padding(24.dp),
                    color = muted,
                    textAlign = TextAlign.Center,
                )
            }
        }
        items(rows) { entry ->
            if (entry.heading) {
                SectionTitle(entry.title, "")
            } else {
                val action = entry.link
                val badge = remember(entry.text) { extractBadge(entry.text) }
                val isPager = entry.title == "Previous page" || entry.title == "Next page" ||
                    entry.title == "Previous activity page" || entry.title == "Next activity page"
                if (isPager && action != null) {
                    OutlinedButton(
                        onClick = { navigate(action) },
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, clay.copy(alpha = 0.4f)),
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text(entry.title, color = clay, fontWeight = FontWeight.SemiBold) }
                } else {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        color = Color.White,
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, hairline),
                        shadowElevation = 1.dp,
                    ) {
                        Row(
                            modifier = (if (action != null) Modifier.clickable { navigate(action) } else Modifier)
                                .padding(15.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            if (module == "projects" || module == "leads" || module == "employees") {
                                val mono = entry.title.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "R"
                                Box(
                                    Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(claySoft),
                                    contentAlignment = Alignment.Center,
                                ) { Text(mono, color = clay, fontWeight = FontWeight.Bold) }
                            }
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text(entry.title, fontWeight = FontWeight.SemiBold, color = ink,
                                        modifier = Modifier.weight(1f, fill = false),
                                        maxLines = 2, overflow = TextOverflow.Ellipsis)
                                    if (badge != null) StatusPill(badge)
                                }
                                if (entry.text.isNotBlank()) {
                                    Text(entry.text, color = muted, style = MaterialTheme.typography.bodyMedium)
                                }
                                entry.progress?.let { amount ->
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        LinearProgressIndicator(
                                            progress = { amount / 100f },
                                            color = clay,
                                            trackColor = hairline,
                                            modifier = Modifier.weight(1f).height(7.dp).clip(RoundedCornerShape(50)),
                                        )
                                        Text("$amount%", color = clay, fontWeight = FontWeight.Bold,
                                            style = MaterialTheme.typography.labelSmall)
                                    }
                                }
                            }
                            if (action != null) Text("›", color = clay, fontSize = 24.sp)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SectionTitle(title: String, hint: String) {
    Row(
        Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.width(4.dp).height(18.dp).clip(RoundedCornerShape(4.dp)).background(clay))
        Text(title, color = ink, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        if (hint.isNotBlank()) {
            Spacer(Modifier.weight(1f))
            Text(hint, color = muted, style = MaterialTheme.typography.labelSmall)
        }
    }
}

@Composable
private fun StatusPill(label: String) {
    val (bg, fg) = statusTone(label) ?: (claySoft to clay)
    Text(
        label.replace('_', ' '),
        color = fg,
        fontSize = 11.sp,
        fontWeight = FontWeight.SemiBold,
        maxLines = 1,
        modifier = Modifier.clip(RoundedCornerShape(50)).background(bg)
            .padding(horizontal = 9.dp, vertical = 3.dp),
    )
}

@Composable
private fun BottomNavBar(currentModule: String?, navigate: (String) -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        color = Color.White,
        shadowElevation = 8.dp,
        border = BorderStroke(1.dp, hairline),
    ) {
        Row(
            Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 8.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.SpaceEvenly,
        ) {
            bottomTabs.forEach { tab ->
                val selected = tab.matches(currentModule)
                Column(
                    Modifier.weight(1f)
                        .clip(RoundedCornerShape(14.dp))
                        .background(if (selected) claySoft else Color.Transparent)
                        .clickable { if (!selected) navigate(tab.route) }
                        .padding(vertical = 6.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(tab.badge, color = if (selected) clay else muted,
                        fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    Text(tab.label, color = if (selected) clay else muted,
                        fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                        fontSize = 11.sp, maxLines = 1)
                }
            }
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
