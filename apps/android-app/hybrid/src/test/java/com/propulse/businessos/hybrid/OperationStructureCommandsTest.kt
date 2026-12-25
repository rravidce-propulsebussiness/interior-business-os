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
class OperationStructureCommandsTest {
    private val f=StructureFixture
    @Test fun allFiveCommandsKeepTheExactOriginalWhileBuildingOnlyCanonicalFields() {
        for(operation in OperationStructureSources.operations) {
            val command=f.command(operation);val before=command.toString();val input=OperationStructureCommands.canonicalInput(command)
            assertEquals(before,command.toString());assertFalse(input.has("target"));assertFalse(input.has("context"));assertFalse(input.has("mode"))
            if(operation in OperationStructureSources.saves) {assertEquals(f.project,input.getString("project_id"));assertEquals(f.plan,input.getString("plan_id"));assertFalse(input.has("id"))}
            else {assertEquals(f.record,input.getString("id"));assertEquals(3,input.getInt("version"));assertEquals(f.predecessor,input.getString("predecessor_id"))}
        }
    }
    @Test fun strictRawFieldsRetainUnfinishedStringsButRejectAddedIdentityOrWrongPrimitiveTypes() {
        for(operation in OperationStructureSources.operations) {
            val values=f.values(operation);OperationStructureCommands.validateValues(operation,values)
            val key=OperationStructureCommands.fields(operation).first()
            for(changed in listOf(f.copy(values).put("version","8"),f.copy(values).put(key,4),f.copy(values).put(key,JSONObject.NULL),f.copy(values).also {it.remove(key)}))assertFalse(runCatching {OperationStructureCommands.validateValues(operation,changed)}.isSuccess)
            val raw=f.copy(values).put(key," unfinished - ");OperationStructureCommands.validateValues(operation,raw)
            assertFalse(OperationStructureCommands.valid(OperationStructureCommands.original(f.target(operation),raw)))
        }
    }
    @Test fun blankOptionalFieldsOmitOnlyTheEmptyStringAndNeverClearSavedDatesOrReferences() {
        val command=f.command(OperationStructureSources.MILESTONE,false);val values=command.getJSONObject("values")
        values.put("sequence","").put("notes"," ").put("description","")
        val input=OperationStructureCommands.canonicalInput(command)
        for(key in listOf("sequence","description","owner_id","planned_start","planned_end"))assertFalse(input.has(key))
        assertEquals(" ",input.getString("notes"));assertEquals(f.record,input.getString("id"));assertEquals("",values.getString("planned_end"))
    }
    @Test fun sequenceMatchesHostedNumberForDecimalExponentUnsignedRadixWhitespaceAndRoundingForms() {
        val examples=linkedMapOf("00042" to 42,"42.0" to 42,"4.2e1" to 42,"+42" to 42," 42\n" to 42,"0x2a" to 42,"0X2A" to 42,"0b101010" to 42,"0B101010" to 42,"0o52" to 42,"0O52" to 42,"1." to 1,".0" to 0,"-0" to 0,"-0e500" to 0," \t\n" to 0,"\u00a0\ufeff42\u2029" to 42,"1e-400" to 0,"-1e-400" to 0,"0.99999999999999999" to 1,"1000000.00000000000001" to 1000000,"1e6" to 1000000)
        for((raw,expected) in examples) {
            val command=f.command(OperationStructureSources.MILESTONE);command.getJSONObject("values").put("sequence",raw)
            assertEquals(raw,expected,OperationStructureCommands.canonicalInput(command).getInt("sequence"));assertEquals(raw,command.getJSONObject("values").getString("sequence"))
        }
    }
    @Test fun sequenceRejectsPartialParsesNonJavascriptWhitespaceSignedRadixAndOutOfRangeValues() {
        for(raw in listOf("1.5","-1","1000001","Infinity","+Infinity","-Infinity","NaN","1e309","1e","0x","0b102","0o8","+0x2a","-0x2a","-0b1","1_000","1f","1d","0x1p1","42px","4 2","\u008542","\u180e42","\u200b42","４２","\u000042")) {
            val command=f.command(OperationStructureSources.MILESTONE);command.getJSONObject("values").put("sequence",raw)
            assertTrue(OperationStructureCommands.original(command));assertFalse(raw,OperationStructureCommands.valid(command))
        }
    }
    @Test fun weightRemainsExactCanonicalDecimalTextWithoutFloatingPointNormalization() {
        for(raw in listOf("0.000001","1.250000","999999999999999999.999999")) {
            val command=f.command();command.getJSONObject("values").put("weight",raw)
            assertEquals(raw,OperationStructureCommands.canonicalInput(command).getString("weight"))
        }
        for(raw in listOf("","-","0","0.000000","-1","01","+1","1e3"," 1","1.","1.0000001","1000000000000000000")) {
            val command=f.command();command.getJSONObject("values").put("weight",raw)
            assertTrue(OperationStructureCommands.original(command));assertFalse(raw,OperationStructureCommands.valid(command))
        }
    }
    @Test fun requiredTextUsesJavascriptTrimWhileNameBoundsUseSpaceTrimmedCodePoints() {
        val command=f.command();val values=command.getJSONObject("values")
        for(raw in listOf(""," \t\n\u00a0\ufeff","\u2028")) {values.put("title",raw);assertFalse(OperationStructureCommands.valid(command))}
        values.put("title","  "+"😀".repeat(200)+"  ");assertTrue(OperationStructureCommands.valid(command))
        values.put("title","😀".repeat(201));assertFalse(OperationStructureCommands.valid(command))
        values.put("title","\t"+"a".repeat(199)+"\t");assertFalse(OperationStructureCommands.valid(command))
        values.put("title","\u0085");assertTrue(OperationStructureCommands.valid(command))
    }
    @Test fun rawLimitsAndScalarSubmissionChecksNeverRewriteTheOriginalText() {
        val command=f.command();val values=command.getJSONObject("values")
        values.put("notes","n".repeat(16000));assertTrue(OperationStructureCommands.original(command));assertFalse(OperationStructureCommands.valid(command))
        values.put("notes","n".repeat(16001));assertFalse(OperationStructureCommands.original(command))
        values.put("notes","unfinished\u0000original");assertTrue(OperationStructureCommands.original(command));assertFalse(OperationStructureCommands.valid(command));assertEquals("unfinished\u0000original",values.getString("notes"))
        values.put("notes","\ud800");assertFalse(OperationStructureCommands.original(command))
        values.put("notes","").put("weight","1".repeat(129));assertFalse(OperationStructureCommands.original(command))
    }
    @Test fun parentIdentityIsExactWhileOptionalUuidTextRetainsItsCanonicalWriterRepresentation() {
        for(key in listOf("project_id","plan_id")) {
            val command=f.command();command.getJSONObject("values").put(key,f.id(99));val before=command.toString()
            assertTrue(OperationStructureCommands.original(command));assertFalse(OperationStructureCommands.valid(command));assertEquals(before,command.toString())
        }
        val command=f.command();val raw="AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";command.getJSONObject("values").put("assigned_to",raw)
        assertEquals(raw,OperationStructureCommands.canonicalInput(command).getString("assigned_to"))
        command.getJSONObject("values").put("assigned_to"," $raw ");assertFalse(OperationStructureCommands.valid(command))
    }
    @Test fun gregorianDatesAndExplicitOrderingAreCheckedWithoutInventingMissingEffectiveSourceFields() {
        for(date in listOf("0000-01-01","2026-02-29","1900-02-29","2026-04-31","2026-00-01","2026-01-00","2026-1-01"," 2026-01-01"))assertFalse(date,OperationStructureCommands.date(date))
        for(date in listOf("0001-01-01","2000-02-29","2028-02-29","9999-12-31"))assertTrue(date,OperationStructureCommands.date(date))
        val command=f.command(creation=false);val values=command.getJSONObject("values")
        values.put("planned_start","2027-02-01").put("planned_end","2027-01-31");assertFalse(OperationStructureCommands.valid(command))
        values.put("planned_end","");val canonical=OperationStructureCommands.canonicalInput(command)
        assertFalse(canonical.has("planned_end")) // A source-aware check must still validate the old saved end date.
    }
    @Test fun canonicalByteLimitCountsPostgresSeparatorsAndKeepsTheLargerRawOriginal() {
        val command=f.command(OperationStructureSources.MILESTONE);val values=command.getJSONObject("values")
        values.put("description","界".repeat(10000)).put("notes","界".repeat(10000))
        assertTrue(OperationStructureCommands.original(command));assertFalse(OperationStructureCommands.valid(command))
        values.put("description","/".repeat(10000)).put("notes","/".repeat(10000));val input=OperationStructureCommands.canonicalInput(command)
        assertTrue(OperationStructureCommands.canonicalBytes(input)<30000)
        values.put("description","\u0000".repeat(16000)).put("notes","\u0000".repeat(16000));assertFalse(OperationStructureCommands.original(command))
    }
    @Test fun unchangedMaximumParentVersionsRemainSubmittableWhileOnlyTheRecordNeedsIncrementRoom() {
        for(operation in OperationStructureSources.operations)for(axis in listOf("planVersion","revisionVersion","recordVersion")) {
            val command=f.command(operation,false);command.getJSONObject("target").put(axis,2147483647L)
            assertTrue(OperationStructureCommands.original(command));assertEquals("$operation $axis",axis!="recordVersion",OperationStructureCommands.valid(command))
        }
        val command=f.command();command.getJSONObject("target").put("revisionId",JSONObject.NULL).put("revisionVersion",0)
        assertTrue(OperationStructureCommands.original(command));assertFalse(OperationStructureCommands.valid(command))
    }
    @Test fun dependencyCannotTargetItselfEvenThroughUuidLetterCase() {
        val command=f.command(OperationStructureSources.ADD);val record="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        command.getJSONObject("target").put("recordId",record);command.getJSONObject("values").put("predecessor_id",record.uppercase())
        assertTrue(OperationStructureCommands.original(command));assertFalse(OperationStructureCommands.valid(command))
    }
}
