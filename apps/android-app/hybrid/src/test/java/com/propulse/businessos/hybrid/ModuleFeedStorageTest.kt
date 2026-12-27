package com.propulse.businessos.hybrid

import android.app.Application
import android.database.sqlite.SQLiteFullException
import android.util.AtomicFile
import java.io.File
import java.util.UUID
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
class ModuleFeedStorageTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val project="33333333-3333-4333-8333-333333333333"
    private val name="project-workspaces:$project"
    private val source="editor:$owner:${"a".repeat(64)}:quotation-options:module:$name"
    private val draft="editor:$owner:${"a".repeat(64)}:project-daily-report:$project"
    private fun version(i:Int)=LocalWork.digest("feed-server:$i")
    private fun row(i:Int,label:String="Original $i")=JSONObject().put("id",i.toString()).put("name",label).put("raw","Independent body $i")
    private fun batch(order:JSONArray)=JSONObject().put("path",JSONArray(listOf("props","rows"))).put("order",order)
    private fun document(checkpoint:String="original-checkpoint",write:Boolean=true,size:Int=6,revision:Int=0)=JSONObject()
        .put("mobileScope",owner).put("version",version(revision)).put("verified",100L).put("leaseMs",5000L).put("checkpoint",checkpoint)
        .put("options",JSONObject().put("module",name).put("shell",JSONObject()).put("props",JSONObject()
            .put("access",JSONObject().put("projectId",project).put("organizationId",owner.substringAfter(':'))
                .put("stageField",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",write).put("upload",write)))
            .put("rows",JSONArray((0 until size).map {row(it)}))))
        .put("batches",JSONArray().put(batch(JSONArray((0 until size).map {version(it+1)}))))
    private fun delta()=document("delta-checkpoint",false,0,100).put("batches",JSONArray().put(batch(JSONArray().put(0).put(1).put(version(90)).put(3).put(4).put(5))))
        .put("changes",JSONObject().put(version(90),row(2,"Changed exactly once"))).put("removed",JSONArray().put(2))
    private fun fixture(name:String,run:(WorkspaceDb,(String)->AtomicFile)->Unit) {
        val app=RuntimeEnvironment.getApplication();val folder=File(app.noBackupFilesDir,"feed-$name-${UUID.randomUUID()}").apply {mkdirs()}
        fun legacy(key:String)=AtomicFile(File(folder,LocalWork.digest(key)+".legacy"))
        WorkspaceDb(app,File(folder,"workspace.sqlite")).use {db->run(db,::legacy)}
    }
    private fun bodies(db:WorkspaceDb):Map<String,String> {
        val result=linkedMapOf<String,String>()
        db.readableDatabase.rawQuery("SELECT revision,payload FROM item_versions WHERE family=0 AND parent=? ORDER BY revision",arrayOf(LocalWork.digest(source))).use {
            while(it.moveToNext())result[it.getString(0)]=LocalWork.digest(it.getBlob(1))
        }
        return result
    }
    private fun saved(db:WorkspaceDb,legacy:(String)->AtomicFile)=db.readJson(source,legacy(source),0,Int.MAX_VALUE){_,bytes->bytes}
    private fun header(db:WorkspaceDb,legacy:(String)->AtomicFile)=db.header(source,legacy(source),false){_,bytes->bytes}
    private fun seed(db:WorkspaceDb,legacy:(String)->AtomicFile) {
        db.saveJson(source,legacy(source),document()){_,bytes->bytes}
        db.saveJson(draft,legacy(draft),JSONObject().put("raw","Unfinished independent report").put("pending",true)){_,bytes->bytes}
    }
    @Test fun fullResetRollsBackCheckpointAuthorityAndRowsOnSealFailureOrRevocation()=fixture("reset") {db,legacy->
        seed(db,legacy);val before=saved(db,legacy).toString();val beforeRows=bodies(db);val expected=header(db,legacy)
        val independent=db.editorSnapshot(draft,legacy(draft)){_,bytes->bytes}.stamp
        val reset=document("reset-checkpoint",false,9,200).put("feedReset",true).apply {remove("batches")}
        ModuleFeed.validate(reset,owner,name,expected.getString("version"))
        var encryptedRows=0
        assertThrows(SQLiteFullException::class.java) {
            db.saveModule(source,legacy(source),expected,reset,300L,9000L,{true},{_,bytes->bytes}) {key,bytes->
                if(key.contains(":item:") && ++encryptedRows==2)throw SQLiteFullException("Synthetic disk full after a new row")
                bytes
            }
        }
        assertTrue(encryptedRows>=2);assertEquals(before,saved(db,legacy).toString());assertEquals(beforeRows,bodies(db))
        assertFalse(db.saveModule(source,legacy(source),expected,reset,300L,9000L,{false},{_,_->error("Revoked read")},{_,_->error("Revoked write")}))
        for(stop in listOf(2,3,4)) {
            var checks=0
            if(stop==2)assertFalse(db.saveModule(source,legacy(source),expected,reset,300L,9000L,{++checks<stop},{_,bytes->bytes},{_,bytes->bytes}))
            else assertThrows(IllegalStateException::class.java){db.saveModule(source,legacy(source),expected,reset,300L,9000L,{++checks<stop},{_,bytes->bytes},{_,bytes->bytes})}
            assertEquals(before,saved(db,legacy).toString());assertEquals(beforeRows,bodies(db));assertEquals(independent,db.editorSnapshot(draft,legacy(draft)){_,bytes->bytes}.stamp)
        }
        assertTrue(db.saveModule(source,legacy(source),expected,reset,300L,9000L,{true},{_,bytes->bytes},{_,bytes->bytes}))
        val actual=saved(db,legacy);assertEquals("reset-checkpoint",actual.getString("checkpoint"));assertEquals(version(200),actual.getString("version"))
        assertEquals(300L,actual.getLong("verified"));assertFalse(actual.getJSONObject("options").getJSONObject("props").getJSONObject("access").getJSONObject("stageField").getBoolean("submit"))
        assertEquals(9,actual.getJSONObject("options").getJSONObject("props").getJSONArray("rows").length());assertEquals(independent,db.editorSnapshot(draft,legacy(draft)){_,bytes->bytes}.stamp)
    }
    @Test fun oneChangedRowDeltaCommitsItsCheckpointWithNoUnchangedBusinessReadsOrWrites()=fixture("delta") {db,legacy->
        seed(db,legacy);val before=saved(db,legacy).toString();val originalRows=bodies(db);val expected=header(db,legacy)
        val business=(0 until 6).map {source+":item:"+LocalWork.digest(source+"\u0000"+row(it).toString())}.toSet()
        val changed=source+":item:"+LocalWork.digest(source+"\u0000"+row(2,"Changed exactly once").toString())
        assertThrows(SQLiteFullException::class.java) {
            db.applyModule(source,legacy(source),expected,delta(),200L,8000L,{true},{key,bytes->check(key !in business);bytes}) {key,bytes->
                if(key==changed)throw SQLiteFullException("Synthetic changed body failure")
                bytes
            }
        }
        assertEquals(before,saved(db,legacy).toString());assertEquals(originalRows,bodies(db))
        var checks=0
        assertThrows(IllegalStateException::class.java){db.applyModule(source,legacy(source),expected,delta(),200L,8000L,{++checks<4},{_,bytes->bytes},{_,bytes->bytes})}
        assertEquals(before,saved(db,legacy).toString());assertEquals(originalRows,bodies(db))
        val opened=mutableListOf<String>();val sealed=mutableListOf<String>()
        assertEquals(true,db.applyModule(source,legacy(source),expected,delta(),200L,8000L,{true},{key,bytes->opened.add(key);bytes},{key,bytes->sealed.add(key);bytes}))
        assertTrue(opened.none {it in business});assertTrue(sealed.none {it in business});assertEquals(1,sealed.count {it==changed})
        assertEquals(2,opened.size);assertEquals(3,sealed.size)
        val actual=saved(db,legacy);assertEquals("delta-checkpoint",actual.getString("checkpoint"));assertEquals(200L,actual.getLong("verified"));assertEquals(8000L,actual.getLong("leaseMs"))
        assertFalse(actual.getJSONObject("options").getJSONObject("props").getJSONObject("access").getJSONObject("stageField").getBoolean("submit"))
        assertEquals("Changed exactly once",actual.getJSONObject("options").getJSONObject("props").getJSONArray("rows").getJSONObject(2).getString("name"))
        assertEquals(false,db.applyModule(source,legacy(source),expected,delta(),300L,9000L,{true},{_,bytes->bytes},{_,_->error("A stale writer encrypted data")}))
        assertEquals("Unfinished independent report",db.editorSnapshot(draft,legacy(draft)){_,bytes->bytes}.value.getString("raw"))
    }
    @Test fun equalVersionRenewalPinsCheckpointAndLeaseWithoutReadingBodiesAndDropsLegacyToken()=fixture("renew") {db,legacy->
        seed(db,legacy);val before=saved(db,legacy).toString();val rows=bodies(db);val expected=header(db,legacy)
        val next=JSONObject().put("checkpoint","renewed-checkpoint")
        assertFalse(db.renew(source,legacy(source),expected,100L,7000L,{_,_->error("Revoked read")},{_,_->error("Revoked write")},next,{false}))
        var checks=0
        assertThrows(IllegalStateException::class.java){db.renew(source,legacy(source),expected,100L,7000L,{_,bytes->bytes},{_,bytes->bytes},next,{++checks<3})}
        assertEquals(before,saved(db,legacy).toString());assertEquals(rows,bodies(db))
        val opened=mutableListOf<String>();val sealed=mutableListOf<String>()
        assertTrue(db.renew(source,legacy(source),expected,100L,7000L,{key,bytes->opened.add(key);bytes},{key,bytes->sealed.add(key);bytes},next,{true}))
        assertEquals(listOf(source),opened);assertEquals(listOf(source),sealed);assertEquals(rows,bodies(db))
        val updated=header(db,legacy);assertEquals(version(0),updated.getString("version"));assertEquals(100L,updated.getLong("verified"));assertEquals(7000L,updated.getLong("leaseMs"));assertEquals("renewed-checkpoint",updated.getString("checkpoint"))
        assertFalse(db.renew(source,legacy(source),expected,100L,7000L,{_,bytes->bytes},{_,_->error("Stale renewal write")},next,{true}))
        assertFalse(db.renew(source,legacy(source),JSONObject(updated.toString()).put("leaseMs",5000L),100L,8000L,{_,bytes->bytes},{_,_->error("Stale lease write")},next,{true}))
        assertTrue(db.renew(source,legacy(source),updated,200L,6000L,{key,bytes->check(key==source);bytes},{key,bytes->check(key==source);bytes},JSONObject(),{true}))
        assertFalse(header(db,legacy).has("checkpoint"));assertEquals(rows,bodies(db))
        val legacyHeader=header(db,legacy)
        assertTrue(db.renew(source,legacy(source),legacyHeader,200L,6000L,{_,bytes->bytes},{_,bytes->bytes},JSONObject().put("checkpoint","current-checkpoint"),{true}))
        assertEquals("current-checkpoint",header(db,legacy).getString("checkpoint"))
    }
    @Test fun retirementCannotDeleteANewerProjectionAndCommitsTombstoneBeforeLegacyCleanup()=fixture("retire") {db,legacy->
        seed(db,legacy);val old=header(db,legacy);val other=db.editorSnapshot(draft,legacy(draft)){_,bytes->bytes}.stamp
        assertTrue(db.renew(source,legacy(source),old,100L,5000L,{_,bytes->bytes},{_,bytes->bytes},JSONObject().put("checkpoint","newer-checkpoint"),{true}))
        val current=header(db,legacy);val before=saved(db,legacy).toString();val beforeRows=bodies(db)
        val ordinary=legacy(source);ordinary.finishWrite(ordinary.startWrite().also {it.write("Legacy original must not resurrect".toByteArray())})
        assertFalse(db.retireModule(source,ordinary,old,{true}){_,bytes->bytes});assertEquals(before,saved(db,legacy).toString());assertTrue(ordinary.baseFile.exists())
        assertFalse(db.retireModule(source,ordinary,current,{false}){_,_->error("Revoked read")})
        for(stop in listOf(2,3)) {
            var checks=0;assertThrows(IllegalStateException::class.java){db.retireModule(source,ordinary,current,{++checks<stop}){_,bytes->bytes}}
            assertEquals(before,saved(db,legacy).toString());assertEquals(beforeRows,bodies(db));assertTrue(ordinary.baseFile.exists())
        }
        var cleanup=0
        val interrupted=object:AtomicFile(ordinary.baseFile) {
            override fun delete() {
                cleanup++
                db.readableDatabase.rawQuery("SELECT part,length(payload) FROM documents WHERE bucket=0 AND token=?",arrayOf(LocalWork.digest(source))).use {
                    assertTrue(it.moveToFirst());assertEquals(-1,it.getInt(0));assertEquals(0,it.getInt(1));assertFalse(it.moveToNext())
                }
                assertEquals(0,bodies(db).size);assertEquals(other,db.editorSnapshot(draft,legacy(draft)){_,bytes->bytes}.stamp)
                throw SecurityException("Synthetic interruption after durable retirement")
            }
        }
        assertThrows(SecurityException::class.java){db.retireModule(source,interrupted,current,{true}){_,bytes->bytes}}
        assertEquals(1,cleanup);assertTrue(ordinary.baseFile.exists())
        assertEquals(0,db.header(source,ordinary,false){_,_->error("Retired legacy body was opened")}.length())
        assertEquals(0,db.readJson(source,ordinary,0,Int.MAX_VALUE){_,_->error("Retired legacy body was opened")}.length())
        assertFalse(db.retireModule(source,ordinary,current,{true}){_,_->error("Stale retirement opened legacy data")})
        val backup=File(ordinary.baseFile.path+".bak");backup.writeText("Another retained stale backup")
        assertEquals(0,db.readJson(source,ordinary,0,Int.MAX_VALUE){_,_->error("Backup resurrected after retirement")}.length())
        assertEquals(other,db.editorSnapshot(draft,legacy(draft)){_,bytes->bytes}.stamp)
    }
}
