package com.propulse.businessos.hybrid

import android.app.Application
import android.util.AtomicFile
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ModuleRecordsTest {
    private val id="editor:user:company:menu:module:leads"
    private fun version(i:Int)=LocalWork.digest("server:$i")
    private fun batch(order:JSONArray)=JSONObject().put("path",JSONArray(listOf("props","rows"))).put("order",order)
    private fun row(i:Int)=JSONObject().put("id",i.toString()).put("name","Lead $i").put("priority","normal")
    private fun document(size:Int)=JSONObject().put("mobileScope","user:company").put("version",version(0))
        .put("verified",100L).put("leaseMs",1000L)
        .put("options",JSONObject().put("module","leads").put("props",JSONObject().put("directoryComplete",true)
            .put("rows",JSONArray((0 until size).map { row(it) }))))
        .put("batches",JSONArray().put(batch(JSONArray((0 until size).map { version(it+1) }))))
    private fun delta(size:Int):JSONObject {
        val changed=version(size+10)
        return JSONObject().put("mobileScope","user:company").put("version",version(size+20))
            .put("options",JSONObject().put("module","leads").put("props",JSONObject().put("directoryComplete",true).put("rows",JSONArray())))
            .put("batches",JSONArray().put(batch(JSONArray((1 until size).reversed().map { if(it==7)changed else it }))))
            .put("changes",JSONObject().put(changed,row(7).put("name","Updated client").put("priority","high")))
            .put("removed",JSONArray(listOf(0,7)))
    }

    @Test fun aSingleEditReordersAndDeletesWithoutReadingUnchangedBusinessRows() {
        val (envelope,rows)=RecordStore.split(id,document(5000))
        var reads=0
        val plan=requireNotNull(ModuleRecords.apply(id,envelope,delta(5000)) { reads++;rows.getValue(it) })
        // The large server inventory stays in the encrypted manifest. There is
        // no need to fetch even one unchanged lead body.
        assertEquals(0,reads)
        assertEquals(1,plan.writes.size)
        assertEquals(4999,plan.retained.size)
        val available=rows+plan.writes
        val restored=RecordStore.join(plan.envelope,0,Int.MAX_VALUE,{available.getValue(it)})
        val result=restored.getJSONObject("options").getJSONObject("props").getJSONArray("rows")
        assertEquals(4999,result.length())
        assertEquals("4999",result.getJSONObject(0).getString("id"))
        assertEquals("Updated client",result.getJSONObject(4992).getString("name"))
        assertEquals("1",result.getJSONObject(4998).getString("id"))
        assertEquals(version(5010),restored.getJSONArray("batches").getJSONObject(0).getJSONArray("order").getString(4992))
    }

    @Test fun updatedDirectoryIndexReadsOnlyTheNewMatchingRow() {
        val (envelope,rows)=RecordStore.split(id,document(100))
        val plan=requireNotNull(ModuleRecords.apply(id,envelope,delta(100)) { rows.getValue(it) })
        val query=DirectoryQuery("leads",android.net.Uri.parse("https://example.org/dashboard/crm/leads?priority=high"))
        var reads=0
        val available=rows+plan.writes
        val props=RecordStore.join(plan.envelope,0,Int.MAX_VALUE,{reads++;available.getValue(it)},query)
            .getJSONObject("options").getJSONObject("props")
        assertTrue(query.leads(props))
        assertEquals(1,reads)
        assertEquals("Updated client",props.getJSONArray("rows").getJSONObject(0).getString("name"))
    }

    @Test fun malformedOrCrossWorkspaceUpdatesCannotReuseAnyPriorRows() {
        val (envelope,rows)=RecordStore.split(id,document(100))
        fun reject(next:JSONObject) {
            assertThrows(Exception::class.java) { ModuleRecords.apply(id,envelope,next) { rows.getValue(it) } }
        }
        reject(delta(100).put("mobileScope","other:company"))
        reject(delta(100).apply {getJSONObject("options").put("module","projects")})
        reject(delta(100).put("removed",JSONArray(listOf(0,0))))
        reject(delta(100).apply {getJSONArray("batches").getJSONObject(0).getJSONArray("order").put(0,100)})
        reject(delta(100).apply {
            getJSONObject("options").getJSONObject("props").put("other",JSONArray())
            getJSONArray("batches").getJSONObject(0).put("path",JSONArray(listOf("props","other")))
        })
        assertEquals(100,RecordStore.join(envelope,0,Int.MAX_VALUE,{rows.getValue(it)})
            .getJSONObject("options").getJSONObject("props").getJSONArray("rows").length())
    }

    @Test fun retainedMilestonesUpgradeOldMembershipIndexesOnceWithoutRewritingBodies() {
        retainedOperationIndexUpgrade(OperationWorkspaces.ACTION)
    }
    @Test fun retainedTasksUpgradeOldMembershipIndexesOnceWithoutRewritingBodies() {
        retainedOperationIndexUpgrade(OperationWorkspaces.NOTE)
    }
    private fun retainedOperationIndexUpgrade(action:String) {
        val type=OperationWorkspaces.definition(action)
        val module=type.entity
        val storage="editor:user:company:menu:module:$module"
        val project="11111111-1111-4111-8111-111111111111"
        val milestones=JSONArray((1..2).map {
            JSONObject().put("id","22222222-2222-4222-8222-22222222222$it").put("project_id",project)
                .put("version",it+1).put("status","in_progress").put("name","Milestone $it")
        })
        fun ordering(order:JSONArray)=JSONArray().put(JSONObject().put("path",JSONArray(listOf("props","records"))).put("order",order))
        fun options(records:JSONArray)=JSONObject().put("module",module).put("props",JSONObject()
            .put("entity",module).put("directoryComplete",true).put("actions",JSONObject().put(type.flag,true)).put("records",records))
        val original=JSONObject().put("mobileScope","user:company").put("version",version(20)).put("verified",100L).put("leaseMs",1000L)
            .put("options",options(milestones)).put("batches",ordering(JSONArray(listOf(version(21),version(22)))))
        val (envelope,bodies)=RecordStore.split(storage,original)
        val groups=envelope.getJSONArray("groups")
        val group=(0 until groups.length()).map {groups.getJSONObject(it)}.single {
            it.getJSONArray("path").toString()==JSONArray(listOf("options","props","records")).toString()
        }
        val business=(0 until group.getJSONArray("order").length()).map {group.getJSONArray("order").getString(it)}.toSet()
        val directory=group.getJSONArray("directory")
        for(i in 0 until directory.length()) {
            directory.getJSONObject(i).remove("version")
            directory.getJSONObject(i).remove("status")
        }
        fun next(stamp:Int)=JSONObject().put("mobileScope","user:company").put("version",version(stamp)).put("options",options(JSONArray()))
            .put("batches",ordering(JSONArray(listOf(0,1)))).put("changes",JSONObject()).put("removed",JSONArray())
        var reads=0
        val upgraded=requireNotNull(ModuleRecords.apply(storage,envelope,next(23)){if(it in business)reads++;bodies.getValue(it)})
        assertEquals(2,reads)
        assertTrue(upgraded.writes.keys.intersect(business).isEmpty())
        assertTrue(upgraded.retained.containsAll(business))
        val members=RecordStore.moduleHeader(upgraded.envelope,false){error("Typed membership must not read a body")}.getJSONArray("operationMembers")
        assertEquals(2,members.length())
        assertEquals(2,members.getJSONObject(0).getInt("version"))
        assertEquals("in_progress",members.getJSONObject(1).getString("status"))
        val available=bodies+upgraded.writes
        val second=requireNotNull(ModuleRecords.apply(storage,upgraded.envelope,next(24)){
            check(it !in business) {"A current index must reuse its sealed metadata"};available.getValue(it)
        })
        assertTrue(second.writes.keys.intersect(business).isEmpty())
        assertTrue(second.retained.containsAll(business))
    }

    @Test fun inlineLegacyAndOversizedRecordsKeepTheExistingMigrationPath() {
        assertNull(ModuleRecords.apply(id,document(100),delta(100)){error("No indexed read")})
        val original=document(100)
        original.getJSONObject("options").getJSONObject("props").getJSONArray("rows").getJSONObject(0).put("notes","x".repeat(270000))
        val (envelope,rows)=RecordStore.split(id,original)
        assertNull(ModuleRecords.apply(id,envelope,delta(100)){rows.getValue(it)})
        val (indexed,bodies)=RecordStore.split(id,document(100))
        val next=delta(100)
        next.getJSONObject("changes").getJSONObject(version(110)).put("notes","x".repeat(270000))
        assertNull(ModuleRecords.apply(id,indexed,next){bodies.getValue(it)})
    }

    @Test fun updateCommitsManifestAndOnlyNewBodiesAndRejectsStaleWriters() {
        val app=RuntimeEnvironment.getApplication()
        val legacy=AtomicFile(File(app.noBackupFilesDir,"module-delta.legacy"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"module-delta.sqlite")).use { db ->
            db.saveJson(id,legacy,document(1000)){_,bytes->bytes}
            val expected=db.header(id,legacy,false){_,bytes->bytes}
            var reads=0
            var writes=0
            assertEquals(true,db.applyModule(id,legacy,expected,delta(1000),200L,7000L,{true},
                {_,bytes->reads++;bytes},{_,bytes->writes++;bytes}))
            // One manifest and one saved server inventory; one new body, one
            // replacement inventory and the manifest are the only writes.
            assertEquals(2,reads)
            assertEquals(3,writes)
            assertEquals(false,db.applyModule(id,legacy,expected,delta(1000),300L,7000L,{true},
                {_,bytes->bytes},{_,_->error("Stale writer encrypted data")}))
            val after=db.readJson(id,legacy,0,Int.MAX_VALUE){_,bytes->bytes}
            assertEquals(200L,after.getLong("verified"))
            assertEquals(999,after.getJSONObject("options").getJSONObject("props").getJSONArray("rows").length())
        }
    }

    @Test fun failedWritesAndAccessChangesRollBackTheWholeDelta() {
        val app=RuntimeEnvironment.getApplication()
        val legacy=AtomicFile(File(app.noBackupFilesDir,"module-rollback.legacy"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"module-rollback.sqlite")).use { db ->
            db.saveJson(id,legacy,document(100)){_,bytes->bytes}
            val expected=db.header(id,legacy,false){_,bytes->bytes}
            assertThrows(android.database.sqlite.SQLiteFullException::class.java) {
                db.applyModule(id,legacy,expected,delta(100),200L,7000L,{true},{_,bytes->bytes},
                    {key,bytes->if(key.contains(":item:"))throw android.database.sqlite.SQLiteFullException("test disk full") else bytes})
            }
            var checks=0
            assertThrows(IllegalStateException::class.java) {
                db.applyModule(id,legacy,expected,delta(100),200L,7000L,{++checks<4},{_,bytes->bytes},{_,bytes->bytes})
            }
            val after=db.readJson(id,legacy,0,Int.MAX_VALUE){_,bytes->bytes}
            assertEquals(version(0),after.getString("version"))
            assertEquals(100,after.getJSONObject("options").getJSONObject("props").getJSONArray("rows").length())
        }
    }

    @Test fun completelyDeletedCollectionsRemainEmptyAndCanBeRepopulated() {
        val app=RuntimeEnvironment.getApplication()
        val legacy=AtomicFile(File(app.noBackupFilesDir,"module-empty.legacy"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"module-empty.sqlite")).use { db ->
            db.saveJson(id,legacy,document(100)){_,bytes->bytes}
            val empty=document(0).put("version",version(200)).put("batches",JSONArray())
                .put("changes",JSONObject()).put("removed",JSONArray((0 until 100).toList()))
            assertEquals(true,db.applyModule(id,legacy,db.header(id,legacy,false){_,bytes->bytes},empty,
                200L,7000L,{true},{_,bytes->bytes},{_,bytes->bytes}))
            val cleared=db.readJson(id,legacy,0,Int.MAX_VALUE){_,bytes->bytes}
            assertEquals(0,cleared.getJSONObject("options").getJSONObject("props").getJSONArray("rows").length())
            db.readableDatabase.rawQuery("SELECT count(*) FROM item_versions",emptyArray()).use {
                assertTrue(it.moveToFirst())
                assertEquals(0,it.getInt(0))
            }
            val added=version(301)
            val next=document(0).put("version",version(300))
                .put("batches",JSONArray().put(batch(JSONArray().put(added))))
                .put("changes",JSONObject().put(added,row(101).put("priority","high")))
                .put("removed",JSONArray())
            assertEquals(true,db.applyModule(id,legacy,db.header(id,legacy,false){_,bytes->bytes},next,
                300L,7000L,{true},{_,bytes->bytes},{_,bytes->bytes}))
            val restored=db.readJson(id,legacy,0,Int.MAX_VALUE){_,bytes->bytes}
            val list=restored.getJSONObject("options").getJSONObject("props").getJSONArray("rows")
            assertEquals(1,list.length())
            assertEquals("101",list.getJSONObject(0).getString("id"))
            assertEquals(added,restored.getJSONArray("batches").getJSONObject(0).getJSONArray("order").getString(0))
        }
    }

    @Test fun missingRetainedRowsRejectTheUpdateWithoutReplacingTheManifest() {
        val app=RuntimeEnvironment.getApplication()
        val legacy=AtomicFile(File(app.noBackupFilesDir,"module-missing.legacy"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"module-missing.sqlite")).use { db ->
            db.saveJson(id,legacy,document(100)){_,bytes->bytes}
            val expected=db.header(id,legacy,false){_,bytes->bytes}
            val before=requireNotNull(db.read(id,legacy){it})
            val missing=LocalWork.digest(id+"\u0000"+row(42).toString())
            assertEquals(1,db.writableDatabase.delete("item_versions","revision=?",arrayOf(missing)))
            assertThrows(IllegalStateException::class.java) {
                db.applyModule(id,legacy,expected,delta(100),200L,7000L,{true},{_,bytes->bytes},{_,bytes->bytes})
            }
            assertArrayEquals(before,db.read(id,legacy){it})
            assertEquals(version(0),db.header(id,legacy,false){_,bytes->bytes}.getString("version"))
            val changed=LocalWork.digest(id+"\u0000"+row(7).put("name","Updated client").put("priority","high").toString())
            db.readableDatabase.rawQuery("SELECT count(*) FROM item_versions WHERE revision=?",arrayOf(changed)).use {
                assertTrue(it.moveToFirst())
                assertEquals(0,it.getInt(0))
            }
        }
    }
}
