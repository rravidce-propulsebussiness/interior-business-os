package com.propulse.businessos.hybrid

import android.app.Application
import android.database.sqlite.SQLiteDatabase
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
@Config(sdk=[34], application=Application::class)
class WorkspaceRecordsTest {
    private val app get()=RuntimeEnvironment.getApplication()

    @Test fun resultCommandsRequireTheExactSavedAppointmentAndCurrentPermission() {
        val id="11111111-1111-4111-8111-111111111111"
        val row=JSONObject().put("id",id).put("kind","visit").put("version",3).put("status","rescheduled")
        val rows=JSONArray().put(row)
        val props=JSONObject().put("scheduled",rows).put("canVisit",true).put("canFollowUp",true)
        val input=JSONObject().put("id",id).put("version",3).put("kind","visit").put("status","completed").put("outcome","Synthetic")
        fun valid()=PhoneForms.validResult("cmd_visit_result",id,input,props)
        assertTrue(valid())
        assertFalse(PhoneForms.validResult("cmd_followup_result",id,input,props))
        props.put("canVisit",false)
        assertFalse(valid())
        props.put("canVisit",true)
        input.put("version",2)
        assertFalse(valid())
        input.put("version",3).put("outcome","")
        assertFalse(valid())
        input.put("status","cancelled")
        assertTrue(valid())
        val change=JSONObject()
        val queue=JSONObject().put("mine:cmd_visit_result:$id",change)
        PhoneForms.markResults(rows,"other",queue)
        assertTrue(valid())
        PhoneForms.markResults(rows,"mine",queue)
        assertEquals("pending",row.getString("phoneState"))
        assertFalse(valid())
        change.put("error","unconfirmed")
        PhoneForms.markResults(rows,"mine",queue)
        assertEquals("review",row.getString("phoneState"))
        assertFalse(valid())
    }

    @Test fun purchaseRequestsUseBoundedFiltersAndRejectAmbiguousOrForgedTargets() {
        fun route(query:String)=ModuleRuntime.module(android.net.Uri.parse("https://example.org/dashboard/marketplace/orders?$query"),true)
        assertEquals("orders",route("q=Stone&status=accepted&page=4&order=11111111-1111-4111-8111-111111111111"))
        for(query in listOf("q=one&q=two","page=0","page=5","order=bad","status=posted","updated=1","scope=other","q="+"a".repeat(81)))
            assertNull(route(query))
    }

    @Test fun settingsOnlyAllowsBundledDetailRoutesWithTheIndexedBridge() {
        fun uri(tab:String)=android.net.Uri.parse("https://example.org/dashboard/settings?tab=$tab")
        for(tab in listOf(
            "documents","team","preferences","company","branding","invoice","payments",
            "branding#brand-identity","branding#quotation-template-settings","payments#company-payment-stages"
        )){
            assertEquals("settings",ModuleRuntime.module(uri(tab),true))
            assertNull(ModuleRuntime.module(uri(tab)))
        }
        for(tab in listOf(
            "unknown","company&tab=company","company#brand-identity","payments#brand-identity",
            "branding#company-payment-stages","team&tab=preferences","team#reset","documents&status=ok"
        ))
            assertNull(ModuleRuntime.module(uri(tab),true))
    }

    @Test fun savedGstDecryptsOnlySelectedDatesAndDoesNotServePartialPeriods() {
        val rows=JSONArray(listOf("2024-02-01","2024-02-29","2024-03-01").map { JSONObject().put("date",it) })
        val props=JSONObject().put("gstFrom","2024-03-01").put("gstTo","2024-03-18").put("gstSavedFrom","2024-02-01")
            .put("gstReports",JSONObject().put("sales",rows).put("purchases",rows))
        val data=JSONObject().put("options",JSONObject().put("module","gst").put("props",props))
        fun read(filter:String,count:Int){
            val (sealed,records)=RecordStore.split("editor:scope:menu:module:gst",data)
            val uri=android.net.Uri.parse("https://example.org/dashboard/finance?tab=gst$filter")
            assertEquals("gst",ModuleRuntime.module(uri,true))
            var loaded=0
            val result=RecordStore.join(sealed,0,Int.MAX_VALUE,{loaded++;records.getValue(it)},DirectoryQuery("gst",uri))
                .getJSONObject("options").getJSONObject("props").getJSONObject("gstReports")
            assertEquals(count*2,loaded)
            assertEquals(count,result.getJSONArray("sales").length())
            assertEquals(count,result.getJSONArray("purchases").length())
        }
        read("",1)
        read("&from=2024-02-01&to=2024-02-29",2)
        read("&from=2024-01-31&to=2024-03-18",0)
    }

