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
class ModuleFeedTest {
    private val project="11111111-1111-4111-8111-111111111111"
    private val name="project-workspaces:$project"
    private val owner="22222222-2222-4222-8222-222222222222:33333333-3333-4333-8333-333333333333"
    private val version="a".repeat(64)
    private val token="eyJ0IjoxfQ."+"b".repeat(43)
    private fun header()=JSONObject().put("mobileScope",owner).put("module",name).put("version",version).put("verified",100L).put("leaseMs",5000L).put("checkpoint",token)
    private fun response()=JSONObject().put("mobileScope",owner).put("version",version).put("checkpoint",token)
    private fun options()=JSONObject().put("module",name).put("props",JSONObject()).put("shell",JSONObject())

    @Test fun opaqueCheckpointIsBoundToTheStoredOwnerModuleAndVersion() {
        val body=JSONObject().put("probe",true);val before=body.toString()
        assertEquals(token,ModuleFeed.request(body,header(),owner,name,version).getString("checkpoint"))
        assertEquals(before,body.toString())
        for(prior in listOf(header().put("mobileScope","other"),header().put("module","projects"),header().put("version","c".repeat(64)),JSONObject()))
            assertFalse(ModuleFeed.request(body,prior,owner,name,version).has("checkpoint"))
        assertFalse(ModuleFeed.request(body,header(),owner,"projects",version).has("checkpoint"))
        assertFalse(ModuleFeed.request(body,header(),owner,name,"").has("checkpoint"))
    }
    @Test fun malformedOrOversizedCheckpointCannotReachStorage() {
        for(value in listOf<Any>("",true,3,JSONObject.NULL,"x".repeat(4097),"é".repeat(2049)))
            assertThrows(IllegalArgumentException::class.java){ModuleFeed.checkpoint(JSONObject().put("checkpoint",value))}
        assertNull(ModuleFeed.checkpoint(JSONObject()))
        assertEquals("x".repeat(4096),ModuleFeed.checkpoint(JSONObject().put("checkpoint","x".repeat(4096))))
    }
    @Test fun changedProbeCannotRenewTheProjectionOrCheckpoint() {
        for(extra in listOf(JSONObject().put("changed",true),JSONObject().put("blocks",JSONArray()),JSONObject().put("version","c".repeat(64)))) {
            val next=response();for(key in extra.keys())next.put(key,extra.get(key))
            assertThrows(IllegalArgumentException::class.java){ModuleFeed.validate(next,owner,name,version)}
        }
        ModuleFeed.validate(response(),owner,name,version)
        assertTrue(ModuleFeed.unchanged(response(),version))
    }
    @Test fun resetAlwaysRequiresACompleteSnapshotEvenAtTheSameContentVersion() {
        val full=response().put("feedReset",true).put("options",options())
        ModuleFeed.validate(full,owner,name,version);assertFalse(ModuleFeed.unchanged(full,version))
        for(field in listOf("batches","changes","removed"))assertThrows(IllegalArgumentException::class.java) {
            ModuleFeed.validate(JSONObject(full.toString()).put(field,JSONArray()),owner,name,version)
        }
        assertThrows(IllegalArgumentException::class.java){ModuleFeed.validate(response().put("feedReset",true),owner,name,version)}
        assertThrows(IllegalArgumentException::class.java){ModuleFeed.validate(response().put("feedReset",false).put("options",options()),owner,name,version)}
    }
    @Test fun aForeignSnapshotCannotAdvanceTheCheckpoint() {
        assertThrows(IllegalArgumentException::class.java){ModuleFeed.validate(response().put("mobileScope","other"),owner,name,version)}
        assertThrows(IllegalArgumentException::class.java){ModuleFeed.validate(response().put("options",options().put("module","projects")),owner,name,version)}
        assertThrows(IllegalArgumentException::class.java){ModuleFeed.validate(response(),owner,"projects",version)}
    }
    @Test fun retirementNeedsTheExactPreviouslyBoundProjectAndNoLeaseOrData() {
        val retired=JSONObject().put("mobileScope",owner).put("module",name).put("retired",true)
        assertTrue(ModuleFeed.retired(retired,header(),owner,name));assertFalse(ModuleFeed.retired(response(),header(),owner,name))
        for(field in listOf("version","options","checkpoint","offlineSeconds","changed"))assertThrows(IllegalArgumentException::class.java) {
            ModuleFeed.retired(JSONObject(retired.toString()).put(field,"unexpected"),header(),owner,name)
        }
        for(prior in listOf(JSONObject(),header().put("module","projects"),header().put("mobileScope","other"),header().also {it.remove("checkpoint")}))
            assertThrows(IllegalArgumentException::class.java){ModuleFeed.retired(retired,prior,owner,name)}
        assertThrows(IllegalArgumentException::class.java){ModuleFeed.retired(JSONObject(retired.toString()).put("retired",false),header(),owner,name)}
    }
    @Test fun legacySuccessfulResponseDropsTheOlderCheckpoint() {
        val stored=header();ModuleFeed.acceptCheckpoint(stored,JSONObject());assertFalse(stored.has("checkpoint"))
        ModuleFeed.acceptCheckpoint(stored,response());assertEquals(token,stored.getString("checkpoint"))
        val before=stored.toString();assertThrows(IllegalArgumentException::class.java){ModuleFeed.acceptCheckpoint(stored,JSONObject().put("checkpoint",false))}
        assertEquals(before,stored.toString())
    }
    @Test fun compareAndSwapIncludesCheckpointAndLeaseAtAnEqualVersionAndTimestamp() {
        assertTrue(ModuleFeed.same(header(),header()))
        for(field in listOf("version","mobileScope","module","verified","leaseMs","checkpoint"))
            assertFalse(field,ModuleFeed.same(header(),header().put(field,"changed")))
        assertTrue(ModuleFeed.same(JSONObject(),JSONObject()))
    }
    @Test fun headerReadsCheckpointWithoutOpeningBusinessRecords() {
        val value=response().put("options",options().put("props",JSONObject().put("rows",JSONArray((1..40).map {JSONObject().put("id",it)}))))
        val (envelope,_)=RecordStore.split("editor:$owner:menu:module:$name",value)
        val found=RecordStore.moduleHeader(envelope,false){error("Checkpoint metadata must not read business bodies")}
        assertEquals(token,found.getString("checkpoint"));assertEquals(name,found.getString("module"))
        for(invalid in listOf<Any>(true,JSONObject.NULL,"x".repeat(4097))) {
            val raw=JSONObject(value.toString()).put("checkpoint",invalid)
            val (broken,_)=RecordStore.split("editor:$owner:menu:module:$name",raw)
            assertThrows(IllegalArgumentException::class.java){RecordStore.moduleHeader(broken,false){error("No business-body read")}}
        }
    }
    @Test fun legacyInlineDeltaCannotReuseARecordFromAnotherCollection() {
        val prior=JSONObject().put("mobileScope",owner).put("options",options().put("props",JSONObject().put("first",JSONArray().put(JSONObject().put("id",1)))))
            .put("batches",JSONArray().put(JSONObject().put("path",JSONArray(listOf("props","first"))).put("order",JSONArray().put(version))))
        val next=JSONObject().put("mobileScope",owner).put("options",options().put("props",JSONObject().put("second",JSONArray())))
            .put("batches",JSONArray().put(JSONObject().put("path",JSONArray(listOf("props","second"))).put("order",JSONArray().put(0))))
            .put("changes",JSONObject()).put("removed",JSONArray())
        assertThrows(IllegalArgumentException::class.java){ModuleChanges.apply(prior,next)}
        assertEquals(1,prior.getJSONObject("options").getJSONObject("props").getJSONArray("first").length())
    }
}
