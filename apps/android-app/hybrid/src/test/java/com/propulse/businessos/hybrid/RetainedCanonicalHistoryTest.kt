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
class RetainedCanonicalHistoryTest {
    /** Rehydrate the exact shape written by an older native validator. */
    private fun historical(data:JSONObject,queue:JSONObject,values:JSONObject) {
        data.getJSONObject("slot").put("values",JSONObject(values.toString())).getJSONObject("submission").put("fingerprint",EditorRecovery.fingerprint(values))
        queue.getJSONArray("rows").getJSONObject(0).getJSONObject("input").put("values",JSONObject(values.toString()))
    }
    private fun held(row:JSONObject,marker:String) {
        assertEquals("review",row.getString("state"));assertFalse(row.has("claim"));assertFalse(row.getJSONObject(marker).has("receiptVersion"))
    }
    private fun same(expected:JSONObject,actual:JSONObject)=assertEquals(EditorRecovery.fingerprint(expected),EditorRecovery.fingerprint(actual))
    private fun unconfirmed()=JSONObject().put("ok",false).put("message","The original receipt remains unconfirmed.")
    private fun measure(label:String)=FieldFixture.values("measure").put("measurements",JSONArray().put(JSONObject().put("label",label).put("value","1").put("unit","mm")))

    @Test fun canonicalFieldBoundsCountCodePointsAndKeepTheSeparateByteCap() {
        val f=FieldFixture;val target=f.target(index=1000)
        val exact="a".repeat(1500)+"😀".repeat(500)
        assertEquals(exact,ProjectStageFieldCommands.payload(target,f.values().put("note",exact)).getString("note"))
        assertThrows(Exception::class.java){ProjectStageFieldCommands.payload(target,f.values().put("note",exact+"a"))}
        assertThrows(Exception::class.java){ProjectStageFieldCommands.payload(target,f.values().put("note","😀".repeat(2000)))}
        val activity=f.target(kind="activity")
        assertEquals("😀".repeat(2000),ProjectStageFieldCommands.payload(activity,f.values("done").put("note","😀".repeat(2000))).getString("note"))
        for((action,key,min,max) in listOf(Bound("assign","crew",0,120),Bound("skip","reason",10,1000),Bound("add_optional","title",3,200))) {
            val raw=f.values(action).put("reason","Verified site conditions").put("title","Optional work").put(key,"\u00a0"+"😀".repeat(max)+"\ufeff")
            val before=raw.toString();assertEquals("😀".repeat(max),ProjectStageFieldCommands.payload(target,raw).getString(key));assertEquals(before,raw.toString())
            assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(target,f.copy(raw).put(key,"😀".repeat(max)+"a"))}
            if(min>0)assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(target,f.copy(raw).put(key,"😀".repeat(min-1)))}
        }
    }
    private data class Bound(val action:String,val key:String,val min:Int,val max:Int)

    @Test fun canonicalMaterialAndCashBoundsAcceptExactCodePointMaximaAndRejectShortAstralText() {
        val m=MaterialFixture;val approved=m.target(status="approved")
        val outside=m.values("place_outside_order").put("reference","😀".repeat(500)).put("delivery_date","2026-12-23").put("delivery_window","evening")
        ProjectMaterialTransitionCommands.derive(approved,outside)
        for(text in listOf("😀😀","😀".repeat(500)+"a"))assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.derive(approved,m.copy(outside).put("reference",text))}
        val decision=m.values().put("decision_note","😀".repeat(1000));ProjectMaterialTransitionCommands.derive(m.target(),decision)
        for(text in listOf("😀😀","😀".repeat(1000)+"a"))assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.derive(m.target(),m.copy(decision).put("decision_note",text))}
        val f=ProcurementFixture;val target=f.target(operation=ProjectProcurementSources.CASH)
        val cash=f.values(target.operation).put("supplier","😀".repeat(200)).put("reference","😀".repeat(200)).put("note","😀".repeat(1500))
        val original=cash.toString();ProjectProcurementCommands.derive(target,cash);assertEquals(original,cash.toString())
        for((key,text) in listOf("supplier" to "😀","supplier" to "😀".repeat(201),"reference" to "😀".repeat(201),"note" to "😀😀","note" to "😀".repeat(1501)))
            assertThrows(Exception::class.java){ProjectProcurementCommands.derive(target,f.copy(cash).put(key,text))}
    }

    @Test fun oldFieldMinimumMismatchStaysReadableAndIsHeldBeforeClaimWhileAttemptedLookupRemainsExact() {
        val f=FieldFixture;val values=measure("😀");val normal=f.pending(f.raw(measure("😀😀")))
        historical(normal.data,normal.queue,values)
        val hold=ProjectStageFieldDrafts.claim(normal.data,normal.queue,f.operation,f.claim,f.grant())
        assertFalse(hold.claimed);held(hold.row,"projectStageField");assertTrue(ProjectStageFieldCancellation.neverDispatched(hold.data,hold.row))
        same(values,ProjectStageFieldDrafts.slot(hold.data)!!.getJSONObject("values"))
        val pending=f.pending(f.raw(measure("😀😀")));val sent=ProjectStageFieldDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant());assertTrue(sent.claimed)
        historical(sent.data,sent.queue,values);val row=sent.queue.getJSONArray("rows").getJSONObject(0);val input=row.getJSONObject("input")
        assertTrue(ProjectStageFieldDrafts.receiptReady(row));assertTrue(ProjectStageFieldCommands.original(input));assertFalse(ProjectStageFieldCommands.valid(input))
        same(input,ProjectStageFieldCommands.envelope(f.owner,input,f.operation,true).getJSONObject("input"))
        assertThrows(Exception::class.java){ProjectStageFieldCommands.envelope(f.owner,input,f.operation,false)}
        val review=ProjectStageFieldDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,unconfirmed())
        assertFalse(review.acknowledged);assertEquals("review",review.row.getString("state"));assertTrue(review.row.getJSONObject("projectStageField").has("receiptVersion"))
        same(values,ProjectStageFieldDrafts.slot(review.data)!!.getJSONObject("values"))
    }

    @Test fun oldMaterialMinimumMismatchKeepsCancellationAndReceiptRecoveryWithoutAnotherMutation() {
        val f=MaterialFixture;val values=f.values().put("decision_note","😀😀");val normal=f.pending()
        historical(normal.data,normal.queue,values);val hold=ProjectMaterialTransitionDrafts.claim(normal.data,normal.queue,f.operation,f.claim,f.grant())
        assertFalse(hold.claimed);held(hold.row,"projectMaterialTransition");assertTrue(ProjectMaterialTransitionCancellation.neverDispatched(hold.data,hold.row))
        same(values,ProjectMaterialTransitionDrafts.view(f.storage(),hold.data,f.grant(),f.evidence(hold.data,hold.queue)).getJSONObject("values"))
        val pending=f.pending();val sent=ProjectMaterialTransitionDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant());assertTrue(sent.claimed)
        historical(sent.data,sent.queue,values);val row=sent.queue.getJSONArray("rows").getJSONObject(0);val input=row.getJSONObject("input")
        assertTrue(ProjectMaterialTransitionDrafts.receiptReady(row));assertTrue(ProjectMaterialTransitionCommands.original(input));assertFalse(ProjectMaterialTransitionCommands.valid(input))
        same(input,ProjectMaterialTransitionCommands.envelope(f.owner,input,f.operation,true).getJSONObject("input"))
        assertThrows(Exception::class.java){ProjectMaterialTransitionCommands.envelope(f.owner,input,f.operation,false)}
        val review=ProjectMaterialTransitionDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,unconfirmed())
        assertFalse(review.acknowledged);assertEquals("review",review.row.getString("state"));same(values,ProjectMaterialTransitionDrafts.view(f.storage(),review.data,f.grant(),f.evidence(review.data,review.queue)).getJSONObject("values"))
    }

    @Test fun oldCashMinimumMismatchPreservesExactSupplierAndUncertainReceiptLookup() {
        val f=ProcurementFixture;val target=f.target(operation=ProjectProcurementSources.CASH);val values=f.values(target.operation).put("supplier","😀")
        val normal=f.pending(f.raw(f.values(target.operation),target));historical(normal.data,normal.queue,values)
        val hold=ProjectProcurementDrafts.claim(normal.data,normal.queue,f.operation,f.claim,f.grant(target))
        assertFalse(hold.claimed);held(hold.row,"projectProcurement");assertTrue(ProjectProcurementCancellation.neverDispatched(hold.data,hold.row))
        same(values,ProjectProcurementDrafts.view(f.storage(target),hold.data,f.grant(target),f.evidence(hold.data,hold.queue)).getJSONObject("values"))
        val pending=f.pending(f.raw(f.values(target.operation),target));val sent=ProjectProcurementDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(target));assertTrue(sent.claimed)
        historical(sent.data,sent.queue,values);val row=sent.queue.getJSONArray("rows").getJSONObject(0);val input=row.getJSONObject("input")
        assertTrue(ProjectProcurementDrafts.receiptReady(row));assertTrue(ProjectProcurementCommands.original(input));assertFalse(ProjectProcurementCommands.valid(input))
        same(input,ProjectProcurementCommands.envelope(f.owner,input,f.operation,true).getJSONObject("input"))
        assertThrows(Exception::class.java){ProjectProcurementCommands.envelope(f.owner,input,f.operation,false)}
        val review=ProjectProcurementDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,unconfirmed())
        assertFalse(review.acknowledged);assertEquals("review",review.row.getString("state"));same(values,ProjectProcurementDrafts.view(f.storage(target),review.data,f.grant(target),f.evidence(review.data,review.queue)).getJSONObject("values"))
    }

    @Test fun oldWorkflowMinimumMismatchRemainsAnOriginalButCannotAcquireANewClaim() {
        val f=SettingsFixture;val target=f.target("workflow");val values=f.values("workflow");values.getJSONArray("rows").getJSONObject(0).put("name","😀")
        val normal=f.pending(f.raw(f.values("workflow"),target));historical(normal.data,normal.queue,values)
        val hold=CompanySettingsDrafts.claim(normal.data,normal.queue,f.operation,f.claim,f.grant(target))
        assertFalse(hold.claimed);held(hold.row,"companySettings");assertTrue(CompanySettingsCancellation.neverDispatched(hold.data,hold.row))
        same(values,CompanySettingsDrafts.slot(hold.data)!!.getJSONObject("values"))
        val pending=f.pending(f.raw(f.values("workflow"),target));val sent=CompanySettingsDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(target));assertTrue(sent.claimed)
        historical(sent.data,sent.queue,values);val row=sent.queue.getJSONArray("rows").getJSONObject(0);val input=row.getJSONObject("input")
        assertTrue(CompanySettingsDrafts.receiptReady(row));assertTrue(CompanySettingsCommands.original(input));assertFalse(CompanySettingsCommands.valid(input))
        same(input,CompanySettingsCommands.envelope(f.owner,input,f.operation,true).getJSONObject("input"))
        assertThrows(Exception::class.java){CompanySettingsCommands.envelope(f.owner,input,f.operation,false)}
        val review=CompanySettingsDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,unconfirmed())
        assertFalse(review.acknowledged);assertEquals("review",review.row.getString("state"));same(values,CompanySettingsDrafts.slot(review.data)!!.getJSONObject("values"))
    }

    @Test fun correctedMinimumsDoNotHideOriginalsFromSavedWorkPolicyOrBackgroundSelection() {
        fun visible(owner:String,menu:String,now:Long,header:JSONObject,row:JSONObject) {
            fun policy(at:Long=now)=EditorAccess.Policy(owner,menu,"session",at,true,{header},{JSONObject()},{JSONObject()},{false},{true},{false})
            assertTrue(policy().allows(row))
            assertEquals(1,EditorAccess.visible(JSONArray().put(row),policy()::allows).length())
            assertEquals(row.getString("key"),DocumentSync.next(JSONArray().put(row),canWrite=policy()::allows)?.getString("key"))
            assertFalse(policy(now+OfflineGrant.DAY).allows(row))
        }
        val field=FieldFixture.pending(FieldFixture.raw(measure("😀😀"))).row
        field.getJSONObject("input").put("values",measure("😀"));assertFalse(ProjectStageFieldCommands.valid(field.getJSONObject("input")))
        visible(FieldFixture.owner,FieldFixture.menu,FieldFixture.now,FieldFixture.header(),field)
        val material=MaterialFixture.pending().row
        material.getJSONObject("input").getJSONObject("values").put("decision_note","😀😀");assertFalse(ProjectMaterialTransitionCommands.valid(material.getJSONObject("input")))
        visible(MaterialFixture.owner,MaterialFixture.menu,MaterialFixture.now,MaterialFixture.header(),material)
        val cashTarget=ProcurementFixture.target(operation=ProjectProcurementSources.CASH)
        val cash=ProcurementFixture.pending(ProcurementFixture.raw(ProcurementFixture.values(cashTarget.operation),cashTarget)).row
        cash.getJSONObject("input").getJSONObject("values").put("supplier","😀");assertFalse(ProjectProcurementCommands.valid(cash.getJSONObject("input")))
        visible(ProcurementFixture.owner,ProcurementFixture.menu,ProcurementFixture.now,ProcurementFixture.header(),cash)
        val settingsTarget=SettingsFixture.target("workflow")
        val settings=SettingsFixture.pending(SettingsFixture.raw(SettingsFixture.values("workflow"),settingsTarget)).row
        settings.getJSONObject("input").getJSONObject("values").getJSONArray("rows").getJSONObject(0).put("name","😀");assertFalse(CompanySettingsCommands.valid(settings.getJSONObject("input")))
        visible(SettingsFixture.owner,SettingsFixture.menu,SettingsFixture.now,SettingsFixture.header(SettingsFixture.module(JSONArray().put(SettingsFixture.source(settingsTarget)))),settings)
    }
}