    @Test fun leadCalendarAndActivityPagesUseCompanyDaysAndOnlyOpenSelectedRecords() {
        val now=java.time.Instant.parse("2026-11-30T19:00:00Z") // December 1 in India
        val base="https://example.org/dashboard/crm/leads?"
        val rows=JSONArray(listOf("2026-11-01","2026-11-29","2026-11-30","2026-12-01").mapIndexed { i,date ->
            JSONObject().put("id","lead$i").put("createdAt",date+"T12:00:00Z")
                .put("nextFollowUpAt",if(i==1)now.toString() else now.plusSeconds(1).toString())
        })
        val scheduled=JSONArray((1..29).map { i->
            JSONObject().put("id","activity$i").put("kind",if(i==29)"visit" else "followup")
                .put("meeting",i==28).put("date",when(i){
                    1 -> "2026-11-30T18:29:59Z"
                    in 2..27 -> "2026-11-30T18:30:00Z"
                    else -> "2026-12-01T18:30:00Z"
                })
        })
        fun read(filter:String,expected:Int):JSONObject {
            val uri=android.net.Uri.parse(base+filter)
            assertEquals("leads",ModuleRuntime.module(uri,true))
            val props=JSONObject().put("directoryComplete",true).put("rows",rows)
                .put("timeZone","Asia/Kolkata").put("scheduled",scheduled)
            val value=JSONObject().put("options",JSONObject().put("module","leads").put("props",props))
            val (sealed,records)=RecordStore.split("editor:scope:menu:module:leads",value)
            val query=DirectoryQuery("leads",uri,now)
            var loaded=0
            val result=RecordStore.join(sealed,0,Int.MAX_VALUE,{loaded++;records.getValue(it)},query)
                .getJSONObject("options").getJSONObject("props")
            assertTrue(query.leads(result))
            assertEquals(expected,loaded)
            return result
        }
        assertFalse(read("range=last_month",3).has("scheduled"))
        assertEquals(1,read("range=last_week",1).getInt("count"))
        assertEquals(1,read("range=this_month",1).getInt("count"))
        assertEquals(1,read("from=2026-11-29&until=2026-11-29&due=true",1).getInt("count"))
        val first=read("activity=followups&queue=today#lead-activities",25)
        assertEquals(26,first.getInt("activityTotal"))
        assertTrue(first.getString("activityNext").endsWith("page=2#lead-activities"))
        assertEquals(0,first.getJSONArray("rows").length())
        assertEquals("activity27",read("activity=followups&queue=today&page=2",1).getJSONArray("scheduled").getJSONObject(0).getString("id"))
        assertEquals(27,read("activity=followups&queue=overdue",25).getInt("activityTotal"))
        assertEquals(2,read("activity=visits&queue=upcoming",2).getInt("activityTotal"))
        for(filter in listOf("queue=today","activity=visits&q=test","activity=other","activity=visits#other",
            "until=2026-02-29","from=2026-01-02&until=2026-01-01","due=true&due=true"))
            assertNull(ModuleRuntime.module(android.net.Uri.parse(base+filter),true))
    }

