package com.propulse.businessos.hybrid

import android.app.Application
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationInspectionSourcesTest {
    private val f=InspectionFixture
    @Test fun sharedContextAndAllThreeComposedSourcesHaveExactNativeParity() {
        f.same(f.context(),OperationInspectionSources.context(f.context()))
        for(op in OperationInspectionSources.operations) {val p=f.preparation(op);val grant=f.grant(f.identity(op),f.values(op));f.same(p.getJSONObject("review"),grant.review());f.same(p.getJSONObject("source"),OperationInspectionCommands.submission(f.identity(op),f.values(op),grant.review()));assertTrue(grant.accepts(f.values(op)))}
    }
    @Test fun sourceReadsOpenOnlySelectedBodiesAndHeadersOpenNone() {
        val h=f.header();assertTrue(OperationInspectionSources.readable(h,f.owner,f.project,f.now))
        val create=mutableListOf<String>();f.grant(reads=create);assertEquals(3,create.size)
        val values=f.values().put("predecessor_id",f.ids.getString("predecessor")).put("area_id",f.ids.getString("area")).put("work_package_id",f.ids.getString("package"));val complete=mutableListOf<String>();f.grant(values=values,reads=complete);assertEquals(6,complete.size)
        for(op in listOf(OperationInspectionSources.SAVE,OperationInspectionSources.APPROVE)) {val reads=mutableListOf<String>();f.grant(f.identity(op),f.values(op),reads=reads);assertEquals(2,reads.size)}
    }
    @Test fun indexedRoundTripKeepsTheFullAuthorizedContextAndOneRecordBody() {
        val index=f.indexed();val joined=RecordStore.join(index.envelope,0,Int.MAX_VALUE,load={index.bodies.getValue(it)});f.same(f.context(),joined.getJSONObject("options").getJSONObject("props"))
        val records=index.envelope.getJSONObject("inspectionIndex").getJSONArray("records");assertEquals(2,records.length());assertEquals(10,index.bodies.size)
        assertNull(ModuleRecords.apply(f.moduleKey(),index.envelope,JSONObject().put("batches",JSONArray())){error("No generic delta body reads")})
    }
    @Test fun alteredBodiesMixedBaseAuthorityAndDuplicateSelectorsAreRejected() {
        val index=f.indexed();assertThrows(Exception::class.java) {RecordStore.operationInspection(index.envelope,f.identity().sourceId,f.values()){key->JSONObject(String(index.bodies.getValue(key))).put("unexpected",true).toString().toByteArray()}}
        val context=f.context();context.getJSONObject("choices").getJSONArray("areas").getJSONObject(0).put("baseContext",f.claim+":"+"a".repeat(32));assertThrows(Exception::class.java) {OperationInspectionSources.context(context)}
        val duplicate=f.context();duplicate.getJSONObject("choices").getJSONArray("templates").put(duplicate.getJSONObject("choices").getJSONArray("templates").getJSONObject(0));assertThrows(Exception::class.java) {OperationInspectionSources.context(duplicate)}
    }
    @Test fun anUnrelatedInspectionDoesNotRewriteAnOrdinaryCreationSource() {
        val before=f.grant();val context=f.context();val extra=f.copy(context.getJSONArray("records").getJSONObject(0));extra.getJSONObject("record").put("id",f.claim);for(k in listOf("save","approve"))extra.getJSONObject(k).getJSONObject("target").put("inspectionId",f.claim);context.getJSONArray("records").put(extra)
        val after=f.grant(context=context);f.same(before.review(),after.review());f.same(before.source(f.values()),after.source(f.values()))
    }
    @Test fun rawCaseIsRetainedWhileReferenceMatchingUsesCanonicalUuidIdentity() {
        val values=f.values().put("template_id",f.ids.getString("template").uppercase()).put("inspector_id",f.actor.uppercase());val grant=f.grant(values=values);assertTrue(grant.accepts(values));assertEquals(values.getString("template_id"),OperationInspectionCommands.canonicalInput(OperationInspectionCommands.derive(checkNotNull(grant.target(values)),values)).getString("template_id"))
    }
    @Test fun recordActionsAndReadOnlyRecoveryDoNotRequireCurrentReferenceDirectories() {
        val context=f.context();for(k in OperationInspectionSources.categories)context.getJSONObject("choices").put(k,JSONObject.NULL);context.getJSONObject("creation").put("canCreate",false);context.put("reason","Current creation references unavailable")
        assertTrue(f.grant(f.identity(OperationInspectionSources.SAVE),f.values(OperationInspectionSources.SAVE),context).accepts(f.values(OperationInspectionSources.SAVE)))
        for(entry in OperationInspectionSources.rows(context.getJSONArray("records")))entry.put("save",JSONObject.NULL).put("approve",JSONObject.NULL)
        context.getJSONObject("access").put("submit",false);val header=f.header(context);assertTrue(OperationInspectionSources.readable(header,f.owner,f.project,f.now));val grant=f.grant(f.identity(OperationInspectionSources.SAVE),f.values(OperationInspectionSources.SAVE),context);assertNull(grant.review());assertNull(grant.seed());assertFalse(grant.writable)
    }
    @Test fun incompleteReadAuthorityKeepsRawPersistenceButExposesNoPartialInventory() {
        val context=f.context().put("creation",JSONObject.NULL).put("records",JSONArray()).put("choices",OperationInspectionSources.emptyChoices()).put("reason","Complete inspection inventory unavailable");context.getJSONObject("access").put("complete",false).put("submit",false)
        val grant=f.grant(context=context);assertNull(grant.review());assertFalse(grant.writable);assertTrue(OperationInspectionSources.readable(f.header(context),f.owner,f.project,f.now));val data=f.empty();val shown=OperationInspectionDrafts.view(f.storage(),data,grant,OperationInspectionCommands.Evidence());assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"))
        context.getJSONArray("records").put(f.context().getJSONArray("records").getJSONObject(0));assertThrows(Exception::class.java) {OperationInspectionSources.context(context)}
    }
    @Test fun independentOwnerProjectActorAndLeaseAreEveryReadBoundary() {
        val header=f.header();assertFalse(OperationInspectionSources.readable(header,f.claim+":"+f.org,f.project,f.now));assertFalse(OperationInspectionSources.readable(header,f.owner,f.claim,f.now));assertFalse(OperationInspectionSources.readable(header,f.owner,f.project,f.now+OfflineGrant.DAY));assertFalse(OperationInspectionSources.readable(f.copy(header).put("operationInspectionActorId",f.claim),f.owner,f.project,f.now))
    }
    @Test fun creationReinspectionAndRecordRoutesHaveStrictQueryIdentities() {
        val create="/dashboard/operations/command/inspection_create?project=${f.project}&draft=${f.ids.getString("preparation")}&predecessor=${f.ids.getString("predecessor")}"
        assertEquals(f.identity(),OperationInspectionWorkspaces.route(Uri.parse(create))?.identity());assertEquals(f.ids.getString("predecessor"),OperationInspectionWorkspaces.route(Uri.parse(create))?.predecessorId)
        for(extra in listOf("&project=${f.project}","&unknown=${f.claim}","#x"))assertNull(OperationInspectionWorkspaces.route(Uri.parse(create+extra)))
        assertNotNull(OperationInspectionWorkspaces.route(Uri.parse("/dashboard/operations/command/inspection_save?id=${f.ids.getString("inspection")}")))
        assertNull(OperationInspectionWorkspaces.route(Uri.parse("/dashboard/operations/command/inspection_save?project=${f.project}&id=${f.ids.getString("inspection")}&predecessor=${f.claim}")))
    }
}
