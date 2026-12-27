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
class OperationSnagLegacyTest {
    private val f=SnagFixture
    private fun row(e:JSONObject=f.preparation("snag_in_progress")):JSONObject {
        val form=OperationSnagCommands.canonicalInput(e.getJSONObject("command")).put("id",f.identity(e).recordId.uppercase())
        return JSONObject().put("kind","record").put("key",f.claim).put("state","draft").put("input",JSONObject().put("section","operations").put("values",JSONObject().put("action",f.identity(e).operation).put("input",form)))
    }
    @Test fun stagedIdOnlyRecordIsExposedOnlyUnderAnIndependentExactRowScope() {
        val e=f.preparation("snag_in_progress");val row=row(e);assertTrue(OperationSnagLegacyOriginals.proven(row));assertNull(OperationSnagLegacyOriginals.hint(row));assertTrue(OperationSnagLegacyOriginals.matches(row,f.header(e),f.identity(e).projectId));assertFalse(OperationSnagLegacyOriginals.matches(row,f.header(e),f.claim));val bad=f.copy(row);bad.getJSONObject("input").getJSONObject("values").getJSONObject("input").put("id",f.claim);assertFalse(OperationSnagLegacyOriginals.matches(bad,f.header(e),f.identity(e).projectId))
        val ref=ProtectedOriginals.LegacySnag(f.menu,f.identity(e).projectId,row.getString("key"));val shown=OperationSnagLegacyOriginals.inspect(ref,JSONObject().put("rows",JSONArray().put(row)));f.same(row.getJSONObject("input"),shown.getJSONObject("legacyInput"));assertFalse(shown.getBoolean("canCheckReceipt"));assertTrue(shown.isNull("target"));assertEquals(ref,ProtectedOriginals.reference(ref.json()))
    }
    @Test fun exactOriginalUuidCaseRemainsUnchangedButNullOrContradictoryProjectHintsHold() {
        val e=f.lettered(f.preparation("snag_in_progress"));val original=row(e);original.getJSONObject("input").put("projectId",f.identity(e).projectId).getJSONObject("values").getJSONObject("input").put("project_id",f.identity(e).projectId.uppercase());assertNotEquals(f.identity(e).projectId,f.identity(e).projectId.uppercase())
        assertTrue(OperationSnagLegacyOriginals.proven(original));assertTrue(OperationSnagLegacyOriginals.matches(original,f.header(e),f.identity(e).projectId));val shown=OperationSnagLegacyOriginals.inspect(ProtectedOriginals.LegacySnag(f.menu,f.identity(e).projectId,f.claim),JSONObject().put("rows",JSONArray().put(original)));f.same(original.getJSONObject("input"),shown.getJSONObject("legacyInput"));assertEquals(f.identity(e).recordId.uppercase(),shown.getJSONObject("legacyInput").getJSONObject("values").getJSONObject("input").getString("id"))
        val malformed=f.copy(original);malformed.getJSONObject("input").getJSONObject("values").getJSONObject("input").put("project_id",JSONObject.NULL);val before=JsonUtf8.text(malformed);assertFalse(OperationSnagLegacyOriginals.proven(malformed));assertThrows(Exception::class.java) {OperationSnagLegacyOriginals.inspect(ProtectedOriginals.LegacySnag(f.menu,f.identity(e).projectId,f.claim),JSONObject().put("rows",JSONArray().put(malformed)))}
        val kept=OperationSnagCommands.merge(JSONArray().put(malformed),JSONArray(),{true},true);assertEquals(before,JsonUtf8.text(kept.getJSONObject(0)))
        original.getJSONObject("input").getJSONObject("values").getJSONObject("input").put("project_id",f.request);assertFalse(OperationSnagLegacyOriginals.proven(original))
    }
    @Test fun genuineGlobalCreateRetainsPhoneIdentityTokenStatusAndExactPayloadBytes() {
        val e=f.preparation();val owner=f.owner(e);val payload=f.values(e).put("kind","snag").put("title","  Keep old bytes 😀  ").toString(2);val key="$owner:cmd_snag:${f.claim}";val stored=JSONObject().put("token",f.request).put("error","Delivery outcome unconfirmed").put("body",JSONObject().put("scope",owner).put("kind","cmd_snag").put("id",f.claim).put("fields",JSONObject().put("payload",payload)))
        val original=OperationSnagLegacyEdits.original(owner,key,stored);assertEquals(f.claim,original.id);assertEquals(payload,original.payload);assertEquals("Delivery outcome unconfirmed",original.raw.getString("error"));assertFalse(original.input.has("idempotency_key"));assertTrue(OperationSnagLegacyEdits.matches(original,f.header(e),f.identity(e).projectId));assertFalse(OperationSnagLegacyEdits.matches(original,f.header(e),f.request))
        for(bundled in listOf(true,false)) {assertFalse(PhoneForms.legacyCommandAllowed("cmd_snag",bundled));for(op in OperationSnagSources.operations)assertFalse(PhoneForms.legacyCommandAllowed("cmd_op_$op",bundled))}
    }
    @Test fun genericMergeCannotRewriteDiscardOrRequeueRecognizedSnagOriginals() {
        val original=row();val before=JsonUtf8.text(original);val queue=JSONArray().put(original);val kept=OperationSnagCommands.merge(queue,JSONArray(),{true},true);assertEquals(before,JsonUtf8.text(kept.getJSONObject(0)));assertFalse(OperationSnagCommands.genericAllowed(original,false));assertFalse(DocumentSync.ready(original))
        assertThrows(Exception::class.java) {OperationSnagCommands.merge(queue,JSONArray().put(f.copy(original).put("state","pending")),{true},true)}
        val invented=f.copy(original);invented.getJSONObject("input").put("section","operation_create");assertFalse(OperationSnagLegacyOriginals.proven(invented))
    }
    @Test fun retainedScopeNeedsAValidatedFullRowAndDetectsContradictoryProjects() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val data=f.raw(e);val queue=OperationSnagDrafts.retain(JSONObject(),f.identity(e).projectId,f.identity(e).sourceId);val history=EditorLineage.extend(f.owner(e),JSONObject(),setOf(f.menu,f.otherMenu))
        val files=mutableMapOf("editor:${f.owner(e)}:menu-history" to history,EditorRecovery.store(f.owner(e),f.menu) to queue,f.storage(e) to data)
        fun load(key:String)=ProtectedOriginals.Observation(files[key]?:JSONObject(),LocalWork.digest(key))
        val proof=checkNotNull(OperationSnagLegacyOriginals.retainedProof(f.owner(e),f.menu,f.identity(e).projectId,f.identity(e).recordId,::load));assertTrue(proof.containsKey(f.storage(e)))
        val blank=f.raw(e,review=false);files[f.storage(e)]=blank;assertNull(OperationSnagLegacyOriginals.retainedProof(f.owner(e),f.menu,f.identity(e).projectId,f.identity(e).recordId,::load));files[f.storage(e)]=data
        val other=f.copy(e);other.getJSONObject("identity").put("projectId",f.request);val context=other.getJSONObject("context");context.put("projectId",f.request);context.getJSONArray("records").getJSONObject(0).getJSONObject("record").put("project_id",f.request)
        val alternate=f.raw(other);files[f.storage(other)]=alternate;files[EditorRecovery.store(f.owner(e),f.menu)]=OperationSnagDrafts.retain(queue,f.request,f.identity(e).sourceId)
        val conflict=OperationSnagLegacyOriginals.retainedScope(f.owner(e),f.menu,f.identity(e).recordId,::load);assertEquals(setOf(f.identity(e).projectId,f.request),conflict.projects);assertNull(OperationSnagLegacyOriginals.retainedProof(f.owner(e),f.menu,f.identity(e).projectId,f.identity(e).recordId,::load))
    }
    @Test fun expiredReadAuthorityCannotBecomeALegacyScopeGrant() {
        val e=f.preparation();val header=f.header(e);assertFalse(OperationSnagSources.readable(header,f.owner(e),f.identity(e).projectId,f.now+OfflineGrant.DAY));header.getJSONObject("operationSnagAccess").put("view",false).put("submit",false);assertFalse(OperationSnagSources.readable(header,f.owner(e),f.identity(e).projectId,f.now))
        val fake=JSONObject().put("kind","record").put("key",f.claim).put("state","draft").put("input",JSONObject().put("section","operations").put("projectId",f.identity(e).projectId).put("values",JSONObject().put("action","snag_assign").put("input",JSONObject().put("id",f.request).put("version",1).put("assigned_to",f.ids.getString("actor")))))
        assertFalse(OperationSnagLegacyOriginals.matches(fake,f.header(e),f.identity(e).projectId))
    }
    @Test fun contradictoryCurrentAndRetainedScopeOrExpiredReadNeverExposeTheLegacyInput() {
        val e=f.preparation("snag_in_progress");val row=row(e);val project=f.identity(e).projectId;val owner=f.owner(e);val header=f.header(e)
        val same=OperationSnagLegacyOriginals.RetainedScope(setOf(project),mapOf(f.storage(e) to "e".repeat(64)))
        assertEquals(same.expected,OperationSnagLegacyOriginals.scopedProof(owner,row,header,project,same,f.now))
        assertThrows(Exception::class.java) {OperationSnagLegacyOriginals.scopedProof(owner,row,header,project,same.copy(projects=setOf(f.request)),f.now)}
        assertThrows(Exception::class.java) {OperationSnagLegacyOriginals.scopedProof(owner,row,header,project,same,f.now+OfflineGrant.DAY)}
        val revoked=f.copy(header);revoked.getJSONObject("operationSnagAccess").put("view",false).put("submit",false)
        assertThrows(Exception::class.java) {OperationSnagLegacyOriginals.scopedProof(owner,row,revoked,project,same,f.now)}
        assertThrows(Exception::class.java) {OperationSnagLegacyOriginals.scopedProof(f.claim+":"+owner.substringAfter(':'),row,header,project,same,f.now)}
        val unavailable=f.copy(e.getJSONObject("context")).put("creation",JSONObject.NULL).put("assignmentContext",JSONObject.NULL).put("records",JSONArray()).put("choices",OperationSnagSources.emptyChoices()).put("reason","The complete record list is unavailable.");unavailable.getJSONObject("access").put("complete",false).put("submit",false)
        val incomplete=f.header(e,unavailable)
        assertEquals(same.expected,OperationSnagLegacyOriginals.scopedProof(owner,row,incomplete,project,same,f.now))
        assertNull(OperationSnagLegacyOriginals.scopedProof(owner,row,incomplete,project,same.copy(projects=emptySet()),f.now))
    }
}