    @Test fun indexedDirectoryDecryptsOnlyMatchedPageAndRejectsLegacyPartialReads() {
        val id="editor:scope:menu:module:leads"
        val props=JSONObject().put("directoryComplete",true).put("rows",JSONArray((1..1100).map {
            JSONObject().put("id",it.toString()).put("name","Lead $it").put("priority",if(it%2==0)"high" else "normal")
        }))
        val value=JSONObject().put("options",JSONObject().put("module","leads").put("props",props))
        val (sealed,records)=RecordStore.split(id,value)
        val uri=android.net.Uri.parse("https://example.org/dashboard/crm/leads?priority=high&page=22&q=Lead")
        assertEquals("leads",ModuleRuntime.module(uri,true))
        assertNull(ModuleRuntime.module(android.net.Uri.parse("$uri&page=1"),true))
        val query=DirectoryQuery("leads",uri)
        var loaded=0
        val result=RecordStore.join(sealed,0,Int.MAX_VALUE,{loaded++;records.getValue(it)},query)
            .getJSONObject("options").getJSONObject("props")
        assertTrue(query.leads(result))
        assertEquals(25,loaded)
        assertEquals(550,result.getInt("count"))
        assertEquals("1052",result.getJSONArray("rows").getJSONObject(0).getString("id"))
        assertTrue(result.isNull("nextHref"))
        assertTrue(result.getString("prevHref").contains("priority=high"))
        assertFalse(query.leads(JSONObject().put("rows",JSONArray())))
    }

    @Test fun cutlistIndexSelectsOneDocumentAndNoOtherProjectBodies() {
        val target="11111111-1111-4111-8111-111111111111"
        val projects=JSONArray().put(JSONObject().put("id",target).put("title","First"))
            .put(JSONObject().put("id","22222222-2222-4222-8222-222222222222").put("title","Other"))
        val props=JSONObject().put("projects",projects).put("canEdit",true).put("canCreate",true).put("org","company")
        val options=JSONObject().put("module","cutlist").put("props",props)
        val (sealed,records)=RecordStore.split("editor:scope:menu:module:cutlist",JSONObject().put("options",options))
        val header=RecordStore.moduleHeader(sealed,false){error("Index must not open documents")}
        assertTrue(header.getBoolean("cutlistEdit"))
        assertTrue(header.getBoolean("cutlistCreate"))
        assertEquals("company",header.getString("cutlistOrg"))
        assertEquals(2,header.getJSONArray("directoryIds").length())
        val query=DirectoryQuery("cutlist",android.net.Uri.parse("https://local.test/dashboard/execution/cutlist/$target/boards"))
        var loaded=0
        val rows=RecordStore.join(sealed,0,Int.MAX_VALUE,{loaded++;records.getValue(it)},query)
            .getJSONObject("options").getJSONObject("props").getJSONArray("projects")
        assertEquals(1,loaded)
        assertEquals(1,rows.length())
        assertEquals("First",rows.getJSONObject(0).getString("title"))
    }

    @Test fun aRegisterDetailDoesNotDecryptUnrelatedRecords() {
        val entity="project_tasks"
        val target="11111111-1111-4111-8111-111111111111"
        val project="33333333-3333-4333-8333-333333333333"
        val props=JSONObject().put("entity",entity).put("directoryComplete",true)
            .put("actions",JSONObject().put("siteNote",true)).put("records",JSONArray((1..501).map {
            JSONObject().put("id",if(it==501)target else "22222222-2222-4222-8222-"+it.toString().padStart(12,'0'))
                .put("project_id",project).put("version",1).put("status","in_progress").put("title","Task $it")
        }))
        val value=JSONObject().put("options",JSONObject().put("module",entity).put("props",props))
        val (sealed,records)=RecordStore.split("editor:scope:menu:module:$entity",value)
        val uri=android.net.Uri.parse("https://example.org/dashboard/operations/$entity/$target")
        val query=DirectoryQuery(entity,uri)
        var reads=0
        val result=RecordStore.join(sealed,0,Int.MAX_VALUE,{reads++;records.getValue(it)},query)
            .getJSONObject("options").getJSONObject("props")
        assertEquals(target,ModuleRuntime.registerPage(result,uri)!!.getJSONObject("row").getString("id"))
        assertEquals(1,reads)
    }

    @Test fun mixedInventoryKeepsIndicesAndFallsBackForOlderServers(){
        val keys=(0 until 130).map { LocalWork.digest("test-$it") }
        val known=JSONObject().put("versions",JSONArray(keys))
        assertSame(known,ModuleChanges.compact(known,null))
        val digest=LocalWork.digest(keys.take(64).joinToString(""))
        val probe=JSONObject().put("version","a".repeat(64))
            .put("blocks",JSONArray().put(digest).put("b".repeat(64)))
        val blocks=ModuleChanges.compact(known,probe).getJSONArray("blocks")
        assertEquals(digest,blocks.getString(0))
        assertEquals(keys[64],blocks.getJSONArray(1).getString(0))
        assertEquals(keys[129],blocks.getJSONArray(2).getString(1))
        assertEquals(130,known.getJSONArray("versions").length())
    }

