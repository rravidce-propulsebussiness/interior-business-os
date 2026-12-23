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
class CompanySettingsDraftsTest {
    private val f=SettingsFixture
    @Test fun rawFormsPersistBeforeValidationAndReadNeverSeedsOrQueues() {
        val target=f.target("billing");val empty=f.empty(target);val grant=f.grant(target);val shown=CompanySettingsDrafts.view(f.storage(target),empty,grant,f.evidence(empty,grant=grant))
        assertTrue(shown.isNull("values"));assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));assertFalse(empty.has("slot"))
        val raw=f.values("billing").put("stateCode","invalid intermediate").put("legalName","  raw 保留 😀\u0000  ")
        val stored=f.raw(raw,target);f.same(raw,stored.getJSONObject("slot").getJSONObject("values"))
        assertFalse(CompanySettingsDrafts.view(f.storage(target),stored,grant,f.evidence(stored,grant=grant)).getBoolean("canSubmit"))
        assertThrows(Exception::class.java){f.pending(stored)}
    }
    @Test fun staleEditorsCannotReverseAnAcknowledgedRawEditOrQueueAChangedSource() {
        val raw=f.raw();val before=f.token(raw);val newValues=f.values().put("tradeName","New retained name")
        val next=CompanySettingsDrafts.save(f.storage(),f.target(),raw,f.grant(),f.evidence(raw),before,newValues)
        assertThrows(Exception::class.java){CompanySettingsDrafts.save(f.storage(),f.target(),next,f.grant(),f.evidence(next),before,f.values())}
        val changed=f.grant(f.target(version=4));val held=CompanySettingsDrafts.view(f.storage(),next,changed,f.evidence(next,grant=changed))
        assertFalse(held.getBoolean("canSave"));assertFalse(held.getBoolean("canSubmit"));assertTrue(held.getBoolean("canStartFresh"));f.same(newValues,held.getJSONObject("values"))
        assertThrows(Exception::class.java){CompanySettingsDrafts.submit(f.storage(),f.target(),next,changed,f.token(next,grant=changed),f.operation,JSONObject())}
    }
    @Test fun sourceAbsentOriginalAndSectionReadOnlyGrantKeepRawValuesAndReceiptButCannotWrite() {
        val raw=f.raw();val absent=CompanySettingsSources.Grant(null,false);val view=CompanySettingsDrafts.view(f.storage(),raw,absent,f.evidence(raw,grant=absent))
        assertTrue(view.isNull("currentTarget"));assertTrue(view.isNull("currentValues"));assertFalse(view.getBoolean("canSave"));f.same(f.values(),view.getJSONObject("values"))
        val pending=f.pending(raw);val sending=CompanySettingsDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant())
        val done=CompanySettingsDrafts.resolve(sending.data,sending.queue,f.operation,f.claim,f.receipt(raw))
        val shown=CompanySettingsDrafts.view(f.storage(),done.data,absent,f.evidence(done.data,done.queue,absent));assertEquals("done",shown.getString("status"));f.same(f.receipt(raw),shown.getJSONObject("receipt"))
    }
    @Test fun submissionRetryRetainsOneIdentityAndGenericClientsCannotMutateDeleteOrRecoverIt() {
        val pending=f.pending();val token=pending.data.getJSONObject("slot").getJSONObject("submission").getString("sourceToken")
        assertTrue(CompanySettingsDrafts.submit(f.storage(),f.target(),pending.data,f.grant(),token,f.operation,pending.queue).already)
        assertThrows(Exception::class.java){CompanySettingsDrafts.submit(f.storage(),f.target(),pending.data,f.grant(),token,f.claim,pending.queue)}
        val plain=f.copy(pending.row).apply {remove("companySettings")}
        for(bundled in listOf(true,false))for(row in listOf(pending.row,plain)) {
            assertFalse(CompanySettingsCommands.genericAllowed(row,bundled))
            assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray(),JSONArray().put(row),{true},bundled)}
            assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray().put(row),JSONArray().put(f.copy(row).put("state","done")),{true},bundled)}
            f.same(row,CutlistLocalDrafts.merge(JSONArray().put(row),JSONArray(),{true},bundled).getJSONObject(0))
            assertThrows(Exception::class.java){DocumentSync.resolve(f.copy(row),f.receipt())}
            assertFalse(RecoveryAccess.allowed(row,f.owner,f.now,{f.header()},{JSONObject()},{true}))
        }
        assertTrue(DocumentSync.ready(pending.row));assertFalse(DocumentSync.ready(plain))
    }
    @Test fun changedSourceCreatesProvablyUnsentReviewButAttemptedCommandOnlyChecksOriginalReceipt() {
        val pending=f.pending();val held=CompanySettingsDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(f.target(version=4)))
        assertFalse(held.claimed);assertTrue(CompanySettingsCancellation.neverDispatched(held.data,held.row));assertFalse(CompanySettingsDrafts.receiptReady(held.row));assertEquals("review",held.row.getString("state"))
        val sent=CompanySettingsDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant());assertTrue(sent.claimed)
        assertFalse(CompanySettingsCancellation.neverDispatched(sent.data,sent.row));assertThrows(Exception::class.java){CompanySettingsDrafts.claim(sent.data,sent.queue,f.operation,f.request,f.grant())}
        val uncertain=CompanySettingsDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,JSONObject());assertEquals("review",uncertain.row.getString("state"));assertFalse(CompanySettingsDrafts.ready(uncertain.row));assertTrue(CompanySettingsDrafts.receiptReady(uncertain.row))
        val ticket=CompanySettingsDrafts.prepareReceipt(uncertain.data,uncertain.queue,f.operation,f.stamps(uncertain.data))
        val miss=CompanySettingsDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),JSONObject(),f.stamps(uncertain.data));f.same(uncertain.data,miss.data);f.same(uncertain.queue,miss.queue)
        assertThrows(Exception::class.java){CompanySettingsDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),f.receipt(),f.stamps(uncertain.data)+mapOf(f.moduleKey to "f".repeat(64)))}
        val done=CompanySettingsDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),f.receipt(),f.stamps(uncertain.data));assertTrue(done.acknowledged);f.same(f.receipt(),done.row.getJSONObject("receipt"))
    }
    @Test fun explicitRestartArchivesFullRawAndCanQueueItsCurrentSeedWithoutAStuckRestartMarker() {
        val old=f.raw(f.values().put("tradeName","Unsaved original 保留"));val current=f.target(version=4);val grant=f.grant(current);val expected=f.token(old,grant=grant)
        val next=CompanySettingsDrafts.restart(f.storage(),current,old,grant,f.evidence(old,grant=grant),expected,f.request,requireNotNull(grant.seed()),true)
        val history=CompanySettingsDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),requireNotNull(next.archive));assertEquals("Unsaved original 保留",history.getJSONObject("values").getString("tradeName"))
        assertTrue(CompanySettingsDrafts.restart(f.storage(),current,next.data,grant,f.evidence(next.data,grant=grant),expected,f.request,requireNotNull(grant.seed()),true).already)
        val queued=CompanySettingsDrafts.submit(f.storage(),current,next.data,grant,f.token(next.data,grant=grant),f.operation,JSONObject())
        assertFalse(queued.data.getJSONObject("slot").has("restart"));assertTrue(CompanySettingsCancellation.neverDispatched(queued.data,queued.row));assertTrue(CompanySettingsDrafts.claim(queued.data,queued.queue,f.operation,f.claim,grant).claimed)
    }
    @Test fun templateChoiceMustBeCurrentAtSubmissionAndCompanySectionPermissionDoesNotFollowGenericSettingsMenu() {
        val target=f.target("invoice_template");val raw=f.raw(f.values("invoice_template"),target);val absent=f.grant(target).copy(templateIds=emptySet())
        val shown=CompanySettingsDrafts.view(f.storage(target),raw,absent,f.evidence(raw,grant=absent));assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"))
        val pending=f.pending();val header=f.header();header.getJSONObject("companySettingsAccess").put("readSections",JSONArray().put("branding"))
        val menu=JSONArray().put(JSONObject().put("href","/dashboard/settings"));val workspace=JSONObject().put("scope",f.owner).put("session","session").put("time",f.now).put("menu",menu)
        val policy=EditorAccess.Policy(f.owner,LocalWork.digest(menu.toString()),"session",f.now,true,{header},{JSONObject()},{workspace},{false},{false},{false})
        assertFalse(policy.allows(pending.row));header.getJSONObject("companySettingsAccess").put("readSections",JSONArray().put("company"));assertTrue(policy.allows(pending.row))
    }
    @Test fun acceptedSettingsHintIsDurableAndOlderRefreshCannotClearANewerHint() {
        val initial=OperationRefresh.recordSettings(JSONObject(),f.operation);val newer=OperationRefresh.recordSettings(initial,f.claim)
        assertEquals(f.claim,OperationRefresh.token(OperationRefresh.complete(newer,"settings",f.operation),"settings"));assertNull(OperationRefresh.token(OperationRefresh.complete(newer,"settings",f.claim),"settings"))
        assertFalse(PhoneForms.legacyCommandAllowed("organization_quotation_settings",true));assertTrue(PhoneForms.legacyCommandAllowed("organization_quotation_settings",false));assertTrue(PhoneForms.legacyCommandAllowed("leads",true))
        for(row in listOf(JSONObject().put("key",f.operation).put("kind","workflow").put("state","review").put("input",JSONObject().put("raw","Original workflow")),
            JSONObject().put("key",f.operation).put("kind","record").put("state","review").put("input",JSONObject().put("section","branding").put("raw","Original branding")))) {
            assertFalse(CompanySettingsCommands.genericAllowed(row,true));assertTrue(CompanySettingsCommands.genericAllowed(row,false));f.same(row,CutlistLocalDrafts.merge(JSONArray().put(row),JSONArray(),{true},true).getJSONObject(0))
        }
    }

    @Test fun acceptedInvoiceTemplateStoresTheCanonicalTemplateIdentityWithItsExactReceipt() {
        val target=f.target("invoice_template");val raw=f.raw(f.values("invoice_template"),target)
        val pending=f.pending(raw);val sending=CompanySettingsDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(target))
        val receipt=f.receipt(raw);val resolved=CompanySettingsDrafts.resolve(sending.data,sending.queue,f.operation,f.claim,receipt)
        assertTrue(resolved.acknowledged);assertEquals(f.request,resolved.row.getString("remote"))
        assertNotEquals(target.recordId,resolved.row.getString("remote"));f.same(receipt,resolved.row.getJSONObject("receipt"))
        assertFalse(CompanySettingsDrafts.ready(resolved.row));assertFalse(CompanySettingsDrafts.receiptReady(resolved.row))
    }
}
