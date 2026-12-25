package com.propulse.businessos.hybrid

import android.app.Application
import android.net.Uri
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
class QuotationDraftsTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val id="33333333-3333-4333-8333-333333333333"
    private val root="44444444-4444-4444-8444-444444444444"
    private val first="55555555-5555-4555-8555-555555555555"
    private val second="66666666-6666-4666-8666-666666666666"
    private val claim="77777777-7777-4777-8777-777777777777"
    private val menu="a".repeat(64)
    private val start=10*OfflineGrant.DAY
    private val storage=QuotationDrafts.key(owner,menu,id)
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun empty()=QuotationDrafts.document(owner,menu,id,JSONObject())
    private fun grant(version:Long=3,discount:Boolean=true)=QuotationDrafts.Grant(version,JSONObject().put("edit",true).put("discount",discount))
    private fun values(note:String="Unsubmitted terms"):JSONObject {
        val form=JSONObject().put("validUntil","2026-12-31").put("inclusions",note).put("exclusions","")
            .put("warranty","").put("additional","").put("workProgramme","").put("termination","")
            .put("disputeResolution","").put("customerNotes","").put("internalNotes","")
            .put("discount",JSONObject().put("kind","none").put("value","0"))
        return JSONObject().put("form",form).put("conditions",copy(form).put("kind","terms"))
    }
    private fun payments(note:String="Advance")=JSONObject().put("form",JSONObject().put("mode","generic")
        .put("rows",JSONArray().put(JSONObject().put("name",note).put("percent","100").put("stageCodes",JSONArray()))))
        .put("conditions",JSONObject().put("kind","payments").put("stages",JSONArray().put(
            JSONObject().put("name",note).put("percent","100").put("stageCodes",JSONArray()))))
    private fun token(data:JSONObject,section:String="terms",access:QuotationDrafts.Grant=grant())=
        QuotationDrafts.token(storage,section,3,data,access)
    private fun saved(data:JSONObject=empty(),section:String="terms",value:JSONObject=values(),access:QuotationDrafts.Grant=grant())=
        QuotationDrafts.save(storage,section,3,data,access,token(data,section,access),value)
    private fun submitted() : QuotationDrafts.Submission {
        val data=saved()
        return QuotationDrafts.submit(storage,"terms",3,data,grant(),token(data),first,JSONObject())
    }
    private fun both():QuotationDrafts.Submission {
        val data=saved(saved(),"payments",payments())
        val terms=QuotationDrafts.submit(storage,"terms",3,data,grant(),token(data),first,JSONObject())
        return QuotationDrafts.submit(storage,"payments",3,terms.data,grant(),token(data,"payments"),second,terms.queue)
    }
    private fun header():JSONObject {
        val permissions=JSONObject().put("view",true).put("edit",true).put("price",true)
            .put("share",false).put("create",false).put("discount",true)
        return JSONObject().put("module",QuotationWorkspaces.PREFIX+id).put("mobileScope",owner)
            .put("version","b".repeat(64)).put("verified",start).put("leaseMs",OfflineGrant.DAY)
            .put("quotationAccess",JSONObject().put("revisionId",id).put("quotationId",root)
                .put("organizationId",owner.substringAfter(':')).put("revisionVersion",3).put("revisionStatus","draft")
                .put("permissions",permissions))
    }

    @Test fun interleavedSectionsKeepIndependentTokensAndNeverReplaceTheOtherForm() {
        val blank=empty();val termsToken=token(blank);val paymentToken=token(blank,"payments")
        val terms=QuotationDrafts.save(storage,"terms",3,blank,grant(),termsToken,values())
        val termsNextToken=token(terms)
        val both=QuotationDrafts.save(storage,"payments",3,terms,grant(),paymentToken,payments())
        assertEquals(termsNextToken,token(both))
        val updated=QuotationDrafts.save(storage,"terms",3,both,grant(),termsNextToken,values("Newer typing"))
        assertEquals(payments().toString(),updated.getJSONObject("sections").getJSONObject("payments").getJSONObject("values").toString())
        assertEquals("Newer typing",updated.getJSONObject("sections").getJSONObject("terms").getJSONObject("values").getJSONObject("form").getString("inclusions"))
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.save(storage,"terms",3,updated,grant(),termsNextToken,values("Stale mounted text"))}
        assertNotEquals(token(blank),QuotationDrafts.token(QuotationDrafts.key(owner,"c".repeat(64),id),"terms",3,blank,grant()))
        assertNotEquals(token(blank),QuotationDrafts.token(QuotationDrafts.key("$root:${owner.substringAfter(':')}",menu,id),"terms",3,blank,grant()))
    }
    @Test fun hiddenStudioFlushKeepsPinnedSectionButCannotReadSubmitOrRestartFromAnotherPage() {
        val data=saved();val mounted=token(data)
        for(page in listOf(Uri.parse("/dashboard"),Uri.parse("/dashboard/quotations/$root/studio"),Uri.parse("/dashboard/quotations"))) {
            assertTrue(QuotationDrafts.route(page,id,"save"))
            for(action in listOf("read","submit","start","history","unknown"))assertFalse(QuotationDrafts.route(page,id,action))
            val next=QuotationDrafts.save(storage,"terms",3,data,grant(),mounted,values("Last typed terms"))
            assertEquals("Last typed terms",next.getJSONObject("sections").getJSONObject("terms").getJSONObject("values").getJSONObject("form").getString("inclusions"))
            assertFalse(next.getJSONObject("sections").getJSONObject("terms").has("submission"));assertFalse(next.has("verified"))
        }
        assertFalse(QuotationDrafts.route(Uri.parse("/login"),id,"save"))
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.save(storage,"terms",3,data,grant(),"wrong-token",values())}
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.save(storage,"terms",4,data,grant(4),mounted,values())}
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.save(storage,"terms",3,data,grant(discount=false),mounted,values())}
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.save(QuotationDrafts.key(owner,"b".repeat(64),id),"terms",3,data,grant(),mounted,values())}
        val differentSource=QuotationDrafts.document(owner,menu,root,JSONObject())
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.save(QuotationDrafts.key(owner,menu,root),"terms",3,differentSource,grant(),mounted,values())}
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.document(owner,menu,root,data)}
        assertEquals(values().toString(),data.getJSONObject("sections").getJSONObject("terms").getJSONObject("values").toString())
    }

    @Test fun currentMembershipAndExactEditingCapabilityAreRequiredBeforeWrites() {
        val data=header()
        assertNotNull(QuotationDrafts.grant(data,owner,id,3,"terms",start,true))
        assertNull(QuotationDrafts.grant(data,owner,id,3,"terms",start,false))
        assertNull(QuotationDrafts.grant(data,owner,id,3,"terms",start+OfflineGrant.DAY,true))
        assertNull(QuotationDrafts.grant(data,"$root:${owner.substringAfter(':')}",id,3,"terms",start,true))
        val permission=data.getJSONObject("quotationAccess").getJSONObject("permissions")
        permission.put("price",false)
        assertNull(QuotationDrafts.grant(data,owner,id,3,"custom-pricing",start,true))
        assertNotNull(QuotationDrafts.grant(data,owner,id,3,"interior",start,true))
        permission.put("edit",false)
        assertNull(QuotationDrafts.grant(data,owner,id,3,"payments",start,true))
        assertNull(QuotationDrafts.grant(data,owner,id,3,"unknown",start,true))
    }

    @Test fun interiorInputDoesNotGrantMutationButLosingPriorPriceCapabilityHoldsItsDraft() {
        val header=header()
        val initial=QuotationDrafts.grant(header,owner,id,3,"interior",start,true)!!
        val input=JSONObject().put("form",JSONObject().put("entry",JSONObject().put("room","Kitchen").put("rate","200")))
        val data=saved(empty(),"interior",input,initial)
        header.getJSONObject("quotationAccess").getJSONObject("permissions").put("price",false)
        val reduced=QuotationDrafts.grant(header,owner,id,3,"interior",start,true)!!
        assertTrue(QuotationDrafts.view(storage,"interior",3,data,reduced).getBoolean("conflict"))
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.save(storage,"interior",3,data,reduced,token(data,"interior",initial),input)}
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.submit(storage,"interior",3,data,initial,token(data,"interior",initial),first,JSONObject())}
        val blank=empty()
        assertEquals(input.toString(),saved(blank,"interior",input,reduced).getJSONObject("sections").getJSONObject("interior").getJSONObject("values").toString())
    }

    @Test fun staleVersionAndLostDiscountKeepTextReadableButBlockSavingOrConversion() {
        val data=saved();val before=data.toString()
        for(current in listOf(grant(4),grant(discount=false))) {
            val view=QuotationDrafts.view(storage,"terms",3,data,current)
            assertTrue(view.getBoolean("conflict"))
            assertEquals(values().toString(),view.getJSONObject("values").toString())
            assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.save(storage,"terms",3,data,current,token(data),values("Overwrite"))}
            assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.submit(storage,"terms",3,data,current,view.getString("token"),first,JSONObject())}
        }
        assertEquals(before,data.toString())
        val original=JSONObject().put("kind","none").put("value","0")
        assertTrue(QuotationDrafts.discountAllowed("terms",values(),grant(discount=false)){original})
        val changed=values().apply {
            getJSONObject("form").getJSONObject("discount").put("value","10")
            getJSONObject("conditions").getJSONObject("discount").put("value","10")
        }
        assertFalse(QuotationDrafts.discountAllowed("terms",changed,grant(discount=false)){original})
        assertTrue(QuotationDrafts.discountAllowed("terms",changed,grant()){error("Discount capability needs no substitution")})
    }

    @Test fun independentSubmissionsPreserveBothOriginalFormsAndRetryKeepsOneOperation() {
        val data=saved(saved(),"payments",payments())
        val before=data.toString();val termsToken=token(data)
        val firstSave=QuotationDrafts.submit(storage,"terms",3,data,grant(),termsToken,first,JSONObject())
        val secondSave=QuotationDrafts.submit(storage,"payments",3,firstSave.data,grant(),token(data,"payments"),second,firstSave.queue)
        assertEquals(before,data.toString())
        assertEquals(2,secondSave.queue.getJSONArray("rows").length())
        assertEquals(values().toString(),secondSave.data.getJSONObject("sections").getJSONObject("terms").getJSONObject("values").toString())
        assertEquals(payments().toString(),secondSave.data.getJSONObject("sections").getJSONObject("payments").getJSONObject("values").toString())
        val retry=QuotationDrafts.submit(storage,"terms",3,secondSave.data,grant(),termsToken,first,secondSave.queue)
        assertTrue(retry.already);assertEquals(2,retry.queue.getJSONArray("rows").length())
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.submit(storage,"terms",3,secondSave.data,grant(),termsToken,claim,secondSave.queue)}
        val tampered=copy(secondSave.queue)
        tampered.getJSONArray("rows").getJSONObject(0).getJSONObject("input").getJSONObject("conditions").put("inclusions","Other copy")
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.submit(storage,"terms",3,secondSave.data,grant(),termsToken,first,tampered)}
    }

    @Test fun uncertainDeliveryRetainsClaimAndFormsWithoutReplayingAnotherSection() {
        val saved=both()
        val sending=QuotationDrafts.claim(saved.data,saved.queue,first,claim,grant())
        assertTrue(sending.claimed)
        assertNull(DocumentSync.next(sending.queue.getJSONArray("rows")))
        val uncertain=QuotationDrafts.resolve(sending.data,sending.queue,first,claim,JSONObject())
        assertFalse(uncertain.acknowledged)
        assertEquals("review",uncertain.row.getString("state"))
        assertNull(DocumentSync.next(uncertain.queue.getJSONArray("rows")))
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.claim(uncertain.data,uncertain.queue,second,root,grant())}
        assertEquals(values().toString(),uncertain.data.getJSONObject("sections").getJSONObject("terms").getJSONObject("values").toString())
        assertEquals(payments().toString(),uncertain.data.getJSONObject("sections").getJSONObject("payments").getJSONObject("values").toString())
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.resolve(sending.data,sending.queue,first,root,JSONObject())}
    }

    @Test fun acknowledgementKeepsTheOriginalVersionAndHoldsASecondOlderSection() {
        val saved=both()
        val sending=QuotationDrafts.claim(saved.data,saved.queue,first,claim,grant())
        val confirmed=QuotationDrafts.resolve(sending.data,sending.queue,first,claim,JSONObject().put("ok",true).put("id",id).put("version",4))
        assertTrue(confirmed.acknowledged)
        assertEquals("done",confirmed.row.getString("state"))
        assertEquals(3,confirmed.row.getJSONObject("input").getInt("version"))
        assertEquals(4,confirmed.row.getInt("acknowledgedVersion"))
        assertEquals(3,confirmed.data.getJSONObject("sections").getJSONObject("terms").getInt("version"))
        val next=QuotationDrafts.claim(confirmed.data,confirmed.queue,second,root,grant())
        assertFalse(next.claimed);assertEquals("review",next.row.getString("state"))
        assertEquals(payments().toString(),next.data.getJSONObject("sections").getJSONObject("payments").getJSONObject("values").toString())
        assertTrue(QuotationDrafts.view(storage,"payments",4,next.data,grant(4)).getBoolean("conflict"))
        val pruned=copy(confirmed.queue).put("rows",JSONArray().put(confirmed.queue.getJSONArray("rows").getJSONObject(1)))
        assertFalse(QuotationDrafts.claim(confirmed.data,pruned,second,root,grant()).claimed)
        val receiptOnly=copy(confirmed.data).apply {remove("acknowledgedVersion")}
        assertFalse(QuotationDrafts.claim(receiptOnly,pruned,second,root,grant()).claimed)
    }

    @Test fun acknowledgedSectionCanExplicitlyArchiveAndStartCurrentWithoutChangingAnotherSection() {
        val saved=both();val sending=QuotationDrafts.claim(saved.data,saved.queue,first,claim,grant())
        val confirmed=QuotationDrafts.resolve(sending.data,sending.queue,first,claim,JSONObject().put("ok",true).put("id",id).put("version",4))
        val current=grant(4)
        val reviewed=QuotationDrafts.token(storage,"terms",4,confirmed.data,current)
        val next=QuotationDrafts.restart(storage,"terms",4,confirmed.data,current,reviewed,root,values("Current server terms"))
        val archived=QuotationDrafts.archived(owner,menu,id,"terms",next.archive!!.getString("fingerprint"),next.archive!!)
        assertEquals(values().toString(),archived.getJSONObject("values").toString())
        assertEquals(first,archived.getJSONObject("submission").getString("key"))
        assertEquals(3,archived.getInt("version"))
        assertEquals(4,next.data.getJSONObject("sections").getJSONObject("terms").getInt("version"))
        assertFalse(next.data.getJSONObject("sections").getJSONObject("terms").has("submission"))
        assertEquals(confirmed.data.getJSONObject("sections").getJSONObject("payments").toString(),next.data.getJSONObject("sections").getJSONObject("payments").toString())
        assertTrue(QuotationDrafts.restart(storage,"terms",4,next.data,current,reviewed,root,values("Current server terms")).already)
        val changed=QuotationDrafts.save(storage,"terms",4,next.data,current,QuotationDrafts.token(storage,"terms",4,next.data,current),values("New explicit edit"))
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.restart(storage,"terms",4,changed,current,reviewed,root,values("Current server terms"))}
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.restart(storage,"payments",4,confirmed.data,current,
            QuotationDrafts.token(storage,"payments",4,confirmed.data,current),root,payments("Server payments"))}
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.restart(storage,"terms",3,confirmed.data,grant(),token(confirmed.data),root,values())}
        val corrupt=copy(next.archive!!).put("raw",copy(archived).put("version",2).toString())
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.archived(owner,menu,id,"terms",next.archive!!.getString("fingerprint"),corrupt)}
        val pruned=copy(confirmed.queue).put("rows",JSONArray().put(confirmed.queue.getJSONArray("rows").getJSONObject(1)))
        assertFalse(QuotationDrafts.claim(next.data,pruned,second,root,grant()).claimed)
    }

    @Test fun mismatchedSuccessCannotEraseTheClaimedPayloadOrInventAnAcknowledgement() {
        val saved=submitted();val sending=QuotationDrafts.claim(saved.data,saved.queue,first,claim,grant())
        for(result in listOf(
            JSONObject().put("ok",true).put("id",root).put("version",4),
            JSONObject().put("ok",true).put("id",id).put("version",3),
            JSONObject().put("ok",true).put("id",id).put("version","4"),
            JSONObject().put("ok","true").put("id",id).put("version",4)
        )) {
            val next=QuotationDrafts.resolve(sending.data,sending.queue,first,claim,result)
            assertFalse(next.acknowledged);assertEquals("review",next.row.getString("state"))
            assertEquals(sending.row.getJSONObject("input").toString(),next.row.getJSONObject("input").toString())
            assertEquals(values().toString(),next.data.getJSONObject("sections").getJSONObject("terms").getJSONObject("values").toString())
        }
    }

    @Test fun genericRowWritesCannotCreateReplaceOrDropUnconfirmedSectionEvidence() {
        val saved=submitted();val row=saved.row;val prior=saved.queue.getJSONArray("rows")
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.merge(JSONArray(),JSONArray().put(row)){true}}
        val changed=copy(row).put("state","pending").apply {getJSONObject("input").getJSONObject("conditions").put("inclusions","Replaced")}
        assertThrows(IllegalArgumentException::class.java) {QuotationDrafts.merge(prior,JSONArray().put(changed)){true}}
        assertEquals(row.toString(),QuotationDrafts.merge(prior,JSONArray()){true}.getJSONObject(0).toString())
        val quote=JSONObject().put("key",root).put("kind","quote").put("state","draft").put("input",JSONObject())
        val merged=QuotationDrafts.merge(prior,JSONArray().put(quote)){it.optString("kind")=="quote"}
        assertEquals(2,merged.length());assertEquals(row.toString(),merged.getJSONObject(0).toString())
    }

    @Test fun lateFailureAndStaleDocumentCasKeepBothSectionsAndNeverHalfQueueASubmission() {
        val app=RuntimeEnvironment.getApplication()
        val folder=File(app.noBackupFilesDir,UUID.randomUUID().toString()).apply {mkdirs()}
        fun legacy(key:String)=AtomicFile(File(folder,LocalWork.digest(key)))
        val queueKey=EditorRecovery.store(owner,menu)
        WorkspaceDb(app,File(folder,"sections.sqlite")).use {db->
            val data=saved(saved(),"payments",payments())
            assertTrue(db.editorTransaction(mapOf(storage to ""),mapOf(storage to data),::legacy,{true}){_,bytes->bytes})
            val before=db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}
            val pending=QuotationDrafts.submit(storage,"terms",3,before.value,grant(),token(before.value),first,JSONObject())
            val expected=mapOf(storage to before.stamp,queueKey to "")
            val writes=linkedMapOf(storage to pending.data,queueKey to pending.queue)
            assertThrows(IllegalStateException::class.java) {
                db.editorTransaction(expected,writes,::legacy,{true}){key,bytes->if(key==queueKey)error("Interrupted queue write") else bytes}
            }
            assertEquals(data.toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.toString())
            assertEquals(0,db.editorSnapshot(queueKey,legacy(queueKey)){_,bytes->bytes}.value.length())
            val newer=saved(data,"payments",payments("Newer payment text"))
            assertTrue(db.editorTransaction(mapOf(storage to before.stamp),mapOf(storage to newer),::legacy,{true}){_,bytes->bytes})
            assertFalse(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            assertEquals(newer.toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.toString())
            assertEquals(0,db.editorSnapshot(queueKey,legacy(queueKey)){_,bytes->bytes}.value.length())
            val current=db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}
            val retry=QuotationDrafts.submit(storage,"terms",3,current.value,grant(),token(before.value),first,JSONObject())
            var active=true
            assertThrows(IllegalStateException::class.java) {
                db.editorTransaction(mapOf(storage to current.stamp,queueKey to ""),mapOf(storage to retry.data,queueKey to retry.queue),::legacy,{active}){_,bytes->active=false;bytes}
            }
            assertEquals(newer.toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.toString())
            assertTrue(db.editorTransaction(mapOf(storage to current.stamp,queueKey to ""),mapOf(storage to retry.data,queueKey to retry.queue),::legacy,{true}){_,bytes->bytes})
            assertEquals(1,db.editorSnapshot(queueKey,legacy(queueKey)){_,bytes->bytes}.value.getJSONArray("rows").length())
            assertEquals(payments("Newer payment text").toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value
                .getJSONObject("sections").getJSONObject("payments").getJSONObject("values").toString())
        }
    }

    @Test fun archivedRestartCommitsTheRetainedBodyAndNewSectionTogetherOrKeepsTheAcknowledgedCopy() {
        val saved=both();val sending=QuotationDrafts.claim(saved.data,saved.queue,first,claim,grant())
        val done=QuotationDrafts.resolve(sending.data,sending.queue,first,claim,JSONObject().put("ok",true).put("id",id).put("version",4))
        val next=QuotationDrafts.restart(storage,"terms",4,done.data,grant(4),QuotationDrafts.token(storage,"terms",4,done.data,grant(4)),root,values("Current terms"))
        val app=RuntimeEnvironment.getApplication()
        val folder=File(app.noBackupFilesDir,UUID.randomUUID().toString()).apply {mkdirs()}
        fun legacy(key:String)=AtomicFile(File(folder,LocalWork.digest(key)))
        val archive="$storage:archive:${next.archiveId}"
        WorkspaceDb(app,File(folder,"restart.sqlite")).use {db->
            assertTrue(db.editorTransaction(mapOf(storage to ""),mapOf(storage to done.data),::legacy,{true}){_,bytes->bytes})
            val original=db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}
            val expected=mapOf(storage to original.stamp,archive to "")
            val writes=linkedMapOf(storage to next.data,archive to next.archive!!)
            assertThrows(IllegalStateException::class.java) {
                db.editorTransaction(expected,writes,::legacy,{true}){key,bytes->if(key==archive)error("Archive write interrupted") else bytes}
            }
            assertEquals(done.data.toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.toString())
            assertEquals(0,db.editorSnapshot(archive,legacy(archive)){_,bytes->bytes}.value.length())
            assertTrue(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            assertFalse(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            val retained=db.editorSnapshot(archive,legacy(archive)){_,bytes->bytes}.value
            assertEquals(values().toString(),QuotationDrafts.archived(owner,menu,id,"terms",retained.getString("fingerprint"),retained).getJSONObject("values").toString())
            assertEquals(payments().toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.getJSONObject("sections").getJSONObject("payments").getJSONObject("values").toString())
        }
    }
}
