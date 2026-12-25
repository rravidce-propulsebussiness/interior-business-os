package com.propulse.businessos.hybrid

import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject

// Exact design tokens from apps/business-app/src/app/globals.css,
// owner-dashboard.css, and command-centre.tsx.
private val brandOrange = Color(0xFFFE5105)
private val brandOrangeStart = Color(0xFFFF8024)
private val brandOrangeEnd = Color(0xFFFF4D00)
private val brandNavStart = Color(0xFFFF791C)
private val brandSoft = Color(0xFFFFF0E6)
private val pageBg = Color(0xFFFFFAF7)
private val cardBg = Color(0xFFFFFFFF)
private val lineColor = Color(0xFFF1E8E2)
private val borderColor = Color(0xFFEEE4DD)
private val inkText = Color(0xFF342E30)
private val mutedText = Color(0xFF65738C)
private val successFg = Color(0xFF25744A)
private val successBg = Color(0xFFE6F4EC)
private val dangerFg = Color(0xFFD43D50)
private val dangerBg = Color(0xFFFCE8EB)
private val warnFg = Color(0xFF8F5400)
private val warnBg = Color(0xFFFFF4E0)
private val blueFg = Color(0xFF2563EB)
private val blueBg = Color(0xFFEFF6FF)
private val purpleFg = Color(0xFF7C3AED)
private val purpleBg = Color(0xFFF5F3FF)

private val donutColors = listOf(
    Color(0xFF88352B), Color(0xFFBD5C3F), Color(0xFFFF7820), Color(0xFFFFB283),
)

private val brandGradient = Brush.horizontalGradient(listOf(brandOrangeStart, brandOrangeEnd))
private val navActiveGradient = Brush.horizontalGradient(listOf(brandNavStart, brandOrangeEnd))

private fun JSONObject.jsonRows(field: String): List<JSONObject> {
    val array = optJSONArray(field) ?: return emptyList()
    return (0 until array.length()).mapNotNull { array.optJSONObject(it) }
}

private data class NavTab(val label: String, val badge: String, val route: String, val matches: (String?) -> Boolean)

private val bottomTabs = listOf(
    NavTab("Home", "⌂", "/dashboard") { it == "dashboard" },
    NavTab("Leads", "◎", "/dashboard/crm/leads") { it == "leads" || it?.startsWith("lead-workspaces:") == true },
    NavTab("Projects", "▣", "/dashboard/projects") { it == "projects" || it?.startsWith("project-workspaces:") == true },
    NavTab("Quotes", "▤", "/dashboard/quotations") { it == "quotations" || it == "packages" || it?.startsWith("quotation-workspaces:") == true },
    NavTab("Finance", "₹", "/dashboard/finance?tab=invoices") { it == "finance" || it == "expenses" },
)

private fun metricTone(tone: String): Pair<Color, Color> = when (tone.lowercase()) {
    "green" -> successBg to successFg
    "blue" -> blueBg to blueFg
    "purple" -> purpleBg to purpleFg
    else -> brandSoft to brandOrange
}

private fun statusTone(raw: String): Pair<Color, Color>? {
    val value = raw.trim().lowercase()
    return when {
        value.isEmpty() -> null
        listOf("urgent", "overdue", "blocked", "rejected", "cancel", "failed", "lost").any { it in value } -> dangerBg to dangerFg
        listOf("on hold", "pending", "draft", "in_progress", "in progress", "ongoing", "partial", "sent", "review").any { it in value } -> warnBg to warnFg
        listOf("paid", "completed", "approved", "verified", "active", "connected", "won", "done", "closed").any { it in value } -> successBg to successFg
        else -> null
    }
}

private fun extractBadge(text: String): String? =
    text.split("·").map { it.trim() }.firstOrNull { statusTone(it) != null && it.length <= 22 }

private fun prettify(value: String): String =
    value.replace('_', ' ').split(' ')
        .filter { it.isNotBlank() }
        .joinToString(" ") { w -> w.replaceFirstChar { it.uppercase() } }

