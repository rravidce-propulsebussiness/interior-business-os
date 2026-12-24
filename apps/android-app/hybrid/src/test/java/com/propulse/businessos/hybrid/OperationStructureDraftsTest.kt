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
class OperationStructureDraftsTest {
    private val f=StructureFixture
    @Test fun readingAnIdentityDoesNotCreateOrMutateAnUnsubmittedPreparation() {
        val stored=JSONObject();val document=f.document();assertEquals(0,stored.length());assertFalse(document.has("slot"));assertNull(OperationStructureDrafts.rawSlot(document))
        val selected=f.selected();OperationStructureDrafts.rawToken(document,selected);assertFalse(document.has("slot"))
    }
    @Test fun independentCreationsAndRecordPreparationsKeepSeparateModeKeysAndRawStrings() {
        val identities=listOf(f.identity(),f.identity(localId=f.id(42)),f.identity(mode=OperationStructureSources.RECORD))
        val drafts=identities.mapIndexed {index,id->f.raw(id,f.values().put("notes","Original $index"))}
        assertEquals(3,identities.map {OperationStructureDrafts.key(f.owner,f.menu,it)}.distinct().size)
        for((index,draft) in drafts.withIndex())assertEquals("Original $index",OperationStructureDrafts.rawSlot(draft)!!.getJSONObject("values").getString("notes"))
    }
    @Test fun validReplacementCopiesTheDocumentAndNeverNormalizesUnfinishedRawValues() {
        val data=f.raw();val before=data.toString();val selected=f.selected();val values=f.values().put("weight","-").put("notes","Original\u0000 保留 😀\n")
        val next=OperationStructureDrafts.replaceRaw(data,selected,OperationStructureDrafts.rawToken(data,selected),values,f.id(43))
        assertEquals(before,data.toString());assertEquals(values.toString(),OperationStructureDrafts.rawSlot(next)!!.getJSONObject("values").toString())
        assertEquals("-",OperationStructureDrafts.rawSlot(next)!!.getJSONObject("values").getString("weight"))
    }
    @Test fun utf8RefusalOrOversizedRawInputLeavesBothThePriorDraftAndCallersInputUnchanged() {
        val data=f.raw();val before=data.toString();val selected=f.selected();val token=OperationStructureDrafts.rawToken(data,selected)
        for(text in listOf("\ud800","\udc00","n".repeat(16001))) {
            val value=f.values().put("notes",text);val raw=value.toString()
            assertFalse(runCatching {OperationStructureDrafts.replaceRaw(data,selected,token,value,f.id(44))}.isSuccess)
            assertEquals(before,data.toString());assertEquals(raw,value.toString())
        }
    }
    @Test fun aStaleTokenOrChangedTargetCannotReplaceAnOriginalPreparation() {
        val initial=f.document();val selected=f.selected();val token=OperationStructureDrafts.rawToken(initial,selected);val first=f.raw()
        assertFalse(runCatching {OperationStructureDrafts.replaceRaw(first,selected,token,f.values(),f.id(45))}.isSuccess)
        val changed=OperationStructureSources.selected(selected.identity,selected.target.json().put("context",f.id(46)+":"+"c".repeat(32)))
        assertFalse(runCatching {OperationStructureDrafts.replaceRaw(first,changed,OperationStructureDrafts.rawToken(first,changed),f.values(),f.id(47))}.isSuccess)
    }
    @Test fun anySubmissionEvidenceHoldsRawReplacementBeforeItsLifecycleIsIntegrated() {
        val data=f.raw();data.getJSONObject("slot").put("submission",JSONObject().put("phase","review").put("key",f.submission))
        val before=data.toString();val selected=f.selected()
        assertFalse(runCatching {OperationStructureDrafts.replaceRaw(data,selected,OperationStructureDrafts.rawToken(data,selected),f.values(),f.id(48))}.isSuccess)
        assertEquals(before,data.toString())
    }
    @Test fun ownerMenuAndModeCannotAdoptAnotherEncryptedDraftDocument() {
        val data=f.raw()
        assertFalse(runCatching {OperationStructureDrafts.document(f.id(90)+":"+f.org,f.menu,f.identity(),data)}.isSuccess)
        assertFalse(runCatching {OperationStructureDrafts.document(f.owner,"d".repeat(64),f.identity(),data)}.isSuccess)
        assertFalse(runCatching {OperationStructureDrafts.document(f.owner,f.menu,f.identity(mode=OperationStructureSources.RECORD,localId=f.local),data)}.isSuccess)
        assertFalse(runCatching {OperationStructureDrafts.key(f.owner,"not-a-generation",f.identity())}.isSuccess)
    }
}
