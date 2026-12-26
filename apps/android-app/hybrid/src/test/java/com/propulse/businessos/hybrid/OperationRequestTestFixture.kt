package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

internal object RequestFixture {
    const val owner=MaterialFixture.owner
    const val project=MaterialFixture.project
    const val key=MaterialFixture.operation
    const val claim=MaterialFixture.claim
    const val restart=MaterialFixture.request
    const val now=MaterialFixture.now
    const val local="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    const val local2="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    const val request="cccccccc-cccc-4ccc-8ccc-cccccccccccc"
    const val request2="dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    const val store="eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
    const val site="ffffffff-ffff-4fff-8fff-ffffffffffff"
    const val variant="11111111-1111-4111-8111-111111111112"
    const val variant2="11111111-1111-4111-8111-111111111113"
    const val item="22222222-2222-4222-8222-222222222223"
    const val item2="22222222-2222-4222-8222-222222222224"
    val menu=MaterialFixture.menu
    val activeMenu="9".repeat(64)
    val queueKey=EditorRecovery.store(owner,menu)
    val moduleKey="$queueKey:quotation-options:module:${OperationRequestWorkspaces.PREFIX}$project"
    fun copy(value:JSONObject)=JSONObject(value.toString())
    fun target(operation:String=OperationRequestSources.CREATE,record:String=if(operation==OperationRequestSources.CREATE)local else request,version:Long=if(operation==OperationRequestSources.CREATE)0 else 3,context:String=project+":"+"a".repeat(32))=
        OperationRequestSources.selected(operation,project,record,JSONObject().put("requestId",if(operation==OperationRequestSources.CREATE)JSONObject.NULL else record).put("version",version).put("context",context))
    fun source(target:OperationRequestSources.Target=target(),allowed:Boolean=true):JSONObject {
        val creation=target.operation==OperationRequestSources.CREATE
        val items=JSONArray().put(JSONObject().put("id",item).put("variantId",variant).put("unit","sheet").put("quantity","10").put("approvedQuantity","2"))
            .put(JSONObject().put("id",item2).put("variantId",variant2).put("unit","kg").put("quantity","8.000000").put("approvedQuantity",JSONObject.NULL))
        return OperationRequestSources.source(JSONObject().put("target",target.publicJson()).put("requestNumber",if(creation)JSONObject.NULL else "REQ-001")
            .put("status",if(creation)"new" else if(target.operation==OperationRequestSources.SUBMIT)"draft" else if(target.operation==OperationRequestSources.APPROVE)"approved" else "submitted")
            .put("sourceLocationId",if(creation)JSONObject.NULL else store).put("destinationLocationId",if(creation)JSONObject.NULL else site)
            .put("reason",if(creation)"" else "Existing demand").put("items",if(creation)JSONArray() else items)
            .put("actions",if(allowed)JSONArray().put(target.operation) else JSONArray()).put("blockers",JSONArray()))
    }
    fun choices()=OperationRequestSources.choices(JSONObject()
        .put("stores",JSONArray().put(JSONObject().put("id",store).put("label","Central store").put("version",1).put("kind","central_store").put("projectId",JSONObject.NULL)))
        .put("sites",JSONArray().put(JSONObject().put("id",site).put("label","Current project").put("version",1).put("kind","project_site").put("projectId",project)))
        .put("materials",JSONArray().put(JSONObject().put("id",variant).put("label","Sheet 保留 😀").put("version",1).put("conversionId",item).put("unit","sheet"))
            .put(JSONObject().put("id",variant2).put("label","Binder").put("version",1).put("conversionId",item2).put("unit","kg"))),project)
    fun values(operation:String=OperationRequestSources.CREATE):JSONObject=when(operation) {
        OperationRequestSources.CREATE -> JSONObject().put("source_location_id",store).put("destination_location_id",site).put("reason","  Supplies 保留 😀  ")
            .put("items",JSONArray().put(JSONObject().put("variant_id",variant).put("unit","sheet").put("quantity","2.500000"))
                .put(JSONObject().put("variant_id",variant2).put("unit","kg").put("quantity","1")))
        OperationRequestSources.APPROVE -> JSONObject().put("items",JSONArray().put(JSONObject().put("id",item).put("approved_quantity","3.00"))
            .put(JSONObject().put("id",item2).put("approved_quantity","4")))
        OperationRequestSources.SUBMIT -> JSONObject()
        else -> JSONObject().put("reason","  Reviewed request 保留 😀  ")
    }
    fun grant(target:OperationRequestSources.Target=target(),source:JSONObject=source(target),choices:JSONObject=choices(),submit:Boolean=true)=
        OperationRequestSources.Grant(target.operation,target,submit,source.toString(),choices.toString())
    fun module(sources:JSONArray=JSONArray().put(source(target(OperationRequestSources.APPROVE))),creation:JSONObject?=source(),choices:JSONObject=choices(),complete:Boolean=true,view:Boolean=true,submit:Boolean=true):JSONObject =
        JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY).put("options",JSONObject().put("module",OperationRequestWorkspaces.PREFIX+project)
            .put("props",JSONObject().put("organizationId",owner.substringAfter(':')).put("projectId",project).put("access",JSONObject().put("schemaVersion",1).put("complete",complete).put("view",view).put("submit",submit))
                .put("creation",creation?:JSONObject.NULL).put("sources",sources).put("choices",choices).put("reason",if(complete)JSONObject.NULL else "Catalog review required")))
    fun storage(target:OperationRequestSources.Target=target(),menu:String=this.menu)=OperationRequestDrafts.key(owner,menu,target)
    fun empty(target:OperationRequestSources.Target=target())=OperationRequestDrafts.document(owner,menu,target,JSONObject())
    fun selected(data:JSONObject)=OperationRequestSources.target(data.getJSONObject("slot").getJSONObject("target"))
    fun evidence(data:JSONObject,queue:JSONObject=JSONObject(),target:OperationRequestSources.Target=selected(data))=OperationRequestDrafts.evidence(data,queue,target)
    fun raw(target:OperationRequestSources.Target=target(),values:JSONObject=values(target.operation),grant:OperationRequestSources.Grant=grant(target)):JSONObject {
        val data=empty(target);val evidence=OperationRequestCommands.Evidence()
        return OperationRequestDrafts.save(storage(target),target,data,grant,evidence,OperationRequestDrafts.token(storage(target),data,grant,evidence),values)
    }
    fun pending(data:JSONObject=raw(),key:String=this.key,queue:JSONObject=JSONObject(),observed:OperationRequestCommands.Evidence?=null):OperationRequestDrafts.Submission {
        val target=selected(data);val grant=grant(target);val saved=OperationRequestDrafts.retain(queue,project,target.id);val evidence=observed?:evidence(data,saved)
        return OperationRequestDrafts.submit(storage(target),target,data,grant,OperationRequestDrafts.token(storage(target),data,grant,evidence),key,saved,observed=evidence)
    }
    fun sent(data:JSONObject=raw()):OperationRequestDrafts.Transition {
        val pending=pending(data);return OperationRequestDrafts.claim(pending.data,pending.queue,key,claim,grant(selected(data)))
    }
    fun receipt(data:JSONObject=raw(),key:String=this.key):JSONObject {
        val target=selected(data);val result=JSONObject().put("id",target.requestId?:request).put("entity","material_issue_requests").put("version",target.version+1)
            .put("status",when(target.operation) {OperationRequestSources.CREATE->"draft";OperationRequestSources.SUBMIT->"submitted";OperationRequestSources.APPROVE->"approved";OperationRequestSources.REJECT->"rejected";else->"cancelled"})
        return OperationRequestCommands.derive(target,data.getJSONObject("slot").getJSONObject("values")).put("ok",true).put("submissionId",key).put("result",result)
    }
    fun stamps(data:JSONObject,archive:Boolean=false,active:String=menu):Map<String,String> {
        val source=storage(selected(data),data.getString("menu"));val oldQueue=EditorRecovery.store(owner,data.getString("menu"));val activeQueue=EditorRecovery.store(owner,active)
        val result=linkedMapOf(source to "b".repeat(64),oldQueue to "c".repeat(64),"$activeQueue:quotation-options:module:${OperationRequestWorkspaces.PREFIX}$project" to "e".repeat(64))
        if(active!=data.getString("menu"))result["editor:$owner:menu-history"]="f".repeat(64)
        if(archive)result["$source:archive:${LocalWork.digest(source+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))}"]=""
        return result
    }
    fun original(row:JSONObject,submission:String=key):JSONObject {
        val input=JSONObject().put("section","operation_create").put("projectId",project).put("values",JSONObject().put("action","request_create").put("input",JSONObject().put("project_id",project).put("reason","Earlier raw request")))
        return row.put("key",submission).put("kind","record").put("input",input).put("operationCreation",EditorRecovery.fingerprint(JSONObject().put("key",submission).put("input",input)))
    }
    fun legacy(state:String="review",key:String=this.key)=original(JSONObject().put("state",state),key).also {if(state=="done")it.put("remote",request)}
    fun observed(value:JSONObject)=ProtectedOriginals.Observation(copy(value),EditorRecovery.fingerprint(value))
    fun same(expected:JSONObject,actual:JSONObject)=org.junit.Assert.assertEquals(EditorRecovery.fingerprint(expected),EditorRecovery.fingerprint(actual))
}
