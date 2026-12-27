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
class EditorLineageTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val other="33333333-3333-4333-8333-333333333333:22222222-2222-4222-8222-222222222222"
    private val old="a".repeat(64)
    private val next="b".repeat(64)
    private val legacy="c".repeat(64)

    @Test fun capturesCurrentAndLegacyLocatorsOnlyWithinTheVerifiedOwner() {
        val found=EditorLineage.collect(owner,old,next,setOf(
            "editors22:$owner:$legacy:pages","library-count:$owner:$old",
            "offline-release:$other:${"d".repeat(64)}","library-count:$owner:invalid",
            "library-count:$owner:${"e".repeat(64)}:unexpected","unrelated:$owner:${"f".repeat(64)}"
        ),setOf(old))
        assertEquals(setOf(old,next,legacy),found)
        assertFalse(found.contains("d".repeat(64)))
    }

    @Test fun historyExtensionIsIdempotentAndNeverDiscardsAnEarlierGeneration() {
        val first=EditorLineage.extend(owner,JSONObject(),setOf(old,next))
        val saved=JSONObject(first.toString())
        val updated=EditorLineage.extend(owner,saved,setOf(next,legacy))
        val list=updated.getJSONArray("menus")
        assertEquals(listOf(old,next,legacy),(0 until list.length()).map {list.getString(it)})
        assertEquals(updated.toString(),EditorLineage.extend(owner,updated,setOf(next)).toString())
        assertEquals(2,first.getJSONArray("menus").length())
        // Only metadata is added; no imported payload or permission is minted.
        assertEquals(setOf("format","owner","menus"),updated.keys().asSequence().toSet())
    }

    @Test fun anotherOwnersHistoryAndMalformedLocatorsCannotBeAdopted() {
        val existing=EditorLineage.extend(other,JSONObject(),setOf(old))
        assertThrows(IllegalArgumentException::class.java) { EditorLineage.extend(owner,existing,setOf(next)) }
        assertThrows(IllegalArgumentException::class.java) { EditorLineage.extend(owner,JSONObject(),setOf("invalid")) }
        val corrupt=JSONObject().put("format",1).put("owner",owner).put("menus",JSONArray().put("invalid"))
        assertThrows(IllegalArgumentException::class.java) { EditorLineage.extend(owner,corrupt,setOf(next)) }
    }
}
