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
class OperationSnagSourcesTest {
    private val f=SnagFixture
    @Test fun allSevenActionsAndBothPrivateProofFixturesMatchSharedTypesExactly() {
        assertEquals(9,f.entries.size)
        for(e in f.entries) {f.same(e.getJSONObject("context"),OperationSnagSources.context(e.getJSONObject("context")));val grant=f.grant(e);f.same(e.getJSONObject("review"),grant.review());f.same(e.getJSONObject("source"),OperationSnagCommands.submission(f.identity(e),f.values(e),grant.review()));assertTrue(grant.accepts(f.values(e)))}
    }
    @Test fun indexedHeadersOpenNoBodiesAndReviewsOpenOnlySelectedRecordAndReferences() {
        for(e in f.entries) {val opened=mutableListOf<String>();assertTrue(OperationSnagSources.readable(f.header(e),f.owner(e),f.identity(e).projectId,f.now));f.grant(e,opened=opened);assertEquals(when(e.getString("tag")) {OperationSnagSources.CREATE,"post_handover_true"->1;OperationSnagSources.ASSIGN->4;else->2},opened.size)}
    }
    @Test fun wholeIndexRoundTripRetainsEveryOriginalRowAndRejectsGenericDeltaWrites() {
        val e=f.preparation();val index=f.indexed(e);val joined=RecordStore.join(index.envelope,0,Int.MAX_VALUE,load={index.bodies.getValue(it)});f.same(e.getJSONObject("context"),joined.getJSONObject("options").getJSONObject("props"));assertNull(ModuleRecords.apply(f.moduleKey(e),index.envelope,JSONObject().put("batches",JSONArray())){error("No generic snag body access")})
    }
    @Test fun mixedGenerationBodiesAndUnauthorizedPeerDirectoryLabelsAreRejected() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val index=f.indexed(e);assertThrows(Exception::class.java) {RecordStore.operationSnag(index.envelope,f.identity(e).sourceId,f.values(e)){JSONObject(String(index.bodies.getValue(it))).put("changed",true).toString().toByteArray()}}
        val mixed=f.copy(e.getJSONObject("context"));mixed.getJSONObject("choices").getJSONArray("members").getJSONObject(0).put("baseContext",f.claim+":"+"a".repeat(32));assertThrows(Exception::class.java) {OperationSnagSources.context(mixed)}
        val peer=f.copy(e.getJSONObject("context"));peer.getJSONObject("choices").getJSONArray("members").getJSONObject(0).getJSONObject("proof").put("id",f.ids.getString("peer"));assertThrows(Exception::class.java) {OperationSnagSources.context(peer)}
    }
    @Test fun keptReferencesRequireExactRowFieldAndVersionWithoutDirectoryDisclosure() {
        val e=f.preparation("kept_peer");val grant=f.grant(e);assertTrue(grant.accepts(f.values(e)));assertTrue(grant.choices().isNull("members"));assertTrue(grant.review()!!.getJSONObject("fragments").getJSONObject("member").getJSONObject("body").isNull("label"))
        for(field in listOf("recordId","recordVersion","id")) {val bad=f.copy(e.getJSONObject("review"));val proof=bad.getJSONObject("fragments").getJSONObject("member").getJSONObject("proof");proof.put(field,if(field=="recordVersion")99 else f.claim);assertThrows(Exception::class.java) {OperationSnagSources.review(bad)}}
    }
    @Test fun ineligibleSeededAssignmentIsStillReadableAndCanSaveWithoutAQueueTarget() {
        val e=f.preparation("kept_peer");val context=f.copy(e.getJSONObject("context"));context.getJSONArray("records").getJSONObject(0).getJSONArray("actions").getJSONObject(0).getJSONObject("keptReferences").put("member",JSONObject.NULL)
        val grant=f.grant(e,context=context);assertEquals(f.ids.getString("peer"),grant.seed()!!.getString("assigned_to"));assertNotNull(grant.review());assertNull(grant.target(f.values(e)));assertFalse(grant.accepts(f.values(e)))
        val shown=OperationSnagDrafts.view(f.storage(e),f.empty(e),grant,OperationSnagCommands.Evidence());assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"))
    }
    @Test fun readableRowSeedDoesNotRequireAnyCurrentActionAuthority() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val context=f.copy(e.getJSONObject("context"));context.getJSONArray("records").getJSONObject(0).put("actions",JSONArray());context.getJSONObject("creation").put("canCreate",false);context.getJSONObject("access").put("submit",false)
        val grant=f.grant(e,context=context);assertNotNull(grant.record());assertNotNull(grant.seed());assertNull(grant.review());assertFalse(grant.writable)
    }
    @Test fun historicalTextBeyondRawCapacityRemainsReadableWithoutTruncatingTheSeed() {
        val e=f.preparation("snag_in_progress");val context=f.copy(e.getJSONObject("context"));context.getJSONArray("records").getJSONObject(0).getJSONObject("record").put("resolution","x".repeat(40000))
        val grant=f.grant(e,context=context);assertNull(grant.seed());assertEquals(40000,grant.record()!!.getString("resolution").length);assertEquals(40000,grant.review()!!.getJSONObject("record").getString("resolution").length)
    }
    @Test fun independentCreationAndUnrelatedRowsDoNotRewriteFrozenCreateAuthority() {
        val e=f.preparation();val context=f.copy(e.getJSONObject("context"));val extra=f.copy(context.getJSONArray("records").getJSONObject(0));extra.getJSONObject("record").put("id",f.claim);for(a in OperationSnagSources.rows(extra.getJSONArray("actions")))a.getJSONObject("target").put("snagId",f.claim);context.getJSONArray("records").put(extra)
        f.same(f.grant(e).review(),f.grant(e,context=context).review());val other=f.identity(e).copy(recordId=f.claim);assertNotEquals(f.storage(e),OperationSnagDrafts.key(f.owner(e),f.menu,other))
    }
    @Test fun ownerScopeLeaseAndStrictRouteIdentityAreIndependentBoundaries() {
        val e=f.preparation();val id=f.identity(e);val h=f.header(e);assertFalse(OperationSnagSources.readable(h,f.claim+":"+f.ids.getString("organization"),id.projectId,f.now));assertFalse(OperationSnagSources.readable(h,f.owner(e),id.projectId,f.now+OfflineGrant.DAY))
        val route="/dashboard/operations/command/snag_create?project=${id.projectId}&draft=${id.recordId}";assertEquals(id,OperationSnagWorkspaces.route(Uri.parse(route))!!.identity());assertEquals(OperationSnagWorkspaces.CHOOSER,ModuleRuntime.module(Uri.parse("/dashboard/operations/command/snag_create"),true))
        for(extra in listOf("&draft=${f.claim}","&predecessor=${f.claim}","#extra"))assertNull(OperationSnagWorkspaces.route(Uri.parse(route+extra)))
        assertNotNull(OperationSnagWorkspaces.route(Uri.parse("/dashboard/operations/command/snag_assign?id=${f.ids.getString("record")}")))
    }
}
