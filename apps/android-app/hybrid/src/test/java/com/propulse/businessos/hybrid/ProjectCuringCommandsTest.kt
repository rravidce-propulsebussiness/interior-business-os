package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectCuringCommandsTest {
    private val owner="11111111-1111-4111-8111-111111111111:dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    private val project="22222222-2222-4222-8222-222222222222"
    private val plan="33333333-3333-4333-8333-333333333333"
    private val stage="44444444-4444-4444-8444-444444444444"
    private val submission="55555555-5555-4555-8555-555555555555"
    private val entryId="66666666-6666-4666-8666-666666666666"

    private fun roundInput()=JSONObject()
        .put("operation","curing")
        .put("projectId",project)
        .put("target",JSONObject())
        .put("values",JSONObject()
            .put("plan_id",plan)
            .put("round_at","2026-12-24T09:00:00+05:30")
            .put("remarks","Slab ponded and hessian wet"))

    private fun planInput(endsOn:String="2027-04-23")=JSONObject()
        .put("operation","plan")
        .put("projectId",project)
        .put("target",JSONObject())
        .put("values",JSONObject()
            .put("stage_id",stage)
            .put("title","Roof slab curing")
            .put("spec_reference","IS 456 clause 13.5")
            .put("starts_on","2026-12-24")
            .put("ends_on",endsOn)
            .put("grace_minutes","60")
            .put("round_times","08:00, 14:00 20:00"))

    @Test fun validatesCuringRoundAnd120DayPlanBound() {
        val round=roundInput()
        assertTrue(ProjectCuringCommands.valid(round))
        assertTrue(ProjectCuringCommands.valid(planInput("2027-04-23")))
        // 121 days violates database CHECK ends_on <= starts_on + 120.
        assertFalse(ProjectCuringCommands.valid(planInput("2027-04-24")))

        val submitEnv=ProjectCuringCommands.envelope(owner,round,submission,receiptOnly=false)
        assertEquals("project-curing",submitEnv.getString("kind"))
        val readEnv=ProjectCuringCommands.envelope(owner,round,submission,receiptOnly=true)
        assertEquals("project-curing-receipt",readEnv.getString("kind"))

        val ok=JSONObject()
            .put("ok",true)
            .put("operation","curing")
            .put("projectId",project)
            .put("submissionId",submission)
            .put("id",entryId)
            .put("late",false)
            .put("message","Curing round recorded.")
        assertTrue(ProjectCuringCommands.receipt(round,submission,ok))
        assertFalse(ProjectCuringCommands.receipt(round,submission,JSONObject(ok.toString()).put("submissionId",entryId)))
    }

    @Test fun guardProtectsMarkedAndUncertainLegacyCuringEntries() {
        val row=JSONObject()
            .put("key",submission)
            .put("kind","site")
            .put("state","pending")
            .put("projectCuring",true)
            .put("input",roundInput())
        val prior=JSONArray().put(row)
        val tampered=JSONArray().put(JSONObject(row.toString()).put("state","done"))
        assertThrows(IllegalArgumentException::class.java) {
            ProjectCuringCommands.guard(prior,tampered,bundled=true)
        }
        val retained=ProjectCuringCommands.guard(prior,JSONArray(),bundled=true)
        assertTrue(submission in retained)
    }

    @Test fun interruptedSiteLookupCannotConsumeAPhotoOrChangedDraft() {
        val original=JSONObject().put("kind","site").put("key",submission)
            .put("state","sending").put("input",roundInput()).put("claim","lost")
        val saved=JSONObject(original.toString())
        val rows=JSONArray().put(saved)
        assertEquals(1,DocumentSync.receiptCandidates(rows).size)
        assertEquals("project-curing-receipt", SiteReceiptRecovery.lookup(owner,original).getString("kind"))
        val proof=JSONObject().put("ok",true).put("submissionId",submission).put("operation","curing")
            .put("projectId",project).put("id",entryId).put("message","Confirmed")
        saved.put("file",JSONObject())
        assertTrue(DocumentSync.receiptCandidates(rows).isEmpty())
        assertFalse(SiteReceiptRecovery.apply(rows,original,proof))
        saved.remove("file")
        saved.put("claim","newer")
        assertFalse(SiteReceiptRecovery.apply(rows,original,proof))
        saved.put("claim","lost")
        assertFalse(SiteReceiptRecovery.apply(rows,original,proof.put("projectId",stage)))
        assertEquals("sending",saved.getString("state"))
        assertTrue(SiteReceiptRecovery.apply(rows,original,proof.put("projectId",project)))
        assertFalse(saved.has("claim"))
        assertFalse(SiteReceiptRecovery.apply(rows,original,proof))
        original.put("input",planInput())
        assertTrue(SiteReceiptRecovery.ready(original))
        for(state in listOf("draft","pending","done"))
            assertFalse(SiteReceiptRecovery.ready(original.put("state",state)))
    }

    @Test fun photoRecoveryRequiresExactRemoteContentAndUnchangedOriginal() {
        val hash="a".repeat(64)
        val original=JSONObject().put("kind","site").put("key",submission)
            .put("state","review").put("input",roundInput())
            .put("file",JSONObject().put("sha256",hash))
        val saved=JSONObject(original.toString())
        val rows=JSONArray().put(saved)
        val lookup=SiteReceiptRecovery.lookup(owner,original)
        assertEquals(hash,lookup.getString("photoSha256"))
        assertEquals("project-curing-receipt",lookup.getString("kind"))
        val proof=JSONObject().put("ok",true).put("submissionId",submission).put("operation","curing")
            .put("projectId",project).put("id",entryId).put("message","Confirmed")
        assertFalse(SiteReceiptRecovery.apply(rows,original,proof))
        assertFalse(SiteReceiptRecovery.apply(rows,original,proof.put("photoSha256","b".repeat(64))))
        assertTrue(saved.has("file"))
        assertTrue(SiteReceiptRecovery.apply(rows,original,proof.put("photoSha256",hash)))
        assertFalse(saved.has("file"))
        assertEquals("done",saved.getString("state"))
    }
}