@Composable
internal fun BusinessScreen(
    status: String,
    route: String?,
    props: JSONObject?,
    pending: JSONObject?,
    projectEdit: JSONObject?,
    saving: Boolean,
    back: () -> Unit,
    navigate: (String) -> Unit,
    save: (Map<String, String>) -> Unit,
    refreshNow: () -> Unit = {},
    openFull: ((String) -> Unit)? = null,
) {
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
    val loading = status.startsWith("Opening", true) || status.startsWith("Refreshing", true)
    MaterialTheme(colorScheme = lightColorScheme(
        primary = brandOrange,
        onPrimary = Color.White,
        primaryContainer = brandSoft,
        onPrimaryContainer = brandOrange,
        secondary = brandOrangeStart,
        background = pageBg,
        onBackground = inkText,
        surface = cardBg,
        onSurface = inkText,
        outline = borderColor,
    )) {
        Column(Modifier.fillMaxSize().background(pageBg).safeDrawingPadding().imePadding()) {
            WebsiteTopBar(
                title = if (isDashboard) "ProPulse" else (page?.title ?: "Workspace"),
                subtitle = if (isDashboard) {
                    props?.label("accountLabel")?.ifBlank { "Business OS" } ?: "Business OS"
                } else {
                    if (props != null && page == null) "Record unavailable. Check access and sync again." else status
                },
                isDashboard = isDashboard,
                offline = offline,
                loading = loading,
                saving = saving,
                openFull = if (route != null && openFull != null) ({ openFull(route) }) else null,
                back = back,
                refreshNow = refreshNow,
            )
            if (finance) {
                Row(
                    Modifier.fillMaxWidth().background(cardBg)
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    FilterChip(
                        selected = module == "finance",
                        onClick = { if (module != "finance") navigate("/dashboard/finance?tab=invoices") },
                        label = { Text("Invoices", fontWeight = FontWeight.SemiBold) },
                    )
                    FilterChip(
                        selected = module == "expenses",
                        onClick = { if (module != "expenses") navigate("/dashboard/finance?tab=expenses") },
                        label = { Text("Expenses", fontWeight = FontWeight.SemiBold) },
                    )
                    Spacer(Modifier.weight(1f))
                    Text("${rows.count { !it.heading }} items", color = mutedText,
                        style = MaterialTheme.typography.labelMedium)
                }
                HorizontalDivider(color = lineColor, thickness = 1.dp)
            }
            Box(Modifier.weight(1f).fillMaxWidth()) {
                if (isDashboard && props != null) {
                    CommandCentreFeed(
                        props = props,
                        status = status,
                        offline = offline,
                        navigate = navigate,
                        openFull = openFull,
                    )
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
            OwnerMobileBottomNav(currentModule = module, navigate = navigate)
        }
        if (editing && page?.editable == true && props != null) {
            val source = projectEdit?.getJSONObject("fields") ?: props.getJSONObject("lead")
            val recordVersion = projectEdit?.optInt("version", 0) ?: props.getJSONObject("lead").optInt("version", 0)
            RecordEditor(source, recordVersion, projectEdit != null, saving, { editing = false }, save)
        }
    }
}

@Composable
private fun WebsiteTopBar(
    title: String,
    subtitle: String,
    isDashboard: Boolean,
    offline: Boolean,
    loading: Boolean,
    saving: Boolean,
    openFull: (() -> Unit)?,
    back: () -> Unit,
    refreshNow: () -> Unit,
) {
    Surface(modifier = Modifier.fillMaxWidth(), color = cardBg) {
        Column(Modifier.fillMaxWidth()) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(
                    Modifier.size(38.dp).clip(RoundedCornerShape(10.dp)).background(brandGradient),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("P", color = Color.White, fontWeight = FontWeight.ExtraBold, fontSize = 18.sp)
                }
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            title,
                            color = inkText,
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = if (isDashboard) 18.sp else 16.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                        Box(
                            Modifier.size(8.dp).clip(CircleShape)
                                .background(if (offline) Color(0xFFF59E0B) else successFg),
                        )
                    }
                    Text(
                        subtitle,
                        color = mutedText,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (openFull != null) {
                    OutlinedButton(
                        onClick = openFull,
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, borderColor),
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        modifier = Modifier.height(34.dp),
                    ) { Text("Web", color = inkText, fontSize = 12.sp, fontWeight = FontWeight.SemiBold) }
                }
                OutlinedButton(
                    onClick = refreshNow,
                    enabled = !saving,
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, borderColor),
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    modifier = Modifier.height(34.dp),
                ) { Text("↻", color = brandOrange, fontSize = 14.sp, fontWeight = FontWeight.Bold) }
                if (!isDashboard) {
                    TextButton(
                        onClick = back,
                        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 4.dp),
                        modifier = Modifier.height(34.dp),
                    ) { Text("Back", color = mutedText, fontSize = 12.sp, fontWeight = FontWeight.SemiBold) }
                }
            }
            if (loading) {
                LinearProgressIndicator(
                    color = brandOrange,
                    trackColor = brandSoft,
                    modifier = Modifier.fillMaxWidth().height(2.dp),
                )
            } else {
                HorizontalDivider(color = lineColor, thickness = 1.dp)
            }
        }
    }
}