    @Test fun offlineAuthorizationIsBoundedAndRequiresAnExplicitGrant() {
        val issue=123456789L
        val day=OfflineGrant.DAY
        val seven=OfflineGrant.duration("leads",604800)
        for (elapsed in listOf(day,day*2,day*7-1))
            assertTrue(OfflineGrant.valid(issue,seven,issue+elapsed))
        for (elapsed in listOf(-1L,day*7,day*8))
            assertFalse(OfflineGrant.valid(issue,seven,issue+elapsed))
        for (name in listOf("whatsapp","settings","finance","expenses","reports","other"))
            assertEquals(day,OfflineGrant.duration(name,604800))
        for(name in listOf("packages","rates","ratecard","marketplace")){
            val lease=OfflineGrant.duration(name,Long.MAX_VALUE)
            assertEquals(7*day,lease)
            for(elapsed in listOf(day,2*day,7*day-1))assertTrue(OfflineGrant.valid(issue,lease,issue+elapsed))
            assertFalse(OfflineGrant.valid(issue,lease,issue+7*day))
            assertEquals(day,OfflineGrant.duration(name,-1))
            assertEquals(3600000L,OfflineGrant.duration(name,3600))
            assertEquals(0L,OfflineGrant.duration(name,0))
        }
        for(name in listOf("orders","marketplace/orders","rates:other","payments","gst","shared"))
            assertEquals(day,OfflineGrant.duration(name,604800))
        assertTrue(OfflineGrant.shortened(issue,seven,issue+day,day))
        assertTrue(OfflineGrant.shortened(issue,seven,issue+day,0))
        assertFalse(OfflineGrant.shortened(issue,seven,issue+6*day,day))
        assertFalse(OfflineGrant.shortened(issue,day,issue+day,seven))
        assertEquals(day,OfflineGrant.duration("projects",-1))
        assertEquals(0L,OfflineGrant.duration("dashboard",0))
    }

    @Test fun importsV1ReadsOnlyRequestedRowsAndRollsBackFailedUpdates() {
        val path=File(app.noBackupFilesDir,"records-v1.sqlite")
        val legacy=AtomicFile(File(app.noBackupFilesDir,"records.legacy"))
        val id="history:scope:line:contact"
        val data=JSONObject().put("rows",JSONArray((1..2000).map { JSONObject().put("id",it) }))
        SQLiteDatabase.openOrCreateDatabase(path,null).use { db ->
            db.execSQL("CREATE TABLE documents(bucket INTEGER,token TEXT,part INTEGER,payload BLOB,PRIMARY KEY(bucket,token,part)) WITHOUT ROWID")
            db.execSQL("INSERT INTO documents VALUES(0,?,0,?)",arrayOf<Any>(LocalWork.digest(id),data.toString().toByteArray()))
            db.version=1
        }
        WorkspaceDb(app,path).use { db ->
            assertEquals(2000,db.readJson(id,legacy,0,Int.MAX_VALUE){_,bytes->bytes}.getJSONArray("rows").length())
            db.saveJson(id,legacy,data){_,bytes->bytes}
            var writes=0
            db.saveJson(id,legacy,data){_,bytes->writes++;bytes}
            assertEquals(1,writes)
            val changed=JSONObject().put("rows",JSONArray().put(JSONObject().put("id",3000)))
            assertThrows(IllegalStateException::class.java) {
                db.saveJson(id,legacy,changed){key,bytes->if(key!=id)error("disk full") else bytes}
            }
        }
        WorkspaceDb(app,path).use { db ->
            var reads=0
            val rows=db.readJson(id,legacy,40,40){_,bytes->reads++;bytes}.getJSONArray("rows")
            assertEquals(41,reads)
            assertEquals(1921,rows.getJSONObject(0).getInt("id"))
            assertEquals(1960,rows.getJSONObject(39).getInt("id"))
            assertEquals(0,db.readJson("history:other",legacy,0,40){_,bytes->bytes}.length())
            db.forget(id,legacy)
            assertEquals(0L,android.database.DatabaseUtils.queryNumEntries(db.readableDatabase,"item_versions"))
        }
    }

