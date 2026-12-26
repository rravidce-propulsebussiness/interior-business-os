package com.propulse.businessos.hybrid

import android.app.Application
import android.content.Context
import android.net.Uri
import android.util.AtomicFile
import android.webkit.CookieManager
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
class CutlistLocalDraftsTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val parent="33333333-3333-4333-8333-333333333333"
    private val child="44444444-4444-4444-8444-444444444444"
    private val remote="55555555-5555-4555-8555-555555555555"
    private val token="66666666-6666-4666-8666-666666666666"
    private val other="77777777-7777-4777-8777-777777777777"
    private val now=12*OfflineGrant.DAY
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun rows(vararg values:JSONObject)=JSONArray(values.toList())
    private fun source(state:String="pending")=JSONObject().put("key",parent).put("kind","cutlist").put("label","Kitchen")
        .put("state",state).put("input",JSONObject().put("document",JSONObject().put("projectName","Kitchen").put("panels",JSONArray())))
    private fun draft(original:JSONObject=source())=JSONObject().put("key",child).put("kind","cutlist").put("label","Kitchen").put("state","draft")
        .put("input",JSONObject().put("localCutlistParent",parent).put("creation",copy(original.getJSONObject("input")))
            .put("editToken",token).put("document",JSONObject().put("projectName","Kitchen").put("panels",JSONArray().put(JSONObject().put("id","unfinished-panel")))))
    private fun changed(original:JSONObject)=copy(original).also {
        it.getJSONObject("input").put("editToken",UUID.randomUUID().toString()).put("controls",JSONObject().put("width",100.5)
            .put("unitDraft",JSONArray().put(JSONObject().put("name","Drawer – unfinished"))).put("selectedDraftId","panel-2").put("unitPickerOpen",true))
    }
    private fun done()=source("done").put("remote",remote).put("input",JSONObject().put("id",remote).put("version",1))
    private fun command()=JSONObject().put("action","promote").put("key",child).put("parent",parent).put("editToken",token).put("remote",remote).put("version",1)
    private fun merge(old:JSONArray,next:JSONArray,confirmed:Boolean=false)=CutlistLocalDrafts.merge(old,next,{true},true) {_,_->confirmed}
    private fun denied(action:()->Unit)=assertTrue(runCatching(action).isFailure)

    @Test fun firstChildPinsPriorCreationAndFurtherPanelsNeverReplaceTheSubmittedInput() {
        val original=source();val form=draft(original);val originalBytes=original.toString()
        val saved=merge(rows(original),rows(copy(original),form))
        assertEquals(2,saved.length());assertEquals(originalBytes,saved.getJSONObject(0).toString())
        assertTrue(CutlistLocalDrafts.readable(saved.getJSONObject(1),saved))
        val update=changed(form)
        val next=merge(saved,rows(copy(original),update))
        assertEquals(originalBytes,next.getJSONObject(0).toString())
        assertEquals(update.toString(),next.getJSONObject(1).toString())
        assertFalse(DocumentSync.ready(update))
        assertFalse(DocumentSync.ready(copy(update).put("state","pending")))
        assertEquals(parent,DocumentSync.next(next)?.getString("key"))
    }

    @Test fun missingFabricatedCompletedOrRecoveredParentsCannotIntroduceAChild() {
        val original=source();val form=draft(original)
        denied {merge(JSONArray(),rows(original,form))}
        denied {merge(rows(done()),rows(done(),form))}
        denied {merge(rows(copy(original).put("recovery",JSONObject())),rows(original,form))}
        val changedCreation=copy(form).also {it.getJSONObject("input").getJSONObject("creation").getJSONObject("document").put("projectName","Another project")}
        denied {merge(rows(original),rows(original,changedCreation))}
        val second=copy(form).put("key",other)
        denied {merge(rows(original),rows(original,form,second))}
        denied {CutlistLocalDrafts.merge(rows(original),rows(original,form),{true},false)}
        val occupied=source().put("key",child)
        denied {merge(rows(original,occupied),rows(original,form))}
        assertEquals(0,CutlistLocalDrafts.protectedKeys(rows(original)).size)
    }

    @Test fun genericWritesCannotDropRetargetPromoteOrReuseAStaleDraftToken() {
        val original=source();val form=draft(original);val saved=rows(original,form)
        val retained=merge(saved,JSONArray())
        assertEquals(setOf(parent,child),(0 until retained.length()).map {retained.getJSONObject(it).getString("key")}.toSet())
        assertEquals(setOf(parent,child),CutlistLocalDrafts.protectedKeys(saved))
        for(state in listOf("pending","sending","review","done"))denied {merge(saved,rows(original,copy(form).put("state",state)))}
        denied {merge(saved,rows(original,copy(form).put("kind","quote")))}
        val canonical=copy(form).also {it.put("input",JSONObject().put("cutlistParent",remote).put("version",1).put("editToken",token)
            .put("document",it.getJSONObject("input").getJSONObject("document")))}
        denied {merge(saved,rows(original,canonical))}
        val stale=copy(form).also {it.getJSONObject("input").getJSONObject("document").put("projectName","Changed in another editor")}
        denied {merge(saved,rows(original,stale))}
        val retarget=changed(form).also {it.getJSONObject("input").put("localCutlistParent",other)}
        denied {merge(rows(original,form,source().put("key",other)),rows(original,retarget,source().put("key",other)))}
        val deniedRows=CutlistLocalDrafts.merge(saved,JSONArray(),{false},true)
        assertEquals(saved.toString(),deniedRows.toString())
        denied {CutlistLocalDrafts.merge(saved,rows(original,changed(form)),{!CutlistLocalDrafts.marked(it)},true)}
    }

    @Test fun originalCreationHasOnlyClaimVerifiedReceiptOrHoldTransitions() {
        val original=source();val form=draft(original);val saved=rows(original,form)
        val sending=copy(original).put("state","sending").put("claim",other)
        assertEquals("sending",merge(saved,rows(sending,form)).getJSONObject(0).getString("state"))
        denied {merge(rows(sending,form),rows(original,form))}
        denied {merge(rows(sending),rows(original))}
        val uncertain=copy(original).put("state","review").put("error","Receipt was interrupted")
        assertEquals("review",merge(rows(sending,form),rows(uncertain,form)).getJSONObject(0).getString("state"))
        denied {merge(rows(uncertain,form),rows(original,form))}
        denied {merge(saved,rows(uncertain,form))}
        val different=copy(sending).also {it.getJSONObject("input").getJSONObject("document").put("panels",JSONArray().put("new submitted panel"))}
        denied {merge(saved,rows(different,form))}
        denied {merge(rows(original),rows(different))}
        denied {merge(rows(uncertain),rows(original))}
        denied {merge(rows(sending,form),rows(done(),form))}
        denied {merge(rows(sending),rows(done()))}
        val accepted=merge(rows(sending,form),rows(done(),form),true)
        assertTrue(CutlistLocalDrafts.readable(form,accepted))
        val continued=merge(accepted,rows(done(),changed(form)))
        assertEquals("draft",continued.getJSONObject(1).getString("state"))
        assertEquals(done().toString(),continued.getJSONObject(0).toString())
        denied {merge(accepted,rows(source(),form))}
        denied {merge(accepted,rows(done().put("remote",other),form))}
        denied {merge(rows(sending,form),rows(done().put("input",JSONObject().put("id",remote).put("version","1")),form))}
        val trimmed=merge(accepted,rows(form))
        assertTrue((0 until trimmed.length()).any {trimmed.getJSONObject(it).getString("key")==parent})
    }

    @Test fun visiblePanelChangesPreserveHiddenOriginalsAndBothNewFamilyGuards() {
        val original=source();val form=draft(original);val update=changed(form)
        val hidden=source().put("key",other).put("label","Another project's retained creation")
        fun legacy(key:String,action:String):JSONObject {
            return JSONObject().put("key",key).put("kind","record").put("state","pending")
                .put("input",JSONObject().put("section","operations").put("values",JSONObject().put("action",action)))
        }
        val administration=legacy("88888888-8888-4888-8888-888888888888","save_inventory_locations")
        val workOrder=legacy("99999999-9999-4999-8999-999999999999","work_order_create")
        val saved=rows(hidden,administration,original,workOrder,form)
        val before=saved.toString()
        fun visible(row:JSONObject)=row.optString("key") in setOf(parent,child)
        val merged=CutlistLocalDrafts.merge(saved,rows(copy(original),update),::visible,true)
        assertEquals(before,saved.toString())
        assertEquals(5,merged.length())
        val byId=(0 until merged.length()).map {merged.getJSONObject(it)}.associateBy {it.getString("key")}
        for(row in listOf(hidden,administration,original,workOrder))assertEquals(row.toString(),byId.getValue(row.getString("key")).toString())
        assertEquals(update.toString(),byId.getValue(child).toString())
        denied {CutlistLocalDrafts.merge(saved,rows(original,update,copy(hidden)),::visible,true)}
        for(retained in listOf(administration,workOrder)) {
            denied {CutlistLocalDrafts.merge(saved,rows(original,update,copy(retained).put("label","Rewritten original")),{true},true)}
            denied {CutlistLocalDrafts.merge(rows(original,form),rows(original,update,copy(retained)),{true},true)}
        }
    }

    @Test fun explicitPromotionKeepsExactRawControlsAndPanelsAndDoesNotQueueAnotherRequest() {
        val form=changed(draft()).also {it.getJSONObject("input").put("editToken",token)}
        val saved=rows(done(),form);val before=saved.toString()
        var checked=false
        val promoted=CutlistLocalDrafts.promote(saved,command(),{true}) {id,version,creation ->
            checked=true;id==remote && version==1L && EditorRecovery.fingerprint(creation)==EditorRecovery.fingerprint(source().getJSONObject("input"))
        }
        assertTrue(checked);assertEquals(before,saved.toString())
        assertEquals(done().toString(),promoted.rows.getJSONObject(0).toString())
        assertEquals(child,promoted.row.getString("key"));assertEquals("draft",promoted.row.getString("state"))
        val after=promoted.row.getJSONObject("input");val prior=form.getJSONObject("input")
        assertEquals(remote,after.getString("cutlistParent"));assertEquals(1,after.getInt("version"))
        assertEquals(prior.getJSONObject("document").toString(),after.getJSONObject("document").toString())
        assertEquals(prior.getJSONObject("controls").toString(),after.getJSONObject("controls").toString())
        assertFalse(after.has("localCutlistParent"));assertFalse(after.has("creation"));assertNotEquals(token,after.getString("editToken"))
        assertEquals(after.getString("editToken"),promoted.reply.getString("editToken"));assertTrue(promoted.reply.getBoolean("promoted"))
        assertNull(DocumentSync.next(promoted.rows))
    }

    @Test fun promotionRequiresFreshTokenMatchingReceiptCurrentGrantAndNoCompetingRemoteWork() {
        val saved=rows(done(),draft())
        for(change in listOf(command().put("key",other),command().put("parent",other),command().put("remote",other),
            command().put("editToken",other),command().put("version",2),command().put("version","1"),command().put("action","submit"),command().put("extra",true))) {
            denied {CutlistLocalDrafts.promote(saved,change,{true}) {_,_,_->true}}
        }
        denied {CutlistLocalDrafts.promote(rows(source("review"),draft()),command(),{true}) {_,_,_->true}}
        denied {CutlistLocalDrafts.promote(saved,command(),{false}) {_,_,_->true}}
        denied {CutlistLocalDrafts.promote(saved,command(),{CutlistLocalDrafts.marked(it)}) {_,_,_->true}}
        denied {CutlistLocalDrafts.promote(saved,command(),{true}) {_,_,_->false}}
        for(competing in listOf(source().put("key",remote),source().put("key",other).put("input",JSONObject().put("id",remote)),
            source("draft").put("key",other).put("input",JSONObject().put("cutlistParent",remote)))) {
            denied {CutlistLocalDrafts.promote(rows(done(),draft(),competing),command(),{true}) {_,_,_->true}}
        }
    }

    private fun project()=JSONObject().put("mobileScope",owner).put("version","a".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
        .put("options",JSONObject().put("module","cutlist").put("props",JSONObject().put("org",owner.substringAfter(':')).put("canEdit",true)
            .put("projects",JSONArray().put(JSONObject().put("id",remote).put("version",1).put("document",source().getJSONObject("input").getJSONObject("document"))))))

    @Test fun savedProjectProofRequiresExactOwnerGrantReceiptVersionAndOriginalDocument() {
        val creation=source().getJSONObject("input")
        fun allowed(data:JSONObject,at:Long=now)=CutlistLocalDrafts.currentProject(data,owner,remote,1,creation,at)
        assertTrue(allowed(project()))
        assertFalse(allowed(project(),now+OfflineGrant.DAY))
        assertFalse(allowed(project().put("mobileScope",owner.reversed())))
        assertFalse(allowed(project().put("version","invalid")))
        assertFalse(allowed(project().put("leaseMs",OfflineGrant.DAY*100)))
        for(edit in listOf<Any>(false,"true",JSONObject.NULL))assertFalse(allowed(project().also {it.getJSONObject("options").getJSONObject("props").put("canEdit",edit)}))
        assertFalse(allowed(project().also {it.getJSONObject("options").getJSONObject("props").put("org",other)}))
        for(revision in listOf<Any>(2,"1",0))assertFalse(allowed(project().also {it.getJSONObject("options").getJSONObject("props").getJSONArray("projects").getJSONObject(0).put("version",revision)}))
        assertFalse(allowed(project().also {it.getJSONObject("options").getJSONObject("props").getJSONArray("projects").getJSONObject(0).getJSONObject("document").put("projectName","Another submitted project")}))
    }

    @Test fun rowByRowRecoveryCannotSplitTheSourceAndUnfinishedPanelDraft() {
        val original=source();val form=draft();val saved=JSONObject().put("version",4).put("rows",rows(original,form));val before=saved.toString()
        for(row in listOf(original,form))denied {EditorRecovery.plan(owner,"a".repeat(64),"b".repeat(64),saved,JSONObject(),row)}
        assertEquals(before,saved.toString())
        assertFalse(RecoveryAccess.allowed(form,owner,now,{error("No source lookup may grant a split draft")},{JSONObject()},{true}))
        val otherSource=JSONObject().put("rows",rows(original))
        denied {EditorRecovery.plan(owner,"c".repeat(64),"b".repeat(64),otherSource,saved,original)}
    }

    @Test fun promotionRejectsOldOwnerAndMenuGenerationBeforeAnyQueueOrModuleRead() {
        val app=RuntimeEnvironment.getApplication();val account="${UUID.randomUUID()}:${UUID.randomUUID()}";val menu="a".repeat(64)
        val storage=EditorRecovery.store(account,menu);val module="$storage:quotation-options:module:cutlist"
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=cutlist-generation-fixture; Path=/")
        ChatFiles.bind(app,account);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",menu).commit()
        val db=WorkspaceDb.open(app)
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"cutlist-generation-${LocalWork.digest(key)}"))
        fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
        val values=mapOf(storage to JSONObject().put("rows",rows(done(),draft())),module to JSONObject().put("untouched","saved project"))
        assertTrue(db.editorTransaction(values.keys.associateWith {""},values,::legacy,{true}){_,bytes->bytes})
        val before=values.keys.associateWith {snapshot(it).stamp}
        try {
            for(generation in listOf<String?>(null,"",EditorRecovery.generation(EditorRecovery.store(account,"b".repeat(64))))) {
                val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",account).put("version",0).put("localCutlistDraft",command())
                if(generation!=null)request.put("generation",generation)
                val rejected=JSONObject(EditorStore.handle(app,account,request.toString(),Uri.parse("/dashboard/execution/cutlist/new#local-$parent")))
                assertFalse(rejected.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",rejected.getString("message"))
                assertEquals(before,values.keys.associateWith {snapshot(it).stamp})
            }
            val changedOwner=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put("version",0).put("generation",EditorRecovery.generation(storage)).put("localCutlistDraft",command())
            assertFalse(JSONObject(EditorStore.handle(app,account,changedOwner.toString(),Uri.parse("/dashboard/execution/cutlist/new#local-$parent"))).getBoolean("ok"))
            assertEquals(before,values.keys.associateWith {snapshot(it).stamp})
        } finally {
            for(key in values.keys)db.forget(key,legacy(key))
            app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }
}
