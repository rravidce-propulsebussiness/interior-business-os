package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

internal object InspectionCapacityFixture {
    private val f=InspectionFixture
    fun context(padding:Int=450000,largeChoices:Boolean=true):JSONObject {
        val context=f.context()
        context.getJSONArray("records").getJSONObject(0).getJSONObject("record").getJSONObject("template_snapshot").put("name"," ".repeat(padding)+"Frozen inspection")
        val template=context.getJSONObject("choices").getJSONArray("templates").getJSONObject(0)
        template.getJSONObject("proof").put("version",2)
        template.getJSONObject("body").getJSONObject("snapshot").put("version",2).put("name",(if(largeChoices)" ".repeat(padding) else "")+"Current inspection")
        OperationInspectionSources.context(context);return context
    }
    fun grant(context:JSONObject,operation:String=OperationInspectionSources.SAVE)=f.grant(f.identity(operation),f.values(operation),context)
    fun prepared(context:JSONObject,operation:String=OperationInspectionSources.SAVE):JSONObject {
        val id=f.identity(operation);val grant=grant(context,operation);val empty=f.empty(id);val evidence=OperationInspectionCommands.Evidence()
        val raw=OperationInspectionDrafts.save(f.storage(id),empty,grant,evidence,OperationInspectionDrafts.token(f.storage(id),empty,grant,evidence),f.values(operation))
        return OperationInspectionDrafts.review(f.storage(id),raw,grant,evidence,OperationInspectionDrafts.token(f.storage(id),raw,grant,evidence),grant.review()!!).data
    }
    fun pending(context:JSONObject,operation:String=OperationInspectionSources.SAVE):OperationInspectionDrafts.Submission {
        val id=f.identity(operation);val data=prepared(context,operation);val grant=grant(context,operation);val queue=OperationInspectionDrafts.retain(JSONObject(),id.projectId,id.sourceId)
        return OperationInspectionDrafts.submit(f.storage(id),f.selected(data),data,grant,OperationInspectionDrafts.token(f.storage(id),data,grant,OperationInspectionCommands.Evidence()),f.submission,queue)
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationInspectionBudgetTest {
    private val f=InspectionFixture
    @Test fun aCompleteNearLimitContextFallsBackWithoutTruncatingOriginalEvidence() {
        val context=InspectionCapacityFixture.context();val id=f.identity(OperationInspectionSources.SAVE)
        assertTrue(OperationPlanSnapshots.compactBytes(context) in 900000..OperationInspectionSources.MAX_CONTEXT_BYTES)
        val data=InspectionCapacityFixture.prepared(context);val grant=InspectionCapacityFixture.grant(context)
        val shown=OperationInspectionDrafts.view(f.storage(id),data,grant,OperationInspectionCommands.Evidence())
        assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canReview"));assertFalse(shown.getBoolean("canSubmit"));assertFalse(shown.getBoolean("canStartCurrent"))
        assertTrue(shown.getBoolean("conflict"));assertEquals(OperationInspectionBudget.MESSAGE,shown.getString("message"))
        for(key in listOf("currentValues","currentReview","currentSource","currentTarget"))assertTrue(shown.isNull(key))
        for(key in OperationInspectionSources.categories)assertTrue(shown.getJSONObject("currentChoices").isNull(key))
        f.same(data.getJSONObject("slot").getJSONObject("review"),shown.getJSONObject("review"));f.same(data.getJSONObject("slot").getJSONObject("source"),shown.getJSONObject("source"))
        assertTrue(OperationInspectionBudget.fits(shown))
    }
    @Test fun capacityFallbackStillSavesRawFieldsAndPreservesTheCapturedReview() {
        val context=InspectionCapacityFixture.context();val id=f.identity(OperationInspectionSources.SAVE);val data=InspectionCapacityFixture.prepared(context);val grant=InspectionCapacityFixture.grant(context)
        val before=OperationInspectionDrafts.view(f.storage(id),data,grant,OperationInspectionCommands.Evidence())
        val values=f.values(id.operation).put("notes"," Exact raw after capacity fallback \ud800 ")
        val saved=OperationInspectionDrafts.save(f.storage(id),data,grant,OperationInspectionCommands.Evidence(),before.getString("token"),values)
        f.same(values,saved.getJSONObject("slot").getJSONObject("values"));f.same(data.getJSONObject("slot").getJSONObject("review"),saved.getJSONObject("slot").getJSONObject("review"))
        val reopened=JSONObject(String(JsonUtf8.bytes(saved),Charsets.UTF_8));f.same(saved,reopened)
        assertTrue(OperationInspectionDrafts.view(f.storage(id),reopened,grant,OperationInspectionCommands.Evidence()).getBoolean("canSave"))
    }
    @Test fun capacityHeldReviewCannotQueueEvenWithTheOriginalCompleteTarget() {
        val context=InspectionCapacityFixture.context();val id=f.identity(OperationInspectionSources.SAVE);val data=InspectionCapacityFixture.prepared(context);val grant=InspectionCapacityFixture.grant(context)
        val before=data.toString();val queue=OperationInspectionDrafts.retain(JSONObject(),id.projectId,id.sourceId)
        assertThrows(Exception::class.java) {OperationInspectionDrafts.submit(f.storage(id),f.selected(data),data,grant,OperationInspectionDrafts.token(f.storage(id),data,grant,OperationInspectionCommands.Evidence()),f.submission,queue)}
        assertEquals(before,data.toString());assertFalse(queue.has("rows"))
    }
    @Test fun byteAwareHistoryKeepsEveryVerifiedOriginalForTheNextPage() {
        var context=InspectionCapacityFixture.context(450000,false);val id=f.identity(OperationInspectionSources.SAVE);var data=InspectionCapacityFixture.prepared(context)
        val verified=mutableListOf<JSONObject>()
        for(version in 2..4) {
            context=f.copy(context);val entry=context.getJSONArray("records").getJSONObject(0);entry.getJSONObject("record").put("version",version)
            for(field in listOf("save","approve"))entry.getJSONObject(field).getJSONObject("target").put("version",version).put("context",f.project+":"+version.toString().repeat(32))
            val grant=InspectionCapacityFixture.grant(context)
            val reviewed=OperationInspectionDrafts.review(f.storage(id),data,grant,OperationInspectionCommands.Evidence(),OperationInspectionDrafts.token(f.storage(id),data,grant,OperationInspectionCommands.Evidence()),grant.review()!!)
            val meta=reviewed.data.getJSONObject("archives").getJSONObject(reviewed.archiveId)
            OperationInspectionBudget.history(reviewed.data,reviewed.archiveId,meta,reviewed.archive!!)
            verified.add(OperationInspectionDrafts.historyItem(reviewed.data,reviewed.archiveId,meta,reviewed.archive));data=reviewed.data
        }
        val first=JSONArray();var cursor=0
        while(cursor<verified.size && OperationInspectionBudget.append(first,verified[cursor]) {items->id.json().put("supported",true).put("history",JSONObject().put("items",items).put("nextCursor",(cursor+1).toString()))})cursor++
        assertEquals(2,first.length());assertEquals(2,cursor)
        val second=JSONArray();assertTrue(OperationInspectionBudget.append(second,verified[cursor]) {items->id.json().put("supported",true).put("history",JSONObject().put("items",items).put("nextCursor",JSONObject.NULL))})
        f.same(verified[2],second.getJSONObject(0));f.same(verified[0],first.getJSONObject(0))
    }
    @Test fun oversizedExactReceiptFailsBeforeEitherOriginalOrQueueChanges() {
        val operation=OperationInspectionSources.APPROVE;val context=InspectionCapacityFixture.context(450000,false)
        val receipt=f.receipt(operation);val witness=receipt.getJSONObject("result").getJSONObject("documentWitness")
        val inputs=JSONObject(witness.getString("inputsText"));inputs.getJSONObject("header").getJSONObject("business").put("logo_data_uri","data:image/png;base64,"+"a".repeat(450000))
        witness.put("inputsText",inputs.toString())
        val commitment=JSONObject().put("version",1).put("sha256",LocalWork.digest("operation-inspection-document-v1\n"+witness.getString("nonce")+"\n"+witness.getString("inputsText")))
        context.getJSONArray("records").getJSONObject(0).getJSONObject("approve").put("documentCommitment",commitment)
        receipt.getJSONObject("result").put("documentCommitment",commitment)
        val record=receipt.getJSONObject("result").getJSONObject("record")
        val name=context.getJSONArray("records").getJSONObject(0).getJSONObject("record").getJSONObject("template_snapshot").getString("name")
        record.getJSONObject("template_snapshot").put("name",name)
        record.getJSONObject("document_snapshot").put("type",name).put("business",inputs.getJSONObject("header").getJSONObject("business"))
        val pending=InspectionCapacityFixture.pending(context,operation)
        val sent=OperationInspectionDrafts.claim(pending.data,pending.queue,f.submission,f.claim,InspectionCapacityFixture.grant(context,operation))
        assertTrue(sent.claimed);assertTrue(OperationInspectionCommands.receipt(f.owner,sent.row.getJSONObject("input"),f.submission,receipt,sent.data.getJSONObject("slot").getJSONObject("source")))
        assertTrue(OperationInspectionBudget.fits(receipt));val data=sent.data.toString();val queue=sent.queue.toString()
        assertThrows(Exception::class.java) {OperationInspectionDrafts.resolve(sent.data,sent.queue,f.submission,f.claim,receipt)}
        assertEquals(data,sent.data.toString());assertEquals(queue,sent.queue.toString())
    }
}
