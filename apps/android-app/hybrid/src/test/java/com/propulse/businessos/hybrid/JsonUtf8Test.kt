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
class JsonUtf8Test {
    private val f=InspectionFixture
    @Test fun validUnicodeAndLiteralEscapesKeepTheirPreviousBytes() {
        val value=JSONObject().put("text","😀 日本語 é \\ud800 \n\u0000")
        assertArrayEquals(value.toString().toByteArray(Charsets.UTF_8),JsonUtf8.bytes(value))
        assertEquals(value.getString("text"),JSONObject(String(JsonUtf8.bytes(value),Charsets.UTF_8)).getString("text"))
    }
    @Test fun rawLoneUnitsSurviveBytesAndHaveDistinctExactOriginalTokens() {
        val values=f.values().put("notes","\ud800A\udc00😀\u0000")
        val data=f.raw(values=values,review=false)
        val encoded=JsonUtf8.bytes(data);val restored=JSONObject(String(encoded,Charsets.UTF_8))
        assertEquals(values.getString("notes"),restored.getJSONObject("slot").getJSONObject("values").getString("notes"))
        assertTrue(String(encoded,Charsets.UTF_8).contains("\\ud800A\\udc00"))
        assertNotEquals(EditorRecovery.fingerprint("\ud800"),EditorRecovery.fingerprint("\ud801"))
        assertNotEquals(EditorRecovery.fingerprint("\ud800"),EditorRecovery.fingerprint("?"))
        f.same(data,restored);assertFalse(f.grant(values=values).accepts(values))
    }
    @Test fun splitBodiesAndEnvelopesBothRestoreTheirRawCodeUnits() {
        val id="editor:${f.owner}:${f.menu}"
        val value=JSONObject().put("rows",JSONArray().put(JSONObject().put("key",f.claim).put("raw","\ud800\ud801\udc00")))
        val split=RecordStore.split(id,value)
        val stored=JSONObject(String(JsonUtf8.bytes(split.first),Charsets.UTF_8))
        val restored=RecordStore.join(stored,0,Int.MAX_VALUE,load={split.second.getValue(it)})
        f.same(value,restored)
        assertEquals("\ud800\ud801\udc00",restored.getJSONArray("rows").getJSONObject(0).getString("raw"))
    }
    @Test fun explicitReviewArchivesUnfinishedUnicodeWithoutMakingItQueueable() {
        val values=f.values().put("notes","\ud800 unfinished \udc00")
        val raw=f.raw(values=values,review=false);val grant=f.grant(values=values)
        val review=OperationInspectionDrafts.review(f.storage(),raw,grant,OperationInspectionCommands.Evidence(),OperationInspectionDrafts.token(f.storage(),raw,grant,OperationInspectionCommands.Evidence()),grant.review()!!)
        val archive=JSONObject(String(JsonUtf8.bytes(review.archive!!),Charsets.UTF_8))
        val history=OperationInspectionDrafts.historyItem(review.data,review.archiveId,review.data.getJSONObject("archives").getJSONObject(review.archiveId),archive)
        assertEquals(values.getString("notes"),history.getJSONObject("values").getString("notes"))
        val shown=OperationInspectionDrafts.view(f.storage(),review.data,grant,OperationInspectionCommands.Evidence())
        assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));assertTrue(shown.isNull("target"))
    }
}