private data class DashTile(
    val title: String,
    val value: String,
    val note: String,
    val tone: String,
    val href: String?,
)

@Composable
private fun CommandCentreFeed(
    props: JSONObject,
    status: String,
    offline: Boolean,
    navigate: (String) -> Unit,
    openFull: ((String) -> Unit)?,
) {
    val greeting = props.label("greeting").ifBlank { "Welcome back" }
    val accountLabel = props.label("accountLabel").ifBlank { "Business OS" }
    val dateLabel = props.label("dateLabel")
    val team = props.optJSONObject("team")
    val metrics = remember(props) { props.jsonRows("metrics") }
    val actions = remember(props) { props.jsonRows("actions") }
    val attention = remember(props) { props.jsonRows("attention") }
    val projects = remember(props) { props.jsonRows("projects") }
    val finance = remember(props) { props.optJSONObject("finance") }
    val recentInvoices = remember(props) { props.jsonRows("invoices") }
    val recentExpenses = remember(props) { props.jsonRows("expenses") }
    val navLinks = remember(props) {
        props.jsonRows("navigation").distinctBy { it.label("href") }
            .filter { it.label("href") != "/dashboard" && NativeDashboardPolicy.module(it.label("href")) != null }
    }

    val tiles = remember(metrics, finance, team) {
        val list = mutableListOf<DashTile>()
        metrics.forEach { m ->
            val href = m.label("href")
            list.add(DashTile(
                title = m.label("title"),
                value = m.label("value").ifBlank { "—" },
                note = m.label("detail"),
                tone = m.label("tone").ifBlank { "orange" },
                href = href.takeIf { NativeDashboardPolicy.module(it) != null },
            ))
        }
        if (finance != null) {
            list.add(DashTile("Invoiced", finance.label("invoiced").ifBlank { "—" }, "This month", "green", "/dashboard/finance?tab=invoices"))
            list.add(DashTile("Recorded Expenses", finance.label("expenses").ifBlank { "—" }, "This month", "orange", "/dashboard/finance?tab=expenses"))
            list.add(DashTile("Invoices Issued", finance.label("issuedCount").ifBlank { "0" }, "This month", "blue", "/dashboard/finance?tab=invoices"))
            list.add(DashTile("Bills Recorded", finance.label("recordedCount").ifBlank { "0" }, "This month", "purple", "/dashboard/finance?tab=expenses"))
        }
        if (team != null && !team.isNull("active") && list.size % 2 != 0) {
            val total = if (team.isNull("total")) "Team" else "of ${team.label("total")} total"
            list.add(DashTile("Active Members", team.label("active"), total, "green", null))
        }
        list
    }

    val donutMetrics = remember(metrics) {
        metrics.filter { it.has("count") && !it.isNull("count") && it.optInt("count", 0) >= 0 }
    }
    val showDonut = donutMetrics.size >= 2 && donutMetrics.any { it.optInt("count", 0) > 0 }

    val primaryAction = remember(actions) {
        actions.firstOrNull { it.label("href").contains("kind=sales_invoice") }
            ?: actions.firstOrNull { it.label("href").contains("/new") }
            ?: actions.firstOrNull()
    }
    val otherActions = remember(actions, primaryAction) { actions.filter { it !== primaryAction } }

    LazyColumn(
        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 14.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // 1. Exact website Command Hero Card
        item {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(18.dp),
                color = cardBg,
                border = BorderStroke(1.dp, lineColor),
                shadowElevation = 2.dp,
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        "$greeting, $accountLabel",
                        color = inkText,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 20.sp,
                        lineHeight = 25.sp,
                    )
                    val meta = buildList {
                        if (dateLabel.isNotBlank()) add(dateLabel)
                        add("Your business at a glance")
                        if (team != null && !team.isNull("active")) {
                            val n = team.optInt("active", 0)
                            add("$n active team ${if (n == 1) "member" else "members"}")
                        }
                    }.joinToString(" · ")
                    Text(meta, color = mutedText, style = MaterialTheme.typography.bodySmall)
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(
                            Modifier.clip(RoundedCornerShape(50))
                                .background(if (offline) warnBg else successBg)
                                .padding(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Text(status, color = if (offline) warnFg else successFg,
                                fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                    if (actions.isNotEmpty()) {
                        Row(
                            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            primaryAction?.let { act ->
                                val href = act.label("href")
                                Box(
                                    Modifier.clip(RoundedCornerShape(11.dp))
                                        .background(navActiveGradient)
                                        .clickable {
                                            if (NativeDashboardPolicy.module(href) != null) navigate(href)
                                            else if (openFull != null && NativeDashboardPolicy.destination(href) != null) openFull(href)
                                        }
                                        .padding(horizontal = 14.dp, vertical = 9.dp),
                                ) {
                                    Text(act.label("title"), color = Color.White,
                                        fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                            otherActions.forEach { act ->
                                val href = act.label("href")
                                Surface(
                                    shape = RoundedCornerShape(11.dp),
                                    color = pageBg,
                                    border = BorderStroke(1.dp, borderColor),
                                ) {
                                    Text(
                                        act.label("title"),
                                        color = inkText,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.clickable {
                                            if (NativeDashboardPolicy.module(href) != null) navigate(href)
                                            else if (openFull != null && NativeDashboardPolicy.destination(href) != null) openFull(href)
                                        }.padding(horizontal = 12.dp, vertical = 9.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // 2. Exact website KPI Tile Grid (metrics + Invoiced + Expenses + Issued + Bills)
        if (tiles.isNotEmpty()) {
            items(tiles.chunked(2)) { pair ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    pair.forEach { tile ->
                        WebsiteTileCard(tile = tile, modifier = Modifier.weight(1f), navigate = navigate)
                    }
                    if (pair.size == 1) Spacer(Modifier.weight(1f))
                }
            }
        }

        // 3. Exact website Pipeline Donut Chart (palette from command-centre.tsx:64)
        if (showDonut) {
            item { PipelineDonutCard(donutMetrics = donutMetrics, navigate = navigate) }
        }

        // 4. Exact website Needs Attention Panel
        item { WebsiteAttentionPanel(attention = attention, navigate = navigate) }

        // 5. Exact website Finance Revenue Chart
        if (finance != null && finance.jsonRows("graph").isNotEmpty()) {
            item { FinanceGraphPanel(finance = finance, navigate = navigate) }
        }

        // 6. Active Projects Panel
        if (projects.isNotEmpty()) {
            item {
                WebsitePanelCard(
                    title = "Active projects",
                    actionLabel = "View all →",
                    onAction = { navigate("/dashboard/projects") },
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        projects.forEach { project ->
                            val pct = project.optInt("step", -1)
                            val href = "/dashboard/projects/" + project.label("id")
                            val statusLabel = project.label("status")
                            val stageLabel = project.label("stage")
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(12.dp),
                                color = pageBg,
                                border = BorderStroke(1.dp, lineColor),
                            ) {
                                Column(
                                    Modifier.clickable {
                                        if (NativeDashboardPolicy.module(href) != null) navigate(href)
                                    }.padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                            Text(project.label("name"), color = inkText,
                                                fontWeight = FontWeight.Bold, fontSize = 14.sp,
                                                maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            if (stageLabel.isNotBlank()) {
                                                Text(prettify(stageLabel), color = mutedText, fontSize = 12.sp)
                                            }
                                        }
                                        if (statusLabel.isNotBlank()) StatusPill(prettify(statusLabel))
                                    }
                                    if (pct in 0..100) {
                                        Row(verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            LinearProgressIndicator(
                                                progress = { pct / 100f },
                                                color = brandOrange,
                                                trackColor = lineColor,
                                                modifier = Modifier.weight(1f).height(7.dp).clip(RoundedCornerShape(50)),
                                            )
                                            Text("$pct%", color = brandOrange, fontWeight = FontWeight.Bold,
                                                fontSize = 12.sp)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // 7. Recent Invoices Panel
        if (recentInvoices.isNotEmpty()) {
            item {
                WebsitePanelCard(
                    title = "Recent invoices",
                    actionLabel = "View all →",
                    onAction = { navigate("/dashboard/finance?tab=invoices") },
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        recentInvoices.forEach { doc ->
                            DocumentRow(doc = doc, onClick = { navigate("/dashboard/finance?tab=invoices") })
                        }
                    }
                }
            }
        }

        // 8. Recent Expenses Panel
        if (recentExpenses.isNotEmpty()) {
            item {
                WebsitePanelCard(
                    title = "Recent expenses",
                    actionLabel = "View all →",
                    onAction = { navigate("/dashboard/finance?tab=expenses") },
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        recentExpenses.forEach { doc ->
                            DocumentRow(doc = doc, onClick = { navigate("/dashboard/finance?tab=expenses") })
                        }
                    }
                }
            }
        }

        // 9. All Workspace Modules Grid (mirrors Owner sidebar links)
        if (navLinks.isNotEmpty()) {
            item {
                WebsitePanelCard(title = "All modules") {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        navLinks.chunked(2).forEach { pair ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                pair.forEach { item ->
                                    val label = item.label("label").ifBlank { item.label("title") }
                                    val href = item.label("href")
                                    Surface(
                                        modifier = Modifier.weight(1f),
                                        shape = RoundedCornerShape(12.dp),
                                        color = pageBg,
                                        border = BorderStroke(1.dp, lineColor),
                                    ) {
                                        Row(
                                            Modifier.clickable { navigate(href) }.padding(12.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(9.dp),
                                        ) {
                                            Box(
                                                Modifier.size(30.dp).clip(RoundedCornerShape(8.dp)).background(brandSoft),
                                                contentAlignment = Alignment.Center,
                                            ) {
                                                Text(
                                                    label.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "M",
                                                    color = brandOrange,
                                                    fontWeight = FontWeight.Bold,
                                                    fontSize = 13.sp,
                                                )
                                            }
                                            Text(label, color = inkText, fontWeight = FontWeight.SemiBold,
                                                fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                                modifier = Modifier.weight(1f))
                                        }
                                    }
                                }
                                if (pair.size == 1) Spacer(Modifier.weight(1f))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun WebsiteTileCard(tile: DashTile, modifier: Modifier = Modifier, navigate: (String) -> Unit) {
    val (bg, fg) = metricTone(tile.tone)
    val mono = tile.title.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "•"
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(16.dp),
        color = cardBg,
        border = BorderStroke(1.dp, lineColor),
        shadowElevation = 1.dp,
    ) {
        Column(
            Modifier.then(if (tile.href != null) Modifier.clickable { navigate(tile.href) } else Modifier)
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(
                    Modifier.size(30.dp).clip(RoundedCornerShape(9.dp)).background(bg),
                    contentAlignment = Alignment.Center,
                ) { Text(mono, color = fg, fontWeight = FontWeight.ExtraBold, fontSize = 13.sp) }
                Text(tile.title, color = mutedText, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            }
            Text(tile.value, color = inkText, fontSize = 21.sp, fontWeight = FontWeight.ExtraBold,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (tile.note.isNotBlank()) {
                Text(tile.note, color = mutedText, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun PipelineDonutCard(donutMetrics: List<JSONObject>, navigate: (String) -> Unit) {
    val total = donutMetrics.sumOf { it.optInt("count", 0) }.coerceAtLeast(1)
    WebsitePanelCard(title = "Pipeline overview") {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Box(Modifier.size(112.dp), contentAlignment = Alignment.Center) {
                Canvas(Modifier.fillMaxSize().padding(10.dp)) {
                    var startAngle = -90f
                    donutMetrics.forEachIndexed { idx, item ->
                        val count = item.optInt("count", 0)
                        if (count > 0) {
                            val sweep = (count.toFloat() / total.toFloat()) * 360f
                            drawArc(
                                color = donutColors[idx % donutColors.size],
                                startAngle = startAngle,
                                sweepAngle = (sweep - 2f).coerceAtLeast(1f),
                                useCenter = false,
                                style = Stroke(width = 18.dp.toPx(), cap = StrokeCap.Butt),
                            )
                            startAngle += sweep
                        }
                    }
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("$total", color = inkText, fontSize = 20.sp, fontWeight = FontWeight.ExtraBold)
                    Text("Total", color = mutedText, fontSize = 10.sp)
                }
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                donutMetrics.forEachIndexed { idx, item ->
                    val href = item.label("href").takeIf { NativeDashboardPolicy.module(it) != null }
                    Row(
                        Modifier.fillMaxWidth()
                            .then(if (href != null) Modifier.clickable { navigate(href) } else Modifier),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(Modifier.size(10.dp).clip(CircleShape)
                            .background(donutColors[idx % donutColors.size]))
                        Text(item.label("title"), color = inkText, fontSize = 12.sp,
                            fontWeight = FontWeight.Medium, maxLines = 1,
                            overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        Text(item.label("count"), color = inkText, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}

@Composable
private fun WebsiteAttentionPanel(attention: List<JSONObject>, navigate: (String) -> Unit) {
    WebsitePanelCard(title = if (attention.isEmpty()) "Needs attention" else "Needs attention (${attention.size})") {
        if (attention.isEmpty()) {
            Surface(shape = RoundedCornerShape(12.dp), color = successBg, modifier = Modifier.fillMaxWidth()) {
                Text("Everything looks clear right now. No urgent items need review.",
                    color = successFg, fontSize = 12.sp, fontWeight = FontWeight.Medium,
                    modifier = Modifier.padding(12.dp))
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                attention.forEach { item ->
                    val href = item.label("href").takeIf { NativeDashboardPolicy.module(it) != null }
                    val tone = item.label("tone")
                    val (pillBg, pillFg) = when (tone.lowercase()) {
                        "urgent" -> dangerBg to dangerFg
                        "pending" -> warnBg to warnFg
                        else -> brandSoft to brandOrange
                    }
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = pageBg,
                        border = BorderStroke(1.dp, lineColor),
                    ) {
                        Row(
                            Modifier.then(if (href != null) Modifier.clickable { navigate(href) } else Modifier)
                                .padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(item.label("title"), color = inkText, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                                if (item.label("detail").isNotBlank()) {
                                    Text(item.label("detail"), color = mutedText, fontSize = 12.sp)
                                }
                            }
                            if (item.label("status").isNotBlank()) {
                                Text(
                                    prettify(item.label("status")),
                                    color = pillFg,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.clip(RoundedCornerShape(50)).background(pillBg)
                                        .padding(horizontal = 9.dp, vertical = 3.dp),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FinanceGraphPanel(finance: JSONObject, navigate: (String) -> Unit) {
    val graph = remember(finance) { finance.jsonRows("graph") }
    val maxVal = remember(graph) { graph.maxOfOrNull { it.optDouble("total", 0.0) }?.coerceAtLeast(1.0) ?: 1.0 }
    WebsitePanelCard(
        title = "Revenue trend",
        actionLabel = "Finance →",
        onAction = { navigate("/dashboard/finance?tab=invoices") },
    ) {
        Row(
            Modifier.fillMaxWidth().height(126.dp),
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
                        Modifier.fillMaxWidth(0.68f)
                            .height((ratio * 92f).dp)
                            .clip(RoundedCornerShape(topStart = 8.dp, topEnd = 8.dp))
                            .background(Brush.verticalGradient(listOf(brandOrangeStart, brandOrangeEnd))),
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(bar.label("name"), color = mutedText, fontSize = 10.sp,
                        maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                }
            }
        }
    }
}

@Composable
private fun WebsitePanelCard(
    title: String,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        color = cardBg,
        border = BorderStroke(1.dp, lineColor),
        shadowElevation = 1.dp,
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.width(4.dp).height(18.dp).clip(RoundedCornerShape(4.dp)).background(brandGradient))
                Spacer(Modifier.width(8.dp))
                Text(title, color = inkText, fontWeight = FontWeight.Bold,
                    style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                if (actionLabel != null && onAction != null) {
                    Text(actionLabel, color = brandOrange, fontWeight = FontWeight.SemiBold, fontSize = 12.sp,
                        modifier = Modifier.clickable(onClick = onAction))
                }
            }
            content()
        }
    }
}

@Composable
private fun DocumentRow(doc: JSONObject, onClick: () -> Unit) {
    val meta = listOf(doc.label("number"), doc.label("date")).filter { it.isNotBlank() }.joinToString(" · ")
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = pageBg,
        border = BorderStroke(1.dp, lineColor),
    ) {
        Row(
            Modifier.clickable(onClick = onClick).padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(doc.label("party").ifBlank { "Document" }, color = inkText, fontWeight = FontWeight.SemiBold,
                    fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (meta.isNotBlank()) Text(meta, color = mutedText, fontSize = 11.sp,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (doc.label("total").isNotBlank()) {
                    Text(doc.label("total"), color = inkText, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                }
                if (doc.label("status").isNotBlank()) StatusPill(prettify(doc.label("status")))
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
        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 12.dp, bottom = 24.dp),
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
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = brandOrange,
                    unfocusedBorderColor = borderColor,
                    focusedContainerColor = cardBg,
                    unfocusedContainerColor = cardBg,
                ),
                trailingIcon = if (!leads && query.isNotBlank()) ({
                    TextButton(onClick = { onQuery("") }) { Text("Clear", color = brandOrange) }
                }) else null,
                modifier = Modifier.fillMaxWidth(),
            )
            if (leads) Row(
                Modifier.padding(top = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Button(
                    onClick = onSearchLeads,
                    enabled = query.isNotBlank(),
                    shape = RoundedCornerShape(10.dp),
                ) { Text("Search", fontWeight = FontWeight.SemiBold) }
                OutlinedButton(
                    onClick = onClearLeads,
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, borderColor),
                ) { Text("Clear filters", color = inkText) }
            }
        }
        if (page?.editable == true) item {
            Box(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
                    .then(if (saving) Modifier.background(mutedText.copy(alpha = 0.4f)) else Modifier.background(navActiveGradient))
                    .clickable(enabled = !saving, onClick = onEdit)
                    .padding(vertical = 12.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    if (projectEdit == null) "Edit lead details" else "Edit project details",
                    color = Color.White,
                    fontWeight = FontWeight.Bold,
                    fontSize = 14.sp,
                )
            }
        }
        if (page != null && rows.isEmpty()) item {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                color = cardBg,
                border = BorderStroke(1.dp, lineColor),
            ) {
                Text(
                    if (query.isBlank()) "No saved records in this view" else "No matching records",
                    Modifier.padding(24.dp),
                    color = mutedText,
                    textAlign = TextAlign.Center,
                )
            }
        }
        items(rows) { entry ->
            if (entry.heading) {
                Row(
                    Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Box(Modifier.width(4.dp).height(16.dp).clip(RoundedCornerShape(4.dp)).background(brandGradient))
                    Text(entry.title, color = inkText, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                }
            } else {
                val action = entry.link
                val badge = remember(entry.text) { extractBadge(entry.text) }
                val isPager = entry.title == "Previous page" || entry.title == "Next page" ||
                    entry.title == "Previous activity page" || entry.title == "Next activity page"
                if (isPager && action != null) {
                    OutlinedButton(
                        onClick = { navigate(action) },
                        shape = RoundedCornerShape(11.dp),
                        border = BorderStroke(1.dp, brandOrange.copy(alpha = 0.45f)),
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text(entry.title, color = brandOrange, fontWeight = FontWeight.SemiBold) }
                } else {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        color = cardBg,
                        shape = RoundedCornerShape(15.dp),
                        border = BorderStroke(1.dp, lineColor),
                        shadowElevation = 1.dp,
                    ) {
                        Row(
                            modifier = (if (action != null) Modifier.clickable { navigate(action) } else Modifier)
                                .padding(14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            if (module == "projects" || module == "leads" || module == "employees") {
                                val mono = entry.title.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "R"
                                Box(
                                    Modifier.size(38.dp).clip(RoundedCornerShape(10.dp)).background(brandSoft),
                                    contentAlignment = Alignment.Center,
                                ) { Text(mono, color = brandOrange, fontWeight = FontWeight.Bold) }
                            }
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text(entry.title, fontWeight = FontWeight.SemiBold, color = inkText,
                                        modifier = Modifier.weight(1f, fill = false),
                                        maxLines = 2, overflow = TextOverflow.Ellipsis)
                                    if (badge != null) StatusPill(prettify(badge))
                                }
                                if (entry.text.isNotBlank()) {
                                    Text(entry.text, color = mutedText, style = MaterialTheme.typography.bodySmall)
                                }
                                entry.progress?.let { amount ->
                                    Row(verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        LinearProgressIndicator(
                                            progress = { amount / 100f },
                                            color = brandOrange,
                                            trackColor = lineColor,
                                            modifier = Modifier.weight(1f).height(7.dp).clip(RoundedCornerShape(50)),
                                        )
                                        Text("$amount%", color = brandOrange, fontWeight = FontWeight.Bold,
                                            style = MaterialTheme.typography.labelSmall)
                                    }
                                }
                            }
                            if (action != null) Text("›", color = brandOrange, fontSize = 22.sp)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StatusPill(label: String) {
    val (bg, fg) = statusTone(label) ?: (brandSoft to brandOrange)
    Text(
        label,
        color = fg,
        fontSize = 11.sp,
        fontWeight = FontWeight.SemiBold,
        maxLines = 1,
        modifier = Modifier.clip(RoundedCornerShape(50)).background(bg)
            .padding(horizontal = 9.dp, vertical = 3.dp),
    )
}

@Composable
private fun OwnerMobileBottomNav(currentModule: String?, navigate: (String) -> Unit) {
    Surface(modifier = Modifier.fillMaxWidth(), color = cardBg, shadowElevation = 6.dp) {
        Column(Modifier.fillMaxWidth()) {
            HorizontalDivider(color = lineColor, thickness = 1.dp)
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
            ) {
                bottomTabs.forEach { tab ->
                    val selected = tab.matches(currentModule)
                    Column(
                        Modifier.weight(1f)
                            .clip(RoundedCornerShape(12.dp))
                            .then(
                                if (selected) Modifier.background(navActiveGradient)
                                else Modifier.background(Color.Transparent)
                            )
                            .clickable { if (!selected) navigate(tab.route) }
                            .padding(vertical = 6.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(1.dp),
                    ) {
                        Text(
                            tab.badge,
                            color = if (selected) Color.White else mutedText,
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp,
                        )
                        Text(
                            tab.label,
                            color = if (selected) Color.White else mutedText,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            fontSize = 10.sp,
                            maxLines = 1,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun RecordEditor(
    source: JSONObject,
    recordVersion: Int,
    project: Boolean,
    saving: Boolean,
    close: () -> Unit,
    save: (Map<String, String>) -> Unit,
) {
    val labels = if (project) projectFields else leadFields
    val initialVersion = remember { recordVersion }
    val original = remember { labels.keys.associateWith { source.label(it) } }
    var inputs by remember { mutableStateOf(original) }
    val stale = recordVersion != initialVersion
    val valid = inputs.getValue("name").isNotBlank()
    AlertDialog(
        onDismissRequest = { if (!saving) close() },
        containerColor = cardBg,
        title = { Text(if (project) "Edit project" else "Edit lead", color = inkText, fontWeight = FontWeight.Bold) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (stale) Text("Record updated during sync. Cancel and reopen to edit the latest version.",
                    color = dangerFg, style = MaterialTheme.typography.bodySmall)
                labels.forEach { (field, title) ->
                    OutlinedTextField(
                        value = inputs.getValue(field),
                        onValueChange = { inputs = inputs + (field to it.take(10000)) },
                        label = { Text(title) },
                        enabled = !saving && !stale,
                        singleLine = field != "notes",
                        isError = field == "name" && !valid,
                    )
                }
            }
        },
        confirmButton = {
            Button(enabled = !saving && !stale && valid && inputs != original, onClick = { save(inputs) }) {
                Text(if (saving) "Saving…" else "Save on phone", fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = { TextButton(onClick = close, enabled = !saving) { Text("Cancel", color = mutedText) } },
    )
}
