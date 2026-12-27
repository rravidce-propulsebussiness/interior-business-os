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
class OperationCreationTest {
    private val project="11111111-1111-4111-8111-111111111111"
    private val key="22222222-2222-4222-8222-222222222222"
    private val remote="33333333-3333-4333-8333-333333333333"
    private val claim="44444444-4444-4444-8444-444444444444"
    private val action="inspection_create"
    private fun row()=JSONObject().put("kind","record").put("key",key).put("state","pending")
        .put("input",JSONObject().put("section","operation_create").put("projectId",project)
            .put("values",JSONObject().put("action",action).put("input",JSONObject()
                .put("project_id",project).put("title","Prepare site"))))
    private fun retained(value:JSONObject=row())=value.put("operationCreation",EditorRecovery.fingerprint(JSONObject().put("key",value.getString("key")).put("input",value.getJSONObject("input"))))
    private fun rows(vararg items:JSONObject)=JSONArray(items.toList())
    private fun result()=JSONObject().put("ok",true).put("action",action).put("projectId",project)
        .put("entity","project_inspections").put("id",remote)

    @Test fun routeUsesOnlyKnownCreationAndOneProject() {
        val path="https://example.test/dashboard/operations/command/$action?project=$project"
        assertEquals(OperationInspectionSources.module(project),ModuleRuntime.module(Uri.parse(path),true))
        for(suffix in listOf("&project=$project","&id=$remote","#other"))
            assertNull(OperationCreation.route(Uri.parse(path+suffix)))
        assertNull(OperationCreation.route(Uri.parse(path.replace(action,"handover_approve"))))
    }

    @Test fun nativeAdmissionRequiresCurrentActionGrantAndImmutableInput() {
        val original=row()
        assertFalse(DocumentSync.ready(original))
        val header=JSONObject().put("creationAccess",JSONObject().put(project,JSONArray(listOf(action))))
        assertTrue(OperationCreation.allowed(header,original))
        assertFalse(OperationCreation.allowed(JSONObject(),original))
        assertThrows(IllegalArgumentException::class.java) {
            OperationCreation.admit(rows(),rows(original),true){false}
        }
        assertThrows(IllegalArgumentException::class.java) {OperationCreation.admit(rows(),rows(original),true){OperationCreation.allowed(header,it)}}
        retained(original);assertTrue(OperationCreation.original(original));OperationCreation.admit(rows(original),rows(original),true){true}
        assertFalse(DocumentSync.ready(original))
        val sending=JSONObject(original.toString()).put("state","sending").put("claim",claim)
        assertFalse(OperationCreation.dispatchable(sending,claim))
        assertFalse(OperationCreation.dispatchable(sending,remote))
        assertThrows(IllegalArgumentException::class.java) {
            OperationCreation.admit(rows(sending),rows(),true){true}
        }
        val altered=JSONObject(sending.toString())
        altered.getJSONObject("input").getJSONObject("values").getJSONObject("input").put("title","Changed")
        assertFalse(OperationCreation.dispatchable(altered,claim))
    }

    @Test fun retainedLegacyInspectionsKeepDistinctOriginalsWithoutGenericReplay() {
        val first=retained()
        val second=row().put("key",remote)
        second.getJSONObject("input").getJSONObject("values").getJSONObject("input").put("title","Order materials")
        assertThrows(IllegalArgumentException::class.java) {OperationCreation.admit(rows(first),rows(first,second),true){true}}
        retained(second);OperationCreation.admit(rows(first,second),rows(first,second),true){true}
        assertNull(DocumentSync.next(rows(first,second)))
        first.put("state","review")
        assertNull(DocumentSync.next(rows(first,second)))
        first.put("state","done")
        assertNull(DocumentSync.next(rows(first,second)));assertTrue(OperationCreation.original(first));assertTrue(OperationCreation.original(second))
    }

    @Test fun legacyAcknowledgmentRemainsStoredEvidenceWithoutTypedReceiptOrReplay() {
        val original=retained()
        val sending=JSONObject(original.toString()).put("state","sending").put("claim",claim)
        val uncertain=JSONObject(sending.toString())
        assertThrows(IllegalArgumentException::class.java) {DocumentSync.resolve(uncertain,result())}
        OperationCreation.resolve(uncertain,result().put("entity","handover_records"))
        assertEquals("review",uncertain.getString("state"))
        assertFalse(DocumentSync.ready(uncertain))
        val duplicate=row().put("key",remote)
        assertThrows(IllegalArgumentException::class.java) {
            OperationCreation.admit(rows(uncertain),rows(uncertain,duplicate),true){true}
        }
        OperationCreation.resolve(sending,result());assertFalse(OperationInspectionDrafts.receiptReady(sending));assertFalse(OperationInspectionCommands.receiptEnvelope("$project:$project",sending.getJSONObject("input"),key,result()))
        assertEquals("done",sending.getString("state"))
        assertEquals(remote,sending.getString("remote"))
        assertEquals(original.getJSONObject("input").toString(),sending.getJSONObject("input").toString())
    }

    @Test fun structureCreationUsesItsScopedRetainedWorkspaceAndProtectsEarlierGenericOriginals() {
        for(operation in OperationStructureSources.saves) {
            val original=row();original.getJSONObject("input").getJSONObject("values").put("action",operation)
            original.put("operationCreation",EditorRecovery.fingerprint(JSONObject().put("key",key).put("input",original.getJSONObject("input"))))
            assertTrue(OperationCreation.original(original));assertFalse(OperationCreation.ready(original));assertFalse(DocumentSync.ready(original))
            val sending=JSONObject(original.toString()).put("state","sending").put("claim",claim)
            assertFalse(OperationCreation.dispatchable(sending,claim))
            OperationCreation.admit(rows(original),rows(original),true){true}
            val new=row().put("key",remote);new.getJSONObject("input").getJSONObject("values").put("action",operation)
            assertThrows(IllegalArgumentException::class.java) {OperationCreation.admit(rows(),rows(new),true){true}}
            assertEquals(OperationStructureSources.module(OperationStructureSources.entity(operation),project),ModuleRuntime.module(Uri.parse("/dashboard/operations/command/$operation?project=$project"),true))
        }
    }
}
