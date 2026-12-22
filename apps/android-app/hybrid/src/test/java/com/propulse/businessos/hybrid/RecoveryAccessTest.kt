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
class RecoveryAccessTest {
    private val org="22222222-2222-4222-8222-222222222222"
    private val owner="11111111-1111-4111-8111-111111111111:$org"
    private val id="33333333-3333-4333-8333-333333333333"
    private val other="44444444-4444-4444-8444-444444444444"
    private val issue=10*OfflineGrant.DAY
    private fun grant(name:String,props:JSONObject)=JSONObject().put("mobileScope",owner).put("version","a".repeat(64))
        .put("verified",issue).put("leaseMs",OfflineGrant.DAY).put("options",JSONObject().put("module",name).put("props",props))
    private fun row(kind:String,input:JSONObject)=JSONObject().put("kind",kind).put("key",other).put("state","pending").put("input",input)
    private fun allowed(row:JSONObject,grants:Map<String,JSONObject>,now:Long=issue,member:Boolean=true,exact:Boolean=false)=
        RecoveryAccess.allowed(row,owner,now,{grants[it]?:JSONObject()},{JSONObject()},{member},{member},exact,{_,_->member})

    @Test fun currentMembershipAndExplicitCapabilityAreRequiredTogether() {
        val saved=row("boq",JSONObject().put("id",other).put("projectId",id).put("version",7))
        val props=JSONObject().put("canEdit",true).put("projects",JSONArray().put(JSONObject().put("id",id)))
            .put("documents",JSONArray().put(JSONObject().put("id",other).put("project_id",id).put("version",7)))
        val module=grant("boq",props)
        assertTrue(allowed(saved,mapOf("boq" to module)))
        for(value in listOf<Any>(false,"true")) {
            props.put("canEdit",value)
            assertFalse(allowed(saved,mapOf("boq" to module)))
        }
        props.put("canEdit",true).put("projects",JSONArray())
        assertFalse(allowed(saved,mapOf("boq" to module)))
        props.put("projects",JSONArray().put(JSONObject().put("id",id)))
        props.getJSONArray("documents").getJSONObject(0).put("version",8)
        assertTrue(allowed(saved,mapOf("boq" to module)))
        assertFalse(allowed(saved,mapOf("boq" to module),exact=true))
        assertFalse(allowed(saved,mapOf("boq" to module),issue+OfflineGrant.DAY))
    }

    @Test fun mediaProofAndUnknownActionsNeverInheritBroadReadGrants() {
        val broad=grant("finance",JSONObject().put("canEdit",true).put("canManage",true))
        for(kind in listOf("finance","media","bill","record","workflow","unknown"))
            assertFalse(allowed(row(kind,JSONObject().put("section","proof")),mapOf("finance" to broad,"payments" to broad,"whatsapp" to broad)))
    }

    @Test fun savedMeasurementsRequireTheExactDraftRevisionAndEditCapability() {
        val input=row("sft",JSONObject().put("id",id).put("version",4))
        val name=QuotationWorkspaces.PREFIX+id
        val permissions=JSONObject().put("view",true).put("edit",true).put("price",true).put("share",false).put("create",false).put("discount",false)
        val access=JSONObject().put("revisionId",id).put("quotationId",other).put("organizationId",org)
            .put("revisionVersion",4).put("revisionStatus","draft").put("permissions",permissions)
        val module=grant(name,JSONObject()).put("module",name).put("quotationAccess",access)
        assertTrue(allowed(input,mapOf(name to module)))
        assertFalse(allowed(input,mapOf(name to module),member=false))
        access.put("revisionVersion",5)
        assertTrue(allowed(input,mapOf(name to module)))
        assertFalse(allowed(input,mapOf(name to module),exact=true))
        access.put("revisionVersion",4).put("revisionStatus","issued")
        assertFalse(allowed(input,mapOf(name to module)))
        access.put("revisionStatus","draft")
        permissions.put("price",false)
        assertFalse(allowed(input,mapOf(name to module)))
        assertFalse(allowed(input,mapOf("quotations" to grant("quotations",JSONObject().put("canEdit",true)))))
    }

    @Test fun exactProjectEvidenceNeedsManagementAndCurrentDirectoryMembership() {
        val name=ProjectWorkspaces.PREFIX+id
        val permissions=JSONObject().put("manage",true)
        val data=JSONObject().put("org",org).put("project",JSONObject().put("id",id))
            .put("permissions",permissions).put("site",JSONObject().put("canManage",true))
        val module=grant(name,JSONObject().put("details",JSONArray().put(JSONObject().put("id",id).put("data",data))))
        val evidence=row("site",JSONObject().put("projectId",id).put("operation","upload"))
        assertTrue(allowed(evidence,mapOf(name to module)))
        assertFalse(allowed(evidence,mapOf(name to module),member=false))
        assertFalse(allowed(evidence,mapOf(name to module),now=issue+OfflineGrant.DAY))
        permissions.put("manage",false)
        assertFalse(allowed(evidence,mapOf(name to module)))
        permissions.put("manage",true)
        evidence.getJSONObject("input").put("operation","cash")
        assertFalse(allowed(evidence,mapOf(name to module)))
    }

    @Test fun leadRecoveryCanInspectAnOlderVersionButContinuationStillRequiresTheCurrentVersion() {
        val name=LeadWorkspaces.PREFIX+id
        val permissions=JSONObject().put("view",true).put("assign",true).put("manage",false)
        val raw=JSONObject().put("id",id).put("organization_id",org).put("version",2).put("lifecycle","open")
        val props=JSONObject().put("access",JSONObject().put("leadId",id).put("organizationId",org).put("permissions",permissions))
            .put("details",JSONArray().put(JSONObject().put("id",id).put("data",JSONObject().put("lead",raw).put("permissions",permissions))))
        val module=grant(name,props)
        val assignment=row("crm",JSONObject().put("id",id).put("version",2).put("action","assign"))
        assertTrue(allowed(assignment,mapOf(name to module)))
        assertFalse(allowed(assignment,mapOf(name to module),member=false))
        assignment.getJSONObject("input").put("action","stage")
        assertFalse(allowed(assignment,mapOf(name to module)))
        permissions.put("manage",true)
        assertTrue(allowed(assignment,mapOf(name to module)))
        raw.put("version",3)
        assertTrue(allowed(assignment,mapOf(name to module)))
        assertFalse(allowed(assignment,mapOf(name to module),exact=true))
        module.put("mobileScope","$other:$org")
        assertFalse(allowed(assignment,mapOf(name to module)))
    }
}
