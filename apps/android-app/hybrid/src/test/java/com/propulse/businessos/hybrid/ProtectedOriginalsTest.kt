package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

internal object OriginalFixture {
    val owner=SettingsFixture.owner
    val oldMenu=SettingsFixture.menu
    val activeMenu="9".repeat(64)
    val operation=SettingsFixture.operation
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    data class Case(val ref:ProtectedOriginals.Reference,val raw:JSONObject,val data:JSONObject,val queue:JSONObject,val receipt:JSONObject) {
        val source get()=ProtectedOriginals.storage(owner,ref)
        val target get()=raw.getJSONObject("slot").getJSONObject("target")
        val currentRef get()=ProtectedOriginals.reference(copy(ref.json()).put("sourceMenu",activeMenu))
        fun rows()=queue.getJSONArray("rows")
    }
    fun cases():List<Case> {
        val settings=SettingsFixture.pending();val material=MaterialFixture.pending()
        return listOf(Case(ProtectedOriginals.Settings(oldMenu,SettingsFixture.org,"company"),SettingsFixture.raw(),settings.data,settings.queue,SettingsFixture.receipt()),
            Case(ProtectedOriginals.Material(oldMenu,MaterialFixture.project,MaterialFixture.material),MaterialFixture.raw(),material.data,material.queue,MaterialFixture.receipt()))+
            ProcurementFixture.operations.map {operation->
                val target=ProcurementFixture.target(operation=operation);val raw=ProcurementFixture.raw(ProcurementFixture.values(operation),target);val pending=ProcurementFixture.pending(raw)
                Case(ProtectedOriginals.Procurement(oldMenu,operation,target.projectId,target.recordId),raw,pending.data,pending.queue,ProcurementFixture.receipt(raw))
            }
    }
    fun claimed(case:Case):Case=when(case.ref) {
        is ProtectedOriginals.Settings -> CompanySettingsDrafts.claim(case.data,case.queue,operation,SettingsFixture.claim,SettingsFixture.grant()).let {case.copy(data=it.data,queue=it.queue)}
        is ProtectedOriginals.Material -> ProjectMaterialTransitionDrafts.claim(case.data,case.queue,operation,MaterialFixture.claim,MaterialFixture.grant()).let {case.copy(data=it.data,queue=it.queue)}
        is ProtectedOriginals.Procurement -> ProjectProcurementDrafts.claim(case.data,case.queue,operation,ProcurementFixture.claim,ProcurementFixture.grant(ProjectProcurementSources.target(case.target))).let {case.copy(data=it.data,queue=it.queue)}
        is ProtectedOriginals.Plan,is ProtectedOriginals.LegacyPlan -> error("Plan fixtures have dedicated original tests")
        is ProtectedOriginals.Request,is ProtectedOriginals.LegacyRequest,is ProtectedOriginals.Handover,is ProtectedOriginals.LegacyHandover -> error("Request and handover fixtures have dedicated original tests")
        is ProtectedOriginals.Stock,is ProtectedOriginals.LegacyStock -> error("Stock fixtures have dedicated original tests")
        is ProtectedOriginals.Inspection,is ProtectedOriginals.LegacyInspection -> error("Inspection fixtures have dedicated original tests")
        is ProtectedOriginals.Snag,is ProtectedOriginals.LegacySnag -> error("Snag fixtures have dedicated original tests")
        is ProtectedOriginals.Structure,is ProtectedOriginals.LegacyStructure -> error("Structure fixtures have dedicated original tests")
            is ProtectedOriginals.WorkOrder,is ProtectedOriginals.LegacyWorkOrder -> error("Work order fixtures have dedicated original tests")
    }
    fun stamps(case:Case):Map<String,String> {
        val base="${EditorRecovery.store(owner,activeMenu)}:quotation-options:module:"
        val result=linkedMapOf(case.source to "b".repeat(64),EditorRecovery.store(owner,oldMenu) to "c".repeat(64),"editor:$owner:menu-history" to "d".repeat(64))
        when(val ref=case.ref) {
            is ProtectedOriginals.Settings -> result[base+"settings"]="e".repeat(64)
            is ProtectedOriginals.Material -> {result[base+"projects"]="e".repeat(64);result[base+ProjectWorkspaces.PREFIX+ref.projectId]="f".repeat(64)}
            is ProtectedOriginals.Procurement -> {result[base+"projects"]="e".repeat(64);result[base+ProjectWorkspaces.PREFIX+ref.projectId]="f".repeat(64)}
            is ProtectedOriginals.Plan,is ProtectedOriginals.LegacyPlan -> error("Plan fixtures have dedicated original tests")
            is ProtectedOriginals.Request,is ProtectedOriginals.LegacyRequest,is ProtectedOriginals.Handover,is ProtectedOriginals.LegacyHandover -> error("Request and handover fixtures have dedicated original tests")
            is ProtectedOriginals.Stock,is ProtectedOriginals.LegacyStock -> error("Stock fixtures have dedicated original tests")
            is ProtectedOriginals.Inspection,is ProtectedOriginals.LegacyInspection -> error("Inspection fixtures have dedicated original tests")
            is ProtectedOriginals.Snag,is ProtectedOriginals.LegacySnag -> error("Snag fixtures have dedicated original tests")
            is ProtectedOriginals.Structure,is ProtectedOriginals.LegacyStructure -> error("Structure fixtures have dedicated original tests")
            is ProtectedOriginals.WorkOrder,is ProtectedOriginals.LegacyWorkOrder -> error("Work order fixtures have dedicated original tests")
        }
        return result
    }
    fun acknowledged(case:Case):Case {
        val sent=claimed(case);val stamps=stamps(sent);val proof=ProtectedOriginals.prepareReceipt(sent.ref,sent.data,sent.queue,operation,stamps,activeMenu)
        val result=ProtectedOriginals.reconcile(sent.ref,sent.data,sent.queue,operation,proof.getString("receiptProof"),sent.receipt,stamps,activeMenu)
        check(result.acknowledged);return sent.copy(data=result.data,queue=result.queue)
    }
    fun observations(case:Case):MutableMap<String,ProtectedOriginals.Observation> = linkedMapOf(
        "editor:$owner:menu-history" to observed(EditorLineage.extend(owner,JSONObject(),setOf(oldMenu,activeMenu))),
        EditorRecovery.store(owner,oldMenu) to observed(case.queue),case.source to observed(case.data))
    fun observed(value:JSONObject)=ProtectedOriginals.Observation(copy(value),EditorRecovery.fingerprint(value))
    fun scan(case:Case,values:Map<String,ProtectedOriginals.Observation> = observations(case),target:JSONObject=case.target):ProtectedOriginals.EvidenceScan =
        ProtectedOriginals.scan(owner,activeMenu,case.currentRef,target) {values[it]?:ProtectedOriginals.Observation(JSONObject(),"")}
    fun same(expected:JSONObject,actual:JSONObject)=assertEquals(EditorRecovery.fingerprint(expected),EditorRecovery.fingerprint(actual))
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProtectedOriginalsTest {
    private val f=OriginalFixture
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    @Test fun referencesRequireExactFamiliesLocatorsAndKnownOperations() {
        for(case in f.cases()) {
            assertEquals(case.ref,ProtectedOriginals.reference(case.ref.json()))
            assertThrows(Exception::class.java){ProtectedOriginals.reference(case.ref.json().put("owner",f.owner))}
            assertThrows(Exception::class.java){ProtectedOriginals.reference(case.ref.json().put("sourceMenu","../other"))}
            assertThrows(Exception::class.java){ProtectedOriginals.reference(case.ref.json().put("family","generic"))}
            assertTrue(ProtectedOriginals.references(f.oldMenu,case.queue).contains(case.ref))
        }
        val ref=f.cases().last().ref.json()
        assertThrows(Exception::class.java){ProtectedOriginals.reference(copy(ref).put("operation","cash"))}
        assertThrows(Exception::class.java){ProtectedOriginals.reference(copy(ref).put("operation",ProjectProcurementSources.PERMISSION))}
    }
    @Test fun originalDocumentsRejectDifferentOwnerMenuAndSourceEvenWithAValidLocator() {
        for(case in f.cases()) {
            f.same(case.data,ProtectedOriginals.document(f.owner,case.ref,case.data))
            for((field,value) in listOf("owner" to (SettingsFixture.claim+":"+SettingsFixture.org),"menu" to f.activeMenu,"sourceId" to "wrong"))
                assertThrows(Exception::class.java){ProtectedOriginals.document(f.owner,case.ref,copy(case.data).put(field,value))}
            assertThrows(Exception::class.java){ProtectedOriginals.document(f.owner,case.ref,JSONObject())}
            val moved=ProtectedOriginals.reference(case.ref.json().put("sourceMenu",f.activeMenu))
            assertThrows(Exception::class.java){ProtectedOriginals.inspect(moved,case.data,case.queue)}
        }
    }
    @Test fun oldGrantIsNeverAcceptedAsReceiptAuthorityForANewMenu() {
        for(case in f.cases().map(f::claimed)) {
            val proof=ProtectedOriginals.prepareReceipt(case.ref,case.data,case.queue,f.operation,f.stamps(case),f.activeMenu)
            assertEquals(64,proof.getString("receiptProof").length)
            assertThrows(Exception::class.java){ProtectedOriginals.prepareReceipt(case.ref,case.data,case.queue,f.operation,f.stamps(case),f.oldMenu)}
            val withoutLineage=f.stamps(case)-"editor:${f.owner}:menu-history"
            assertThrows(Exception::class.java){ProtectedOriginals.prepareReceipt(case.ref,case.data,case.queue,f.operation,withoutLineage,f.activeMenu)}
        }
    }
    @Test fun rawPreparationIsExactAndNeedsNoLiveSourceOrWriteGrant() {
        for(case in f.cases()) {
            val shown=ProtectedOriginals.inspect(case.ref,case.raw,JSONObject())
            assertEquals("draft",shown.getString("status"));assertFalse(shown.getBoolean("canCheckReceipt"));assertTrue(shown.isNull("submissionId"))
            f.same(case.raw.getJSONObject("slot").getJSONObject("values"),shown.getJSONObject("values"))
        }
    }
    @Test fun pendingCannotBeCheckedAndMissingOriginalQueueEvidenceDoesNotBecomeADraft() {
        for(case in f.cases()) {
            val shown=ProtectedOriginals.inspect(case.ref,case.data,case.queue)
            assertEquals("pending",shown.getString("status"));assertFalse(shown.getBoolean("canCheckReceipt"))
            assertThrows(Exception::class.java){ProtectedOriginals.prepareReceipt(case.ref,case.data,case.queue,f.operation,f.stamps(case),f.activeMenu)}
            assertThrows(Exception::class.java){ProtectedOriginals.inspect(case.ref,case.data,JSONObject())}
            val duplicated=copy(case.queue).put("rows",JSONArray().put(case.rows().getJSONObject(0)).put(case.rows().getJSONObject(0)))
            assertThrows(Exception::class.java){ProtectedOriginals.inspect(case.ref,case.data,duplicated)}
        }
    }
    @Test fun attemptedRowsRequireMatchingEpochPhaseAndImmutableRawInputs() {
        for(case in f.cases().map(f::claimed)) {
            assertTrue(ProtectedOriginals.inspect(case.ref,case.data,case.queue).getBoolean("canCheckReceipt"))
            val changed=copy(case.data);changed.getJSONObject("slot").put("epoch",SettingsFixture.request)
            assertThrows(Exception::class.java){ProtectedOriginals.inspect(case.ref,changed,case.queue)}
            val phase=copy(case.data);phase.getJSONObject("slot").getJSONObject("submission").put("phase","review")
            assertThrows(Exception::class.java){ProtectedOriginals.inspect(case.ref,phase,case.queue)}
            val missingAttempt=copy(case.data);missingAttempt.getJSONObject("slot").getJSONObject("submission").remove("receiptVersion")
            assertThrows(Exception::class.java){ProtectedOriginals.inspect(case.ref,missingAttempt,case.queue)}
        }
    }
    @Test fun exactReceiptAcknowledgesOnlyItsOriginalDocumentsAndRetainsRawValues() {
        for(case in f.cases().map(f::claimed)) {
            val before=case.data.toString();val queueBefore=case.queue.toString();val stamps=f.stamps(case)
            val proof=ProtectedOriginals.prepareReceipt(case.ref,case.data,case.queue,f.operation,stamps,f.activeMenu)
            val result=ProtectedOriginals.reconcile(case.ref,case.data,case.queue,f.operation,proof.getString("receiptProof"),case.receipt,stamps,f.activeMenu)
            assertTrue(result.acknowledged);assertEquals(before,case.data.toString());assertEquals(queueBefore,case.queue.toString())
            assertEquals(f.oldMenu,result.data.getString("menu"));assertEquals("done",result.queue.getJSONArray("rows").getJSONObject(0).getString("state"))
            f.same(case.data.getJSONObject("slot").getJSONObject("values"),result.data.getJSONObject("slot").getJSONObject("values"))
            f.same(case.receipt,result.data.getJSONObject("slot").getJSONObject("submission").getJSONObject("receipt"))
            assertEquals(case.data.getJSONObject("slot").getString("epoch"),result.data.getJSONObject("slot").getString("epoch"))
        }
    }
    @Test fun missingWrongOrDifferentFamilyReceiptsNeverAcknowledge() {
        val all=f.cases().map(f::claimed)
        for(case in all) {
            val stamps=f.stamps(case);val proof=ProtectedOriginals.prepareReceipt(case.ref,case.data,case.queue,f.operation,stamps,f.activeMenu)
            val bad=listOf(JSONObject(),copy(case.receipt).put("submissionId",SettingsFixture.request),copy(case.receipt).put("values",JSONObject()),all.first {it.ref!=case.ref}.receipt)
            for(receipt in bad) {
                val result=ProtectedOriginals.reconcile(case.ref,case.data,case.queue,f.operation,proof.getString("receiptProof"),receipt,stamps,f.activeMenu)
                assertFalse(result.acknowledged);f.same(case.data,result.data);f.same(case.queue,result.queue)
            }
        }
    }
    @Test fun staleSourceQueueLineageAndCurrentAuthorizationInvalidateTheReceiptTicket() {
        for(case in f.cases().map(f::claimed)) {
            val stamps=f.stamps(case);val proof=ProtectedOriginals.prepareReceipt(case.ref,case.data,case.queue,f.operation,stamps,f.activeMenu).getString("receiptProof")
            for(key in stamps.keys) {
                val changed=stamps+mapOf(key to "8".repeat(64))
                assertThrows(Exception::class.java){ProtectedOriginals.reconcile(case.ref,case.data,case.queue,f.operation,proof,case.receipt,changed,f.activeMenu)}
            }
        }
    }
    @Test fun doneRequiresAnExactReceiptEvenWhenItsQueueRowHasBeenCompacted() {
        for(case in f.cases().map(f::acknowledged)) {
            val shown=ProtectedOriginals.inspect(case.ref,case.data,JSONObject())
            assertEquals("done",shown.getString("status"));assertFalse(shown.getBoolean("canCheckReceipt"));f.same(case.receipt,shown.getJSONObject("receipt"))
            val bad=copy(case.data);bad.getJSONObject("slot").getJSONObject("submission").getJSONObject("receipt").put("submissionId",SettingsFixture.request)
            assertThrows(Exception::class.java){ProtectedOriginals.inspect(case.ref,bad,JSONObject())}
        }
    }
    @Test fun readTokensBindSessionActiveMenuOriginalMenuAndEveryObservedDocument() {
        for(case in f.cases()) {
            val shown=ProtectedOriginals.inspect(case.ref,case.data,case.queue);val stamps=f.stamps(case)
            fun token(session:String="session",menu:String=f.activeMenu,ref:ProtectedOriginals.Reference=case.ref,expected:Map<String,String> = stamps)=ProtectedOriginals.token(f.owner,menu,session,ref,shown,expected)
            val original=token();assertNotEquals(original,token(session="new-session"));assertNotEquals(original,token(menu="8".repeat(64)))
            assertNotEquals(original,token(ref=ProtectedOriginals.reference(case.ref.json().put("sourceMenu","7".repeat(64)))))
            for(key in stamps.keys)assertNotEquals(original,token(expected=stamps+mapOf(key to "6".repeat(64))))
            assertThrows(Exception::class.java){token(menu=f.oldMenu)}
        }
    }
    @Test fun everyOlderPendingAndUncertainOriginalHoldsANewMenuSubmission() {
        for(case in f.cases())for(original in listOf(case,f.claimed(case))) {
            val guard=f.scan(original);assertTrue(guard.evidence.pending);assertFalse(guard.evidence.allows(3))
            assertTrue(guard.expected.keys.containsAll(listOf(case.source,EditorRecovery.store(f.owner,f.oldMenu),"editor:${f.owner}:menu-history")))
        }
    }
    @Test fun oldRawPreparationsDoNotClaimAuthorityAndDoNotBlockIndependentPreparation() {
        for(case in f.cases()) {
            val raw=case.copy(data=case.raw,queue=copy(case.queue).put("rows",JSONArray()))
            val guard=f.scan(raw);assertFalse(guard.evidence.pending);assertTrue(guard.evidence.allows(3))
        }
    }
    @Test fun acknowledgedVersionsRemainScopedToTheOriginalContext() {
        for(case in f.cases().map(f::acknowledged)) {
            val guard=f.scan(case);assertFalse(guard.evidence.pending);assertEquals(3,guard.evidence.acknowledgedVersion)
            assertFalse(guard.evidence.allows(3));assertTrue(guard.evidence.allows(4))
            val changed=copy(case.target)
            val body=if(case.ref is ProtectedOriginals.Procurement)changed.getJSONObject("target") else changed
            body.put("context",SettingsFixture.request+":"+"c".repeat(32))
            assertEquals(-1,f.scan(case,target=changed).evidence.acknowledgedVersion)
        }
    }
    @Test fun missingMalformedOrIncompleteNativeProvenanceHoldsDispatchWithoutChangingOriginals() {
        for(case in f.cases()) {
            val values=f.observations(case);val before=values.mapValues {it.value.value.toString()}
            assertTrue(f.scan(case,values-case.source).evidence.pending)
            assertTrue(f.scan(case,values-"editor:${f.owner}:menu-history").evidence.pending)
            val sourceMissingIndex=copy(case.queue);for(key in listOf("companySettingsSources","projectMaterialTransitionSources","projectProcurementSources"))sourceMissingIndex.remove(key)
            values[EditorRecovery.store(f.owner,f.oldMenu)]=f.observed(sourceMissingIndex)
            assertTrue(f.scan(case,values).evidence.pending)
            assertEquals(before[case.source],values.getValue(case.source).value.toString())
            values["editor:${f.owner}:menu-history"]=f.observed(JSONObject().put("format",1).put("owner","other").put("menus",JSONArray().put(f.oldMenu)))
            assertTrue(f.scan(case,values).evidence.pending)
            val many=(1..65).map {it.toString(16).padStart(64,'0')}.toSet()+f.activeMenu
            values["editor:${f.owner}:menu-history"]=f.observed(EditorLineage.extend(f.owner,JSONObject(),many))
            assertTrue(f.scan(case,values).evidence.pending)
        }
    }
    @Test fun laterMenuEvidenceCannotBeSkippedAfterAnAcknowledgedOriginal() {
        for(case in f.cases()) {
            val acknowledged=f.acknowledged(case);val values=f.observations(acknowledged);val otherMenu="8".repeat(64)
            val ref=ProtectedOriginals.reference(case.ref.json().put("sourceMenu",otherMenu))
            values["editor:${f.owner}:menu-history"]=f.observed(EditorLineage.extend(f.owner,JSONObject(),setOf(f.oldMenu,otherMenu,f.activeMenu)))
            values[EditorRecovery.store(f.owner,otherMenu)]=f.observed(case.queue)
            values[ProtectedOriginals.storage(f.owner,ref)]=f.observed(copy(case.data).put("menu",otherMenu))
            val evidence=f.scan(acknowledged,values).evidence
            assertTrue(evidence.pending);assertEquals(3,evidence.acknowledgedVersion);assertFalse(evidence.allows(4))
        }
    }
    @Test fun legacyProjectCommandsRemainHeldAcrossMenusWithoutBecomingNativeReceiptAttempts() {
        for(case in f.cases().filter {it.ref !is ProtectedOriginals.Settings}) {
            val raw=case.copy(data=case.raw);val values=f.observations(raw)
            val operation=if(case.ref is ProtectedOriginals.Material)"order_amount" else if((case.ref as ProtectedOriginals.Procurement).operation==ProjectProcurementSources.CASH)"cash" else "material_permission"
            val queue=copy(case.queue).put("rows",JSONArray().put(JSONObject().put("key",SettingsFixture.request).put("kind","site").put("state","pending")
                .put("input",JSONObject().put("operation",operation).put("projectId",MaterialFixture.project))))
            values[EditorRecovery.store(f.owner,f.oldMenu)]=f.observed(queue)
            assertTrue(f.scan(raw,values).evidence.pending)
            assertFalse(ProtectedOriginals.inspect(raw.ref,raw.data,queue).getBoolean("canCheckReceipt"))
        }
    }
    @Test fun anotherProjectUncertaintyDoesNotHoldTheSelectedProjectButSameProjectDoes() {
        for(case in f.cases().filter {it.ref !is ProtectedOriginals.Settings}) {
            val raw=case.copy(data=case.raw);val values=f.observations(raw)
            fun scan(project:String):Boolean {
                val queue=copy(case.queue).put("rows",JSONArray().put(JSONObject().put("key",SettingsFixture.request).put("kind","site").put("state","review")
                    .put("input",JSONObject().put("operation","legacy_site_work").put("projectId",project))))
                values[EditorRecovery.store(f.owner,f.oldMenu)]=f.observed(queue);return f.scan(raw,values).evidence.pending
            }
            assertTrue(scan(MaterialFixture.project));assertFalse(scan(SettingsFixture.request))
        }
    }
    @Test fun currentTypedSubmissionsAndClaimsCannotBypassAnOlderMenuHold() {
        val hold=ProtectedOriginals.Evidence(pending=true)
        val settings=SettingsFixture;val sr=settings.raw();val sq=CompanySettingsDrafts.retain(JSONObject(),settings.org,"company")
        assertThrows(Exception::class.java){CompanySettingsDrafts.submit(settings.storage(),settings.target(),sr,settings.grant(),settings.token(sr,sq),settings.operation,sq,lineage=hold)}
        val sp=settings.pending();val sh=CompanySettingsDrafts.claim(sp.data,sp.queue,settings.operation,settings.claim,settings.grant(),lineage=hold)
        assertFalse(sh.claimed);assertEquals("review",sh.row.getString("state"));assertFalse(CompanySettingsDrafts.receiptReady(sh.row))
        val material=MaterialFixture;val mr=material.raw();val mq=ProjectMaterialTransitionDrafts.retain(JSONObject(),material.project,material.material)
        assertThrows(Exception::class.java){ProjectMaterialTransitionDrafts.submit(material.storage(),material.target(),mr,material.grant(),material.token(mr,mq),material.operation,mq,hold)}
        val mp=material.pending();val mh=ProjectMaterialTransitionDrafts.claim(mp.data,mp.queue,material.operation,material.claim,material.grant(),hold)
        assertFalse(mh.claimed);assertEquals("review",mh.row.getString("state"));assertFalse(ProjectMaterialTransitionDrafts.receiptReady(mh.row))
        for(operation in ProcurementFixture.operations) {
            val p=ProcurementFixture;val target=p.target(operation=operation);val raw=p.raw(p.values(operation),target);val queue=ProjectProcurementDrafts.retain(JSONObject(),p.project,target.id)
            assertThrows(Exception::class.java){ProjectProcurementDrafts.submit(p.storage(target),target,raw,p.grant(target),p.token(raw,queue,p.grant(target)),p.operation,queue,hold)}
            val pending=p.pending(raw);val held=ProjectProcurementDrafts.claim(pending.data,pending.queue,p.operation,p.claim,p.grant(target),hold)
            assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertFalse(ProjectProcurementDrafts.receiptReady(held.row))
        }
    }
    @Test fun readOnlyCrossMenuHoldLeavesCurrentRawPreparationEditable() {
        val shown=JSONObject().put("canSave",true).put("canSubmit",true).put("canStartCurrent",true).put("canStartFresh",true)
        ProtectedOriginals.held(shown,ProtectedOriginals.Evidence(pending=true),3)
        assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));assertFalse(shown.getBoolean("canStartCurrent"));assertFalse(shown.getBoolean("canStartFresh"))
    }
}
