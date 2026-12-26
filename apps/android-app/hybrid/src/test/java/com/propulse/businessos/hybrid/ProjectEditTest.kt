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
class ProjectEditTest {
    private val org="22222222-2222-4222-8222-222222222222"
    private val owner="11111111-1111-4111-8111-111111111111:$org"
    private val id="33333333-3333-4333-8333-333333333333"
    private val other="44444444-4444-4444-8444-444444444444"
    private val issued=10*OfflineGrant.DAY
    private fun snapshot():JSONObject {
        val raw=JSONObject().put("id",id).put("organization_id",org).put("version",12)
            .put("name","Synthetic project").put("notes",JSONObject.NULL).put("status","active")
            .put("site_address",JSONObject().put("line1","Plot 10").put("city","Hyderabad")
                .put("region","Telangana").put("postal_code","500001").put("country_code","IN"))
        val view=JSONObject().put("org",org).put("project",JSONObject().put("id",id))
            .put("permissions",JSONObject().put("manage",true)).put("projectRaw",raw)
        return JSONObject().put("mobileScope",owner).put("version","a".repeat(64)).put("verified",issued)
            .put("leaseMs",OfflineGrant.DAY).put("options",JSONObject().put("module","project-workspaces:$id")
                .put("props",JSONObject().put("details",JSONArray().put(JSONObject().put("id",id).put("data",view)))))
    }
    private fun data(snapshot:JSONObject)=snapshot.getJSONObject("options").getJSONObject("props")
        .getJSONArray("details").getJSONObject(0).getJSONObject("data")

    @Test fun matchingProjectOutsideTheRecentListGetsOnlyTheExistingTypedFields() {
        val doc=snapshot()
        val edit=requireNotNull(ProjectEdit.descriptor(owner,id,12,doc,issued))
        assertEquals("projects",edit.getString("kind"))
        assertEquals("Projects",edit.getString("section"))
        assertEquals(12,edit.getInt("version"))
        val fields=edit.getJSONObject("fields")
        assertEquals(setOf("name","site_address","city","region","notes"),fields.keys().asSequence().toSet())
        assertEquals("Plot 10",fields.getString("site_address"))
        assertEquals("Hyderabad",fields.getString("city"))
        assertEquals("Telangana",fields.getString("region"))
        assertEquals("",fields.getString("notes"))
        fields.put("name","Changed on phone")
        assertEquals("Synthetic project",data(doc).getJSONObject("projectRaw").getString("name"))
        assertEquals("500001",data(doc).getJSONObject("projectRaw").getJSONObject("site_address").getString("postal_code"))
    }

    @Test fun mismatchedIdentityPermissionsVersionAndExpiredGrantNeverProduceDescriptors() {
        fun reject(change:(JSONObject)->Unit) {
            val doc=snapshot()
            change(doc)
            assertNull(ProjectEdit.descriptor(owner,id,12,doc,issued))
        }
        reject {it.put("mobileScope","$other:$org")}
        reject {it.put("version","invalid")}
        reject {it.put("leaseMs",7*OfflineGrant.DAY)}
        reject {it.getJSONObject("options").put("module","project-workspaces:$other")}
        reject {data(it).getJSONObject("project").put("id",other)}
        reject {data(it).put("org",other)}
        reject {data(it).getJSONObject("permissions").put("manage",false)}
        reject {data(it).getJSONObject("permissions").put("manage","true")}
        reject {data(it).getJSONObject("projectRaw").put("id",other)}
        reject {data(it).getJSONObject("projectRaw").put("organization_id",other)}
        reject {data(it).getJSONObject("projectRaw").put("version",13)}
        reject {data(it).getJSONObject("projectRaw").put("version","12")}
        reject {data(it).getJSONObject("projectRaw").put("removed_from_workspace",true)}
        reject {it.getJSONObject("options").getJSONObject("props").getJSONArray("details").put(JSONObject())}
        assertNull(ProjectEdit.descriptor(owner,id,12,snapshot(),issued-1))
        assertNull(ProjectEdit.descriptor(owner,id,12,snapshot(),issued+OfflineGrant.DAY))
    }

    @Test fun legacyStringAddressesAndMissingOptionalFieldsFollowTheSharedProjection() {
        val doc=snapshot()
        data(doc).getJSONObject("projectRaw").put("site_address","Legacy site address")
        val fields=requireNotNull(ProjectEdit.descriptor(owner,id,12,doc,issued)).getJSONObject("fields")
        assertEquals("Legacy site address",fields.getString("site_address"))
        assertEquals("",fields.getString("city"))
        assertEquals("",fields.getString("region"))
    }

    @Test fun recentProjectDescriptorCannotOverrideCurrentPermissionOrRecordVersion() {
        val current=snapshot()
        val recent=requireNotNull(ProjectEdit.descriptor(owner,id,12,current,issued))
        val rows=JSONArray().put(JSONObject().put("edit",recent))
        fun selected()=PhoneForms.editDescriptor("projects",id,12,rows,true) {
            ProjectEdit.descriptor(owner,id,12,current,issued)
        }
        data(current).getJSONObject("projectRaw").put("name","Current authorized project")
        assertEquals("Current authorized project",requireNotNull(selected()).getJSONObject("fields").getString("name"))
        assertEquals("Synthetic project",recent.getJSONObject("fields").getString("name"))

        // The recent descriptor remains present across the permission refresh.
        data(current).getJSONObject("permissions").put("manage",false)
        assertNull(selected())
        data(current).getJSONObject("permissions").put("manage",true)
        data(current).getJSONObject("projectRaw").put("version",13)
        assertNull(selected())
        assertNull(PhoneForms.editDescriptor("projects",id,12,rows,true) { null })

        // Hosted compatibility continues to use its independently verified
        // workspace descriptor; it never needs a bundled module snapshot.
        assertSame(recent,PhoneForms.editDescriptor("projects",id,12,rows,false) {
            error("Hosted recent edits must not read the bundled project")
        })
    }
}
