package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

internal object DailyReportFixture {
    const val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    const val project="33333333-3333-4333-8333-333333333333"
    const val context="44444444-4444-4444-8444-444444444444"
    const val operation="55555555-5555-4555-8555-555555555555"
    const val second="66666666-6666-4666-8666-666666666666"
    const val claim="77777777-7777-4777-8777-777777777777"
    const val request="88888888-8888-4888-8888-888888888888"
    const val third="99999999-9999-4999-8999-999999999999"
    const val now=10000L
    val menu="a".repeat(64)
    val queueKey=EditorRecovery.store(owner,menu)
    val moduleKey=queueKey+":quotation-options:module:project-workspaces:"+project
    val directoryKey=queueKey+":quotation-options:module:projects"
    val base=ProjectDailyReportDrafts.key(owner,menu,project)
    val indexKey=ProjectDailyReportDrafts.indexKey(base)
    fun copy(value:JSONObject)=JSONObject(value.toString())
    fun target(context:String=this.context)=ProjectDailyReportSources.Target(project,context)
    fun policy(today:String="2026-12-23"):ProjectDailyReportSources.Policy {
        val date=java.time.LocalDate.parse(today)
        return ProjectDailyReportSources.Policy(today,date.minusDays(7).toString(),date.plusDays(1).toString())
    }
    fun grant(target:ProjectDailyReportSources.Target?=target(),policy:ProjectDailyReportSources.Policy?=policy(),submit:Boolean=true)=ProjectDailyReportSources.Grant(target,policy,submit,"Kept site 保留 😀")
    fun values()=JSONObject().put("report_date","2026-12-23").put("worker_count","\t+0007\u000b")
        .put("completed_work","  Completed original wall 保留 😀  ").put("tomorrow_plan","  Review the north room  ").put("tomorrow_workers","")
        .put("blockers","Original / cable").put("checks_done","Measured\n\nretained").put("checks_required","Level \t inspection")
    fun empty()=ProjectDailyReportDrafts.document(owner,menu,project,JSONObject())
    fun inventory()=ProjectDailyReportDrafts.index(owner,menu,project,JSONObject())
    fun token(data:JSONObject,grant:ProjectDailyReportSources.Grant=grant())=ProjectDailyReportDrafts.token(base,data,grant)
    fun raw(values:JSONObject=values(),grant:ProjectDailyReportSources.Grant=grant(),data:JSONObject=empty())=
        ProjectDailyReportDrafts.save(base,data,grant,token(data,grant),requireNotNull(grant.target),values)
    fun pending(data:JSONObject=raw(),index:JSONObject=inventory(),queue:JSONObject=ProjectDailyReportDrafts.retain(JSONObject(),project),
                grant:ProjectDailyReportSources.Grant=grant(),operation:String=this.operation,independent:(JSONObject)->Boolean={false})=
        ProjectDailyReportDrafts.submit(base,data,index,queue,grant,token(data,grant),ProjectDailyReportSources.target(data.getJSONObject("slot").getJSONObject("target")),operation,independent)
    fun next(data:JSONObject,queue:JSONObject,index:JSONObject=inventory(),grant:ProjectDailyReportSources.Grant=grant(),request:String=this.request,fresh:Boolean=false)=
        ProjectDailyReportDrafts.start(base,data,index,queue,grant,token(data,grant),requireNotNull(grant.target),request,ProjectDailyReportCommands.seed(grant.policy),fresh)
    fun receipt(data:JSONObject=raw(),operation:String=this.operation):JSONObject {
        val value=data.getJSONObject("slot")
        return JSONObject().put("ok",true).put("operation","site_report").put("projectId",project).put("submissionId",operation)
            .put("reportId","aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
            .put("target",ProjectDailyReportSources.target(value.getJSONObject("target")).publicJson()).put("values",copy(value.getJSONObject("values")))
    }
    fun storage(data:JSONObject,operation:String=this.operation)=if(data.has("retained"))ProjectDailyReportDrafts.childKey(base,operation) else base
    fun stamps(data:JSONObject,archive:Boolean=false,operation:String=this.operation):Map<String,String> {
        val child=ProjectDailyReportDrafts.childKey(base,operation)
        val values=ProjectDailyReportDrafts.proofKeys(data,operation).associateWith {if(!data.has("retained") && it==child)"" else LocalWork.digest(it)}.toMutableMap()
        if(archive)values[ProjectDailyReportDrafts.archiveKey(storage(data,operation),LocalWork.digest(storage(data,operation)+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot"))))]=""
        return values
    }
    fun snapshot(values:Map<String,JSONObject>,key:String):WorkspaceDb.EditorSnapshot {
        val value=values[key]?:JSONObject()
        return WorkspaceDb.EditorSnapshot(copy(value),if(value.length()==0)"" else EditorRecovery.fingerprint(value))
    }
    fun module()=JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
        .put("options",JSONObject().put("module","project-workspaces:"+project).put("props",JSONObject()
            .put("access",JSONObject().put("projectId",project).put("organizationId",owner.substringAfter(':'))
                .put("dailyReport",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",true)))
            .put("dailyReportTarget",target().publicJson()).put("dailyReportPolicy",policy().json()).put("dailyReportProjectTitle","Kept site 保留 😀")
            .put("details",JSONArray().put(JSONObject().put("id",project).put("data",JSONObject().put("org",owner.substringAfter(':'))
                .put("project",JSONObject().put("id",project)).put("commercial","Unrelated project body"))))))
    fun header(module:JSONObject=module()):JSONObject {
        val (envelope,_)=RecordStore.split(moduleKey,module)
        return RecordStore.moduleHeader(envelope,false){error("No business-body decryption is needed for the daily grant.")}
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectDailyReportSourcesTest {
    private val f=DailyReportFixture
    private fun grant(header:JSONObject=f.header(),member:Boolean=true)=ProjectDailyReportSources.grant(header,f.owner,f.project,f.now,member)
    @Test fun exactPhaseGenerationAndReadScopeAreRequiredWithoutOpeningProjectBodies() {
        val header=f.header();val access=requireNotNull(grant(header));assertEquals(f.target(),access.target);assertEquals(f.policy(),access.policy);assertTrue(access.writable)
        assertFalse(header.toString().contains("Unrelated project body"));assertEquals("Kept site 保留 😀",access.title)
        assertNull(grant(member=false));assertNull(grant(f.header().put("mobileScope",f.context+":"+f.owner.substringAfter(':'))))
        assertNull(grant(f.header().put("verified",f.now-OfflineGrant.DAY)))
        assertNull(grant(f.header().apply {getJSONObject("projectAccess").put("organizationId",f.context)}))
        for(field in listOf("complete","submit"))assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("dailyReport").put(field,"true")}))
        assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("dailyReport").put("complete",false)}))
        assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("dailyReport").put("extra",true)}))
        assertNull(grant(f.header().apply {remove("dailyReportTarget")}))
        for(target in listOf(JSONObject().put("context","AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"),f.target().publicJson().put("version",0),JSONObject().put("context","bad")))
            assertThrows(Exception::class.java){ProjectDailyReportSources.selected(f.project,target)}
    }
    @Test fun AbsentPhaseKeepsAuthoritativeDateDefaultsAndDisplayFailuresNeverGrantOrEraseAccess() {
        val header=f.header().put("dailyReportTarget",JSONObject.NULL).apply {getJSONObject("projectAccess").getJSONObject("dailyReport").put("submit",false)}
        val read=requireNotNull(grant(header));assertNull(read.target);assertEquals(f.policy(),read.policy);assertFalse(read.writable)
        assertEquals("2026-12-23",ProjectDailyReportCommands.seed(read.policy).getString("report_date"))
        assertEquals("",ProjectDailyReportCommands.seed(null).getString("report_date"));assertEquals("0",ProjectDailyReportCommands.seed(null).getString("worker_count"))
        for(title in listOf<Any>(JSONObject.NULL,"", "x".repeat(201),"bad\u0000name","bad\uD800name",true)) {
            val valid=requireNotNull(grant(f.header().put("dailyReportProjectTitle",title)));assertTrue(valid.writable);assertEquals(f.project,valid.title)
        }
        assertEquals("😀".repeat(200),requireNotNull(grant(f.header().put("dailyReportProjectTitle","😀".repeat(200)))).title)
    }
    @Test fun StrictCalendarWindowHasNoTimezoneOrLexicalCoercion() {
        for(date in listOf("2024-02-29","0001-01-01","9999-12-31"))assertTrue(ProjectDailyReportSources.date(date))
        for(date in listOf("2026-02-29","2026-02-30","2026-2-01","0000-01-01","2026-13-01"," 2026-12-23","2026-12-23T00:00:00Z"))assertFalse(ProjectDailyReportSources.date(date))
        assertTrue(f.policy().accepts("2026-12-16"));assertTrue(f.policy().accepts("2026-12-24"));assertFalse(f.policy().accepts("2026-12-15"));assertFalse(f.policy().accepts("2026-12-25"))
        for(policy in listOf(f.policy().json().put("minDate","2026-12-15"),f.policy().json().put("maxDate","2026-12-25"),f.policy().json().put("today","2026-12-23 ")))
            assertThrows(Exception::class.java){ProjectDailyReportSources.policy(policy)}
    }
    @Test fun PostgreSqlIntegerSpellingsRemainExactAndOnlyAnEmptyTomorrowCountMeansNull() {
        for((text,count) in listOf("0" to 0,"-0" to 0,"+0001" to 1," \t\n\u000b\u000c\r+10000\r " to 10000,"0".repeat(127)+"1" to 1))assertEquals(count,ProjectDailyReportCommands.workers(text))
        for(text in listOf(""," ","\t","1.0","1e2","0x10","1_000","١","-1","+10001","1 0","\u00a01","1\u0085","0".repeat(129)))assertNull(ProjectDailyReportCommands.workers(text))
        for(text in listOf("","0","-0","\t+0001\u000c")) {
            val values=f.values().put("tomorrow_workers",text);val input=ProjectDailyReportCommands.derive(f.target(),values)
            assertEquals(text,input.getJSONObject("values").getString("tomorrow_workers"));assertEquals("\t+0007\u000b",input.getJSONObject("values").getString("worker_count"))
        }
        for(text in listOf(" ","\t","1.5"))assertThrows(Exception::class.java){ProjectDailyReportCommands.derive(f.target(),f.values().put("tomorrow_workers",text))}
    }
    @Test fun RawInvalidTextSurvivesButIncompleteUnicodeIsRejectedBeforeSerialization() {
        val raw=f.values().put("report_date","2026-").put("worker_count","+").put("tomorrow_workers"," ")
            .put("completed_work","  保留 😀\t\n\u0000  ").put("tomorrow_plan","x".repeat(16000))
        ProjectDailyReportCommands.validateValues(raw);val retained=f.raw(raw)
        assertEquals(EditorRecovery.fingerprint(raw),EditorRecovery.fingerprint(retained.getJSONObject("slot").getJSONObject("values")))
        assertThrows(Exception::class.java){ProjectDailyReportCommands.derive(f.target(),raw)}
        for((field,value) in listOf("worker_count" to "0".repeat(129),"completed_work" to "x".repeat(16001),"checks_done" to "before\uD800after"))
            assertThrows(Exception::class.java){f.raw(f.values().put(field,value))}
        for(field in ProjectDailyReportCommands.fields)assertThrows(Exception::class.java){ProjectDailyReportCommands.validateValues(f.values().put(field,JSONObject.NULL))}
        assertThrows(Exception::class.java){ProjectDailyReportCommands.validateValues(f.values().put("extra","retained"))}
    }
    @Test fun SubmitCountsUnicodeCodePointsTrimsOnlySpacesForBoundsAndKeepsOriginalStrings() {
        val values=f.values().put("completed_work","  "+"😀".repeat(5000)+"  ").put("tomorrow_plan","Ready for tomorrow")
        assertThrows(Exception::class.java){ProjectDailyReportCommands.validateSubmission(values)} // bytes exceed the canonical JSONB gate.
        val ascii=f.values().put("completed_work","  "+"a".repeat(5000)+"  ").put("tomorrow_plan","  "+"b".repeat(3000)+"  ")
        ProjectDailyReportCommands.validateSubmission(ascii)
        assertEquals(ascii.getString("completed_work"),ProjectDailyReportCommands.derive(f.target(),ascii).getJSONObject("values").getString("completed_work"))
        for((field,value) in listOf("completed_work" to "    abcd    ","completed_work" to "a".repeat(5001),"tomorrow_plan" to "a".repeat(3001),
            "blockers" to "😀".repeat(2001),"checks_done" to "a".repeat(3001),"checks_required" to "a\u0000b"))
            assertThrows(Exception::class.java){ProjectDailyReportCommands.validateSubmission(f.values().put(field,value))}
        ProjectDailyReportCommands.validateSubmission(f.values().put("completed_work","\t\nabc").put("tomorrow_plan","\t\nabc"))
    }
    @Test fun JsonBudgetMatchesJavaScriptEscapingAndEnforcesTheExactUtf8Boundary() {
        val empty=ProjectDailyReportCommands.seed(null);val base=ProjectDailyReportCommands.inputBytes(empty)
        assertEquals(165,base)
        for((text,extra) in listOf("/" to 1,"\\" to 2,"\"" to 2,"\b\t\n\u000c\r" to 10,"\u000b\u0000" to 12,"保留" to 6,"😀" to 4,"\u2028\u2029" to 6))
            assertEquals(base+extra,ProjectDailyReportCommands.inputBytes(f.copy(empty).put("blockers",text)))
        val values=f.values().put("completed_work","a".repeat(5000)).put("tomorrow_plan","b".repeat(3000)).put("blockers","c".repeat(2000)).put("checks_done","d".repeat(3000)).put("checks_required","")
        val remaining=16000-ProjectDailyReportCommands.inputBytes(values);assertTrue(remaining in 1..3000);values.put("checks_required","e".repeat(remaining))
        assertEquals(16000,ProjectDailyReportCommands.inputBytes(values));ProjectDailyReportCommands.validateSubmission(values)
        assertThrows(Exception::class.java){ProjectDailyReportCommands.validateSubmission(f.copy(values).put("checks_required","e".repeat(remaining+1)))}
    }
    @Test fun ReceiptEchoesEveryOriginalStringAndIndependentIdWithoutApplyingTodaysWindow() {
        val raw=f.raw(f.values().put("report_date","2020-02-29"));val input=ProjectDailyReportCommands.derive(f.target(),raw.getJSONObject("slot").getJSONObject("values"));val receipt=f.receipt(raw)
        assertTrue(ProjectDailyReportCommands.receipt(input,f.operation,receipt))
        for(changed in listOf(f.copy(receipt).put("submissionId",f.second),f.copy(receipt).put("reportId","bad"),f.copy(receipt).put("saved",true),
            f.copy(receipt).apply {getJSONObject("target").put("context",f.second)},f.copy(receipt).apply {getJSONObject("values").put("worker_count","7")},
            f.copy(receipt).apply {getJSONObject("values").put("completed_work",f.values().getString("completed_work").trim())},
            f.copy(receipt).apply {getJSONObject("values").put("tomorrow_workers","0")}))
            assertFalse(ProjectDailyReportCommands.receipt(input,f.operation,changed))
        assertFalse(ProjectDailyReportCommands.receipt(input,f.operation,JSONObject().put("saved",true)))
        assertEquals("project-site-report",ProjectDailyReportCommands.envelope(f.owner,input,f.operation,false).getString("kind"))
        assertEquals("project-site-report-receipt",ProjectDailyReportCommands.envelope(f.owner,input,f.operation,true).getString("kind"))
    }
}
