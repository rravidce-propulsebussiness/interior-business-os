package com.propulse.businessos.hybrid

import android.app.Application
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationStructureReceiptsTest {
    private val f=StructureFixture
    @Test fun structuralReceiptEnvelopeBindsTheOriginalRawTargetOwnerAndSeparateVersionAxes() {
        for(operation in OperationStructureSources.operations)for(creation in if(operation in OperationStructureSources.saves)listOf(true,false) else listOf(false)) {
            val command=f.command(operation,creation);val receipt=f.receipt(command)
            assertTrue(operation,OperationStructureCommands.receiptEnvelope(f.owner,command,f.submission,receipt))
            assertEquals(7,receipt.getJSONObject("result").getInt("planVersion"));assertEquals(2,receipt.getJSONObject("result").getInt("revisionVersion"))
        }
    }
    @Test fun wrongRecordProjectOrganizationOrVersionCannotBecomeAStructuralReceiptMatch() {
        val command=f.command(creation=false)
        for((key,value) in listOf("id" to f.id(70),"version" to 8,"organization_id" to f.id(71),"project_id" to f.id(72),"plan_id" to f.id(73))) {
            val receipt=f.receipt(command);receipt.getJSONObject("result").getJSONObject("record").put(key,value)
            assertFalse(key,OperationStructureCommands.receiptEnvelope(f.owner,command,f.submission,receipt))
        }
        for((key,value) in listOf("version" to 3,"planVersion" to 8,"revisionVersion" to 3,"revisionId" to f.id(74),"planId" to f.id(75),"entity" to "work_packages")) {
            val receipt=f.receipt(command);receipt.getJSONObject("result").put(key,value)
            assertFalse(key,OperationStructureCommands.receiptEnvelope(f.owner,command,f.submission,receipt))
        }
    }
    @Test fun dependencyAddMayKeepAnExistingEdgeButMustStillAdvanceTheTask() {
        val command=f.command(OperationStructureSources.ADD);val receipt=f.receipt(command)
        receipt.getJSONObject("result").getJSONObject("dependency").put("record",f.edge(9))
        assertTrue(OperationStructureCommands.receiptEnvelope(f.owner,command,f.submission,receipt))
        receipt.getJSONObject("result").put("version",3).getJSONObject("record").put("version",3)
        assertFalse(OperationStructureCommands.receiptEnvelope(f.owner,command,f.submission,receipt))
    }
    @Test fun absentDependencyRemovalStillRequiresAnAdvancedTaskAndNoRemainingEdge() {
        val command=f.command(OperationStructureSources.REMOVE);val receipt=f.receipt(command)
        assertTrue(OperationStructureCommands.receiptEnvelope(f.owner,command,f.submission,receipt))
        receipt.getJSONObject("result").getJSONObject("dependency").put("record",f.edge())
        assertFalse(OperationStructureCommands.receiptEnvelope(f.owner,command,f.submission,receipt))
    }
    @Test fun rawReceiptEchoDoesNotTrimOrReplaceAnyOriginalStringOrSubmissionIdentity() {
        val command=f.command(OperationStructureSources.MILESTONE)
        for(receipt in listOf(f.receipt(command).put("submissionId",f.id(88)),f.receipt(command).also {it.getJSONObject("values").put("name","Original milestone")},f.receipt(command).also {it.getJSONObject("target").put("context",f.id(89)+":"+"c".repeat(32))},f.receipt(command).put("extra",true)))assertFalse(OperationStructureCommands.receiptEnvelope(f.owner,command,f.submission,receipt))
    }
    @Test fun physicalRowsRejectJoinedFinancialMemberOrPlanDataAndInvalidTaskState() {
        for(entity in OperationStructureSources.entities) {
            OperationStructureRecords.record(entity,f.row(entity))
            for(key in listOf("plan","members","amount","contract"))assertFalse(runCatching {OperationStructureRecords.record(entity,f.row(entity).put(key,JSONObject()))}.isSuccess)
        }
        assertFalse(runCatching {OperationStructureRecords.record("project_tasks",f.row("project_tasks").put("status","done"))}.isSuccess)
        assertFalse(runCatching {OperationStructureRecords.record("project_tasks",f.row("project_tasks").put("planned_start","2027-02-01").put("planned_end","2027-01-31"))}.isSuccess)
    }
    @Test fun physicalNamesKeepCanonicalPaddingInsteadOfApplyingTheTrimmedLimitToRawBytes() {
        for(entity in OperationStructureSources.entities) {
            val key=if(entity=="project_tasks")"title" else "name";val raw=" ".repeat(500)+"😀".repeat(200)+" ".repeat(500)
            val row=f.row(entity).put(key,raw)
            assertEquals(raw,OperationStructureRecords.record(entity,row).getString(key))
            assertFalse(runCatching {OperationStructureRecords.record(entity,f.row(entity).put(key,"😀".repeat(201)))}.isSuccess)
        }
    }
    @Test fun historicalBodyTextUsesEnclosingContextAndSnapshotByteBudgets() {
        val description="界".repeat(30000);val reason="😀".repeat(15000)
        val row=f.row("project_tasks").put("description",description).put("block_reason",reason).put("status","blocked")
        val parsed=OperationStructureRecords.record("project_tasks",row)
        assertEquals(description,parsed.getString("description"));assertEquals(reason,parsed.getString("block_reason"))
        val tooLarge=f.copy(row).put("description","界".repeat((OperationStructureSources.MAX_CONTEXT_BYTES/3).toInt()))
        assertFalse(runCatching {OperationStructureRecords.record("project_tasks",tooLarge)}.isSuccess)

        val snapshot=PlanFixture.snapshot();val task=snapshot.getJSONArray("tasks").getJSONObject(0)
        task.put("description",description).put("block_reason",reason).put("status","blocked")
        val saved=OperationPlanSnapshots.snapshot(snapshot).getJSONArray("tasks").getJSONObject(0)
        assertEquals(description,saved.getString("description"));assertEquals(reason,saved.getString("block_reason"))
        task.put("description","界".repeat(OperationPlanSnapshots.MAX_BYTES/3))
        assertFalse(runCatching {OperationPlanSnapshots.snapshot(snapshot)}.isSuccess)
    }
}
