package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class NativeBusinessPageTest {
    private val id = "33333333-3333-4333-8333-333333333333"

    @Test fun leadIdentityAndGrants() {
        val route = "/dashboard/crm/leads/$id"
        val lead = JSONObject("""{"id":"$id","name":"Synthetic","version":2}""")
        val permissions = JSONObject("""{"manage":true}""")
        val props = JSONObject("""{"state":{},"quotes":[{"number":"private"}]}""")
            .put("lead", lead).put("permissions", permissions)
        assertNull(businessPage(route, props, null))
        permissions.put("view", true)
        val page = requireNotNull(businessPage(route, props, null))
        assertTrue(page.editable)
        assertFalse(page.entries.any { it.title == "private" })
        assertFalse(requireNotNull(businessPage(route, props, JSONObject())).editable)
        permissions.put("manage", false)
        assertFalse(requireNotNull(businessPage(route, props, null)).editable)
        lead.put("id", "different")
        assertNull(businessPage(route, props, null))
    }

    @Test fun protectedAmountsAndRawPreviewNeverLeak() {
        val route = "/dashboard/quotations/$id/studio"
        val props = JSONObject("""{"revisionId":"$id","permissions":{"view":true,"price":false},
            "total":"PRIVATE","previewHtml":"SECRET","lines":[{"name":"Door","amount":"PRIVATE"}]}""")
        val page = requireNotNull(businessPage(route, props, null))
        assertTrue(page.entries.any { it.title == "Door" })
        assertFalse(page.toString().contains("PRIVATE"))
        assertFalse(page.toString().contains("SECRET"))
        props.put("revisionId", "different")
        assertNull(businessPage(route, props, null))
    }

    @Test fun unsupportedTargetsStayInert() {
        val data = JSONObject("""{"metrics":[{"title":"A","href":"https://example.org"},
            {"title":"B","href":"/dashboard/unsupported"},{"title":"C","href":"/dashboard/projects"}]}""")
        val page = requireNotNull(businessPage("/dashboard", data, null))
        assertEquals(listOf("/dashboard/projects"), page.entries.mapNotNull { it.link })
    }

    @Test fun projectRequiresMatchingDescriptorAndPermission() {
        val route = "/dashboard/projects/$id"
        val data = JSONObject("""{"id":"$id","data":{"project":{"id":"$id","name":"Sample"},
            "permissions":{"manage":true},"projectRaw":{"id":"$id","version":2}}}""")
        val grant = JSONObject("""{"kind":"projects","id":"$id","version":2,"fields":{"name":"Sample"}}""")
        assertFalse(requireNotNull(businessPage(route, data, null)).editable)
        assertTrue(requireNotNull(businessPage(route, data, null, grant)).editable)
        assertFalse(requireNotNull(businessPage(route, data, JSONObject(), grant)).editable)
        assertFalse(requireNotNull(businessPage(route, data, null, grant.put("version", 1))).editable)
        data.getJSONObject("data").getJSONObject("permissions").put("manage", false)
        assertFalse(requireNotNull(businessPage(route, data, null, grant.put("version", 2))).editable)
    }

    @Test fun registersPreserveScopeAcrossPages() {
        val route = "/dashboard/operations/project_tasks?project=$id"
        val data = JSONObject("""{"entity":"project_tasks","project":"$id","result":{"page":1,"total":26,
            "rows":[{"id":"$id","project_id":"$id","name":"Synthetic"}]}}""")
        val page = requireNotNull(businessPage(route, data, null))
        assertEquals("$route&page=2", page.entries.last().link)
        assertNull(businessPage(route, data.put("project", "different"), null))
        assertNull(businessPage("/dashboard/operations/project_tasks/$id",
            JSONObject("""{"entity":"project_tasks","row":{"id":"different"}}"""), null))
        val detail = requireNotNull(businessPage("/dashboard/operations/project_tasks/$id",
            JSONObject("""{"entity":"project_tasks","row":{"id":"$id","name":"Pour slab","status":"in_progress","description":"Check rebar cover","updated_at":"2026-12-25T09:00:00Z"}}"""), null))
        assertTrue(detail.entries.any { it.title == "Description" && it.text == "Check rebar cover" })
        assertTrue(detail.entries.any { it.title == "Updated" && it.text == "2026-12-25T09:00:00Z" })
    }

    @Test fun expensesAndSalesRemainSeparate() {
        val data = JSONObject("""{"invoiceRows":[{"partyName":"Client"}],"expenseRows":[{"partyName":"Vendor"}]}""")
        assertEquals("Vendor", businessPage("/dashboard/finance?tab=expenses", data, null)?.entries?.single()?.title)
        assertEquals("Client", businessPage("/dashboard/finance", data, null)?.entries?.single()?.title)
    }

    @Test fun ratesWhatsappAndSettingsRenderSafeSummaries() {
        val rates = JSONObject("""{"rates":[{"name":"Flooring","category":"Finishing","ratePerSqft":"120","status":"active"}]}""")
        val ratesPage = requireNotNull(businessPage("/dashboard/pricing/construction", rates, null))
        assertEquals("Construction rates", ratesPage.title)
        assertTrue(ratesPage.entries.any { it.title == "Flooring" && it.text.contains("120 / sq ft") })

        val rateCard = JSONObject("""{"savedLengthUnit":"ft","saved":[{"name":"Concrete","rate":"5500","unit":"m3"}]}""")
        val rateCardPage = requireNotNull(businessPage("/dashboard/execution/boq/pricing", rateCard, null))
        assertTrue(rateCardPage.entries.any { it.title == "Length unit" && it.text == "ft" })
        assertTrue(rateCardPage.entries.any { it.title == "Concrete" && it.text.contains("5500") })

        val wa = JSONObject("""{"connections":[{"name":"SG Homes","phone":"+910000000000","status":"connected"}]}""")
        val waPage = requireNotNull(businessPage("/dashboard/whatsapp", wa, null))
        assertTrue(waPage.entries.any { it.title == "SG Homes" && it.text.contains("connected") })

        val settings = JSONObject("""{"organizationId":"SECRET_ORG","preferences":{"currency":"INR","timeZone":"Asia/Kolkata","status":"active","connected":true},"sections":["company","branding"]}""")
        val settingsPage = requireNotNull(businessPage("/dashboard/settings", settings, null))
        assertFalse(settingsPage.toString().contains("SECRET_ORG"))
        assertTrue(settingsPage.entries.any { it.title == "Currency" && it.text == "INR" })
        assertTrue(settingsPage.entries.any { it.title == "ProPulse link" && it.text == "Connected" })
        assertTrue(settingsPage.entries.any { it.title == "Company" })
    }
}
