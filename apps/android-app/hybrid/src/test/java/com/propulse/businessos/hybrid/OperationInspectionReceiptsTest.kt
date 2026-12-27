package com.propulse.businessos.hybrid

import android.app.Application
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationInspectionReceiptsTest {
    private val f=InspectionFixture
    private fun matches(op:String,receipt:JSONObject)=f.preparation(op).let {OperationInspectionCommands.receipt(f.owner,it.getJSONObject("command"),f.submission,receipt,it.getJSONObject("source"))}
    @Test fun allSharedPhysicalReceiptsAndApprovalWitnessHaveExactNativeParity() {
        for(op in OperationInspectionSources.operations)assertTrue(op,matches(op,f.receipt(op)))
        val approved=f.receipt(OperationInspectionSources.APPROVE);val witness=approved.getJSONObject("result").getJSONObject("documentWitness");assertEquals(approved.getJSONObject("result").getJSONObject("documentCommitment").getString("sha256"),LocalWork.digest("operation-inspection-document-v1\n"+witness.getString("nonce")+"\n"+witness.getString("inputsText")))
    }
    @Test fun wrongSubmissionRawFieldsTargetActorAndExtraPhysicalFieldsNeverAcknowledge() {
        for(op in OperationInspectionSources.operations) {val wrong=f.receipt(op).put("submissionId",f.claim);assertFalse(matches(op,wrong));val changed=f.receipt(op);changed.getJSONObject("values").put("notes","Altered raw");assertFalse(matches(op,changed));val target=f.receipt(op);target.getJSONObject("target").put("context",f.claim+":"+"d".repeat(32));assertFalse(matches(op,target));val row=f.receipt(op);row.getJSONObject("result").getJSONObject("record").put("unexpected",true);assertFalse(matches(op,row));assertFalse(OperationInspectionCommands.receipt(f.claim+":"+f.org,f.preparation(op).getJSONObject("command"),f.submission,f.receipt(op),f.preparation(op).getJSONObject("source")))}
    }
    @Test fun everyUnchangedPhysicalRecordFieldIsBoundToTheCapturedRow() {
        for(op in listOf(OperationInspectionSources.SAVE,OperationInspectionSources.APPROVE))for((field,value) in listOf("created_by" to f.claim,"number" to "INSP-different","inspection_date" to "2026-12-25","inspector_id" to f.claim,"area_id" to f.ids.getString("area"),"work_package_id" to f.ids.getString("package"),"predecessor_id" to f.ids.getString("predecessor"))) {val receipt=f.receipt(op);val row=receipt.getJSONObject("result").getJSONObject("record");row.put(field,value);row.optJSONObject("document_snapshot")?.let {doc->if(field=="number")doc.put("number",value);if(field=="inspection_date")doc.put("date",value)};assertFalse("$op $field",matches(op,receipt))}
    }
    @Test fun approvalWitnessBindsHiddenDocumentInputsAndExactTextBytes() {
        val op=OperationInspectionSources.APPROVE
        val receipt=f.receipt(op);val witness=receipt.getJSONObject("result").getJSONObject("documentWitness");witness.put("inputsText",witness.getString("inputsText")+" ");assertFalse(matches(op,receipt))
        val changed=f.receipt(op);changed.getJSONObject("result").getJSONObject("documentWitness").put("nonce","b".repeat(64));assertFalse(matches(op,changed))
        val doc=f.receipt(op);doc.getJSONObject("result").getJSONObject("record").getJSONObject("document_snapshot").getJSONObject("business").put("name","Wrong private header");assertFalse(matches(op,doc))
        val current=f.preparation(op).getJSONObject("source");assertFalse(current.has("documentInputs"));assertFalse(current.toString().contains("Fixture Company"));assertFalse(current.toString().contains("Current inspector"))
    }
    @Test fun approvalAndCreationTimestampsFollowTheCanonicalSingleCommit() {
        val created=f.receipt();created.getJSONObject("result").getJSONObject("record").put("updated_at","2026-12-24T11:00:00+00:00");assertFalse(matches(OperationInspectionSources.CREATE,created))
        val approved=f.receipt(OperationInspectionSources.APPROVE);approved.getJSONObject("result").getJSONObject("record").put("approved_at","2026-12-24T11:00:00+00:00");assertFalse(matches(OperationInspectionSources.APPROVE,approved))
    }
    @Test fun blankTopNotesRetainSavedTextAndBlankChecklistNotesClearTheirOwnItems() {
        val op=OperationInspectionSources.SAVE;val p=f.preparation(op);val source=p.getJSONObject("source");source.getJSONObject("record").getJSONArray("checklist").getJSONObject(0).put("note","Old checklist note");val values=p.getJSONObject("values").put("notes","");values.getJSONArray("results").getJSONObject(0).put("note","");val id=f.identity(op);val target=OperationInspectionSources.selected(id,source.getJSONObject("target"));val command=OperationInspectionCommands.derive(target,values)
        val receipt=f.receipt(op).put("values",values);assertTrue(OperationInspectionCommands.receipt(f.owner,command,f.submission,receipt,source));val actual=receipt.getJSONObject("result").getJSONObject("record");assertEquals("Saved inspection notes",actual.getString("notes"));assertEquals("",actual.getJSONArray("checklist").getJSONObject(0).getString("note"))
    }
    @Test fun reinspectionCopiesItsPredecessorsFrozenDefinitionWhileRequiringTheCurrentTemplate() {
        val context=f.context();val current=context.getJSONObject("choices").getJSONArray("templates").getJSONObject(0);current.getJSONObject("proof").put("version",2);current.getJSONObject("body").getJSONObject("snapshot").put("version",2).put("name","Changed active template")
        val values=f.values().put("predecessor_id",f.ids.getString("predecessor"));val grant=f.grant(values=values,context=context);assertTrue(grant.accepts(values));val source=grant.source(values)!!;val target=grant.target(values)!!;val command=OperationInspectionCommands.derive(target,values)
        val receipt=f.receipt().put("target",target.publicJson()).put("values",values);receipt.getJSONObject("result").getJSONObject("record").put("predecessor_id",f.ids.getString("predecessor"));assertTrue(OperationInspectionCommands.receipt(f.owner,command,f.submission,receipt,source))
        receipt.getJSONObject("result").getJSONObject("record").getJSONObject("template_snapshot").put("name","Changed active template");assertFalse(OperationInspectionCommands.receipt(f.owner,command,f.submission,receipt,source))
    }
    @Test fun paddedCodepointTitlesAndLabelsKeepTheirExactFrozenBytes() {
        val context=f.context();val template=context.getJSONObject("choices").getJSONArray("templates").getJSONObject(0).getJSONObject("body").getJSONObject("snapshot");template.put("name"," "+"😀".repeat(200)+" ");template.getJSONArray("checklist").getJSONObject(0).put("label"," "+"😀".repeat(300)+" ")
        val grant=f.grant(context=context);assertTrue(grant.accepts(f.values()));val frozen=grant.review()!!.getJSONObject("fragments").getJSONObject("template").getJSONObject("body").getJSONObject("snapshot");assertEquals(template.getString("name"),frozen.getString("name"));template.put("name","😀".repeat(201));assertThrows(Exception::class.java) {OperationInspectionSources.context(context)}
    }
}