    @Test fun encryptedHistoryUsesStableAnchorsAndOnlyLoadsSelectedBodies() {
        val id="history:scope:line:911111111111"
        fun split(size:Int)=RecordStore.split(id,JSONObject().put("rows",JSONArray(
            (1..size).map { JSONObject().put("id",it.toString()) }
        )))
        val (first,bodies)=split(1000)
        var reads=0
        val recent=RecordStore.history(first,null,null,40){reads++;bodies.getValue(it)}
        assertEquals(40,reads)
        assertEquals("961",recent.getString("before"))
        val (updated,values)=split(1001)
        val older=RecordStore.history(updated,"961",null,40){values.getValue(it)}
        assertEquals("921",older.getString("before"))
        assertEquals("960",older.getJSONArray("rows").getJSONObject(39).getString("id"))
        assertThrows(IllegalArgumentException::class.java) {
            RecordStore.history(updated,"unrelated",null,40){values.getValue(it)}
        }
        val (index,contacts)=RecordStore.split("history:scope:line:",JSONObject().put("rows",
            JSONArray((1..1000).map { JSONObject().put("wa_id",it.toString()) })))
        reads=0
        val result=RecordStore.history(index,null,"839",40){reads++;contacts.getValue(it)}
        assertEquals("839",result.getJSONObject("contact").getString("wa_id"))
        assertEquals(1,reads)
    }

    @Test fun moduleRenewalPreservesRowsAndRejectsAStaleWriter() {
        val path=File(app.noBackupFilesDir,"renew.sqlite")
        val legacy=AtomicFile(File(app.noBackupFilesDir,"renew.legacy"))
        val id="editor:a:module:leads"
        val data=JSONObject().put("mobileScope","a").put("verified",100L).put("version","v")
            .put("options",JSONObject().put("module","leads").put("props",JSONObject().put("records",
                JSONArray((1..500).map { JSONObject().put("id",it) }))))
            .put("batches",JSONArray().put(JSONObject().put("order",JSONArray().put("x"))))
        WorkspaceDb(app,path).use { db ->
            db.saveJson(id,legacy,data){_,bytes->bytes}
            var reads=0
            val header=db.header(id,legacy,true){_,bytes->reads++;bytes}
            assertEquals(2,reads)
            assertEquals("x",ModuleChanges.inventory(header).getJSONArray("versions").getString(0))
            db.renew(id,legacy,header,200L,1000L,{_,bytes->bytes},{_,bytes->bytes})
            db.renew(id,legacy,header,300L,2000L,{_,bytes->bytes},{_,bytes->bytes})
            val after=db.readJson(id,legacy,0,Int.MAX_VALUE){_,bytes->bytes}
            assertEquals(200L,after.getLong("verified"))
            assertEquals(500,after.getJSONObject("options").getJSONObject("props").getJSONArray("records").length())
        }
    }

    @Test fun rejectsCrossTenantDeltasAndRetiresMissingRows() {
        fun view(scope:String,rows:JSONArray,order:JSONArray)=JSONObject().put("mobileScope",scope)
            .put("options",JSONObject().put("module","projects").put("props",JSONObject().put("rows",rows)))
            .put("batches",JSONArray().put(JSONObject().put("path",JSONArray(listOf("props","rows"))).put("order",order)))
        val old=view("a",JSONArray().put(JSONObject().put("id",1)).put(JSONObject().put("id",2)),JSONArray(listOf("a".repeat(64),"b".repeat(64))))
        val revision="c".repeat(64)
        fun response(scope:String)=view(scope,JSONArray(),JSONArray().put(1).put(revision))
            .put("changes",JSONObject().put(revision,JSONObject().put("id",3))).put("removed",JSONArray().put(0))
        assertThrows(IllegalArgumentException::class.java){ModuleChanges.apply(old,response("b"))}
        val next=ModuleChanges.apply(old,response("a"))
        val rows=next.getJSONObject("options").getJSONObject("props").getJSONArray("rows")
        assertEquals(2,rows.getJSONObject(0).getInt("id"))
        assertEquals(3,rows.getJSONObject(1).getInt("id"))
        assertEquals(revision,ModuleChanges.inventory(next).getJSONArray("versions").getString(1))
    }
}
