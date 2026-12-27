package com.propulse.businessos.hybrid

import android.app.Application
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
class QuotationCommandsTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val id="33333333-3333-4333-8333-333333333333"
    private val cement="44444444-4444-4444-8444-444444444444"
    private val steel="55555555-5555-4555-8555-555555555555"
    private val operation="66666666-6666-4666-8666-666666666666"
    private val claim="77777777-7777-4777-8777-777777777777"
    private val menu="a".repeat(64)
    private val storage=QuotationDrafts.key(owner,menu,id)
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun actions()=JSONObject().put("customBrand",true).put("interiorLine",true).put("interiorPackage",true)
    private fun grant(version:Long=3,mask:JSONObject=actions())=QuotationDrafts.Grant(version,JSONObject().put("edit",true).put("price",false),mask)
    private fun empty()=QuotationDrafts.document(owner,menu,id,JSONObject())
    private fun custom()=JSONObject().put("form",JSONObject().put("area","1200.50").put("chosen",JSONObject().put("Steel",steel).put("Cement",cement)))
    private fun interior(packageId:String="custom")=JSONObject().put("form",JSONObject().put("packageId",packageId).put("packageQuantity","2")
        .put("entry",JSONObject().put("room","Kitchen").put("item","Wardrobe").put("length","10.5").put("width","4")
            .put("rate","200").put("plywood","Keep hidden branch plywood").put("finish","").put("hardware","").put("door","").put("remarks","Uncleared notes")))
    private fun detail(industry:String="construction",version:Long=3)=JSONObject().put("revisionId",id).put("revisionVersion",version)
        .put("industryKey",industry).put("currency",if(industry=="construction")"INR" else "USD").put("quotationActions",actions())
        .put("rates",JSONArray().put(JSONObject().put("id",cement).put("category","Cement").put("status","active"))
            .put(JSONObject().put("id",steel).put("category","Steel").put("status","active")))
        .put("industryPackages",JSONArray().put(JSONObject().put("id",cement).put("status","active").put("industryKey",industry)
            .put("currency",if(industry=="construction")"INR" else "USD").put("pricingBasis","per_bhk")))
    private fun saved(section:String,values:JSONObject,access:QuotationDrafts.Grant=grant(),data:JSONObject=empty()):JSONObject =
        QuotationDrafts.save(storage,section,3,data,access,QuotationDrafts.token(storage,section,3,data,access),values)
    private fun submit(section:String,values:JSONObject,current:JSONObject,access:QuotationDrafts.Grant=grant()):QuotationDrafts.Submission {
        val data=saved(section,values,access)
        return QuotationDrafts.submit(storage,section,3,data,access,QuotationDrafts.token(storage,section,3,data,access),operation,JSONObject()) {command,raw->
            QuotationCommands.references(command,raw,current)
        }
    }

    @Test fun eachActionIsDerivedOnlyFromThePinnedRawFormAndDoesNotAcceptPricesOrConditions() {
        val raw=custom();val before=raw.toString()
        val command=QuotationCommands.derive("custom-pricing",id,3,raw)
        assertEquals("custom-brand",command.kind)
        assertEquals(listOf(cement,steel),(0 until command.input.getJSONArray("ids").length()).map {command.input.getJSONArray("ids").getString(it)})
        assertEquals("1200.50",command.input.getString("areaSqft"));assertFalse(command.input.has("rate"))
        assertEquals(before,raw.toString());assertTrue(QuotationCommands.references(command,raw,detail()))
        for(extra in listOf("conditions","rate","action"))assertFalse(QuotationCommands.valid(command.kind,copy(command.input).put(extra,"injected")))
        val line=QuotationCommands.derive("interior",id,3,interior())
        assertEquals("interior-line",line.kind);assertEquals("200",line.input.getString("rate"));assertFalse(line.input.has("packageId"))
        val pack=QuotationCommands.derive("interior",id,3,interior(cement))
        assertEquals("interior-package",pack.kind);assertEquals("2",pack.input.getString("quantity"));assertFalse(pack.input.has("room"))
        assertFalse(QuotationCommands.valid("conditions",line.input))
    }

    @Test fun removedOrMismatchedBrandSelectionsCannotBeSilentlyDroppedOrReplaced() {
        val raw=custom();val command=QuotationCommands.derive("custom-pricing",id,3,raw)
        val removed=detail().apply {getJSONArray("rates").remove(1)}
        assertFalse(QuotationCommands.references(command,raw,removed))
        val wrongCategory=detail().apply {getJSONArray("rates").getJSONObject(1).put("category","Other")}
        assertFalse(QuotationCommands.references(command,raw,wrongCategory))
        val inactive=detail().apply {getJSONArray("rates").getJSONObject(1).put("status","inactive")}
        assertFalse(QuotationCommands.references(command,raw,inactive))
        val substitute=copy(command.input).put("ids",JSONArray().put(cement))
        assertFalse(QuotationCommands.references(QuotationCommands.Command(command.kind,substitute),raw,detail()))
        val duplicate=custom().apply {getJSONObject("form").getJSONObject("chosen").put("Steel",cement)}
        assertThrows(IllegalArgumentException::class.java) {QuotationCommands.derive("custom-pricing",id,3,duplicate)}
        assertFalse(QuotationCommands.references(command,raw,detail("interior")))
    }

    @Test fun emptySelectionsOnlyExcludeKnownCurrentCategoriesAndCannotHideRemovedOnes() {
        val excluded=custom().apply {getJSONObject("form").getJSONObject("chosen").put("Cement","")}
        val command=QuotationCommands.derive("custom-pricing",id,3,excluded)
        assertEquals(1,command.input.getJSONArray("ids").length())
        assertTrue(QuotationCommands.references(command,excluded,detail()))
        val removed=detail().apply {getJSONArray("rates").remove(0)}
        assertFalse(QuotationCommands.references(command,excluded,removed))
        val unknown=custom().apply {getJSONObject("form").getJSONObject("chosen").put("Removed category","")}
        assertFalse(QuotationCommands.references(QuotationCommands.derive("custom-pricing",id,3,unknown),unknown,detail()))
        val inactive=detail().apply {getJSONArray("rates").getJSONObject(0).put("status","inactive")}
        assertFalse(QuotationCommands.references(command,excluded,inactive))
    }

    @Test fun submittedVersionsHaveTheSameSafeIntegerBoundaryAsTheTypedServerActions() {
        val command=QuotationCommands.derive("custom-pricing",id,3,custom())
        assertTrue(QuotationCommands.valid(command.kind,copy(command.input).put("version",9007199254740990L)))
        for(version in listOf(0L,9007199254740991L,Long.MAX_VALUE))
            assertFalse(QuotationCommands.valid(command.kind,copy(command.input).put("version",version)))
        assertFalse(QuotationCommands.valid(command.kind,copy(command.input).put("version","3")))
        assertFalse(QuotationCommands.valid(command.kind,copy(command.input).put("version",3.5)))
    }

    @Test fun interiorUsesExactActionRightsAndCurrentPackageMembershipAcrossSupportedIndustries() {
        for(industry in listOf("interior","services")) {
            val current=detail(industry)
            val manual=QuotationCommands.derive("interior",id,3,interior())
            assertTrue(QuotationCommands.references(manual,interior(),current))
            val pack=QuotationCommands.derive("interior",id,3,interior(cement))
            assertTrue(QuotationCommands.references(pack,interior(cement),current))
            for(field in listOf("currency","industryKey","status","id")) {
                val other=copy(current).apply {getJSONArray("industryPackages").getJSONObject(0).put(field,"other")}
                assertFalse(QuotationCommands.references(pack,interior(cement),other))
            }
            val fractional=interior(cement).apply {getJSONObject("form").put("packageQuantity","1.5")}
            assertFalse(QuotationCommands.references(QuotationCommands.derive("interior",id,3,fractional),fractional,current))
            val noPackage=copy(current).apply {getJSONObject("quotationActions").put("interiorPackage",false)}
            assertFalse(QuotationCommands.references(pack,interior(cement),noPackage))
            assertTrue(QuotationCommands.references(manual,interior(),noPackage))
        }
        assertFalse(QuotationCommands.references(QuotationCommands.derive("interior",id,3,interior()),interior(),detail()))
    }

    @Test fun absentActionMaskKeepsRawDraftsReadableButCannotCreateANewCommand() {
        val access=grant(mask=JSONObject());val raw=interior();val data=saved("interior",raw,access)
        assertEquals(raw.toString(),QuotationDrafts.view(storage,"interior",3,data,access).getJSONObject("values").toString())
        assertThrows(IllegalArgumentException::class.java) {
            QuotationDrafts.submit(storage,"interior",3,data,access,QuotationDrafts.token(storage,"interior",3,data,access),operation,JSONObject()){_,_->true}
        }
        val incomplete=copy(raw).apply {getJSONObject("form").getJSONObject("entry").put("length","")}
        assertEquals(incomplete.toString(),saved("interior",incomplete,access).getJSONObject("sections").getJSONObject("interior").getJSONObject("values").toString())
        assertThrows(IllegalArgumentException::class.java) {QuotationCommands.derive("interior",id,3,incomplete)}
        assertFalse(QuotationCommands.allowed("interior-line",actions().put("interiorLine","true")))
        assertFalse(QuotationCommands.allowed("interior-line",actions().put("unexpected",true)))
    }

    @Test fun stableSubmissionAndPayloadVerificationPreserveTheInactiveInteriorBranch() {
        val raw=interior(cement);val source=saved("interior",raw);val token=QuotationDrafts.token(storage,"interior",3,source,grant())
        val pending=QuotationDrafts.submit(storage,"interior",3,source,grant(),token,operation,JSONObject()){command,values->QuotationCommands.references(command,values,detail("interior"))}
        assertEquals(raw.toString(),pending.data.getJSONObject("sections").getJSONObject("interior").getJSONObject("values").toString())
        val retry=QuotationDrafts.submit(storage,"interior",3,pending.data,grant(),token,operation,pending.queue)
        assertTrue(retry.already);assertEquals(1,retry.queue.getJSONArray("rows").length())
        val swapped=copy(pending.queue).apply {getJSONArray("rows").getJSONObject(0).getJSONObject("input").put("quantity","3")}
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.claim(pending.data,swapped,operation,claim,grant()){_,_->true}}
        val changed=copy(pending.data).apply {getJSONObject("sections").getJSONObject("interior").getJSONObject("values").getJSONObject("form").put("packageId","custom")}
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.claim(changed,pending.queue,operation,claim,grant()){_,_->true}}
    }

    @Test fun lostActionVersionOrReferenceBecomesReviewBeforeAnyDispatch() {
        val pending=submit("custom-pricing",custom(),detail())
        for(access in listOf(grant(4),grant(mask=actions().put("customBrand",false)),grant(mask=JSONObject()))) {
            val held=QuotationDrafts.claim(pending.data,pending.queue,operation,claim,access){_,_->true}
            assertFalse(held.claimed);assertEquals("review",held.row.getString("state"))
            assertEquals(pending.row.getJSONObject("input").toString(),held.row.getJSONObject("input").toString())
        }
        val removed=detail().apply {getJSONArray("rates").remove(0)}
        val held=QuotationDrafts.claim(pending.data,pending.queue,operation,claim,grant()){command,values->QuotationCommands.references(command,values,removed)}
        assertFalse(held.claimed);assertFalse(held.row.has("claim"))
        assertEquals(custom().toString(),held.data.getJSONObject("sections").getJSONObject("custom-pricing").getJSONObject("values").toString())
    }

    @Test fun exactAcknowledgementArchivesTheWholeFormBeforeAnExplicitRepeatEdit() {
        val raw=interior(cement);val pending=submit("interior",raw,detail("interior"))
        val sending=QuotationDrafts.claim(pending.data,pending.queue,operation,claim,grant()){command,values->QuotationCommands.references(command,values,detail("interior"))}
        assertTrue(sending.claimed)
        for(result in listOf(JSONObject(),JSONObject().put("ok",true).put("id",id).put("version",5),JSONObject().put("ok",true).put("id",cement).put("version",4))) {
            val held=QuotationDrafts.resolve(sending.data,sending.queue,operation,claim,result)
            assertFalse(held.acknowledged);assertEquals("review",held.row.getString("state"))
            assertEquals(raw.toString(),held.data.getJSONObject("sections").getJSONObject("interior").getJSONObject("values").toString())
            assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.restart(storage,"interior",4,held.data,grant(4),QuotationDrafts.token(storage,"interior",4,held.data,grant(4)),steel,interior())}
        }
        val done=QuotationDrafts.resolve(sending.data,sending.queue,operation,claim,JSONObject().put("ok",true).put("id",id).put("version",4))
        assertTrue(done.acknowledged);assertEquals(3,done.data.getJSONObject("sections").getJSONObject("interior").getInt("version"))
        assertEquals(pending.row.getJSONObject("input").toString(),done.row.getJSONObject("input").toString())
        val next=QuotationDrafts.restart(storage,"interior",4,done.data,grant(4),QuotationDrafts.token(storage,"interior",4,done.data,grant(4)),steel,interior())
        val archive=next.archive!!
        val retained=QuotationDrafts.archived(owner,menu,id,"interior",archive.getString("fingerprint"),archive)
        assertEquals(raw.toString(),retained.getJSONObject("values").toString())
        assertEquals("interior-package",retained.getJSONObject("submission").getString("kind"))
        val repeated=QuotationDrafts.submit(storage,"interior",4,next.data,grant(4),QuotationDrafts.token(storage,"interior",4,next.data,grant(4)),cement,done.queue){command,values->
            QuotationCommands.references(command,values,detail("interior",4))
        }
        assertEquals("interior-line",repeated.row.getString("kind"));assertEquals(2,repeated.queue.getJSONArray("rows").length())
        assertEquals(4L,repeated.data.getLong("acknowledgedVersion"))
    }

    @Test fun everyFixedKindSharesRevisionInterlocksAndGenericWritesCannotBypassItsLifecycle() {
        val pending=submit("custom-pricing",custom(),detail());val original=pending.row
        for(kind in QuotationCommands.revisionKinds) {
            val blocked=JSONObject().put("key",steel).put("kind",kind).put("state","review").put("input",JSONObject().put("id",id))
            val rows=JSONArray().put(original).put(blocked)
            assertNull(DocumentSync.next(rows))
            assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.claim(pending.data,JSONObject().put("rows",rows),operation,claim,grant()){_,_->true}}
        }
        for(p in listOf(pending,submit("interior",interior(),detail("services")),submit("interior",interior(cement),detail("services")))) {
            assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.merge(JSONArray(),JSONArray().put(p.row)){true}}
            val rewrite=copy(p.row).put("state","done")
            assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.merge(p.queue.getJSONArray("rows"),JSONArray().put(rewrite)){true}}
            assertEquals(p.row.toString(),QuotationDrafts.merge(p.queue.getJSONArray("rows"),JSONArray()){false}.getJSONObject(0).toString())
        }
    }

    @Test fun referenceRevocationAtCommitRollsBackSourceAndQueueTogether() {
        val app=RuntimeEnvironment.getApplication()
        val folder=File(app.noBackupFilesDir,UUID.randomUUID().toString()).apply {mkdirs()}
        fun legacy(key:String)=AtomicFile(File(folder,LocalWork.digest(key)))
        val queueKey=EditorRecovery.store(owner,menu)
        WorkspaceDb(app,File(folder,"commands.sqlite")).use {db->
            val data=saved("custom-pricing",custom());val current=detail()
            assertTrue(db.editorTransaction(mapOf(storage to ""),mapOf(storage to data),::legacy,{true}){_,bytes->bytes})
            val before=db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}
            val pending=QuotationDrafts.submit(storage,"custom-pricing",3,data,grant(),QuotationDrafts.token(storage,"custom-pricing",3,data,grant()),operation,JSONObject()){command,values->QuotationCommands.references(command,values,current)}
            val command=QuotationCommands.row(pending.row)!!
            assertThrows(IllegalStateException::class.java) {
                db.editorTransaction(mapOf(storage to before.stamp,queueKey to ""),linkedMapOf(storage to pending.data,queueKey to pending.queue),::legacy,
                    {QuotationCommands.references(command,custom(),current)}) {_,bytes->current.getJSONArray("rates").remove(0);bytes}
            }
            assertEquals(data.toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.toString())
            assertEquals(0,db.editorSnapshot(queueKey,legacy(queueKey)){_,bytes->bytes}.value.length())
        }
    }
}
