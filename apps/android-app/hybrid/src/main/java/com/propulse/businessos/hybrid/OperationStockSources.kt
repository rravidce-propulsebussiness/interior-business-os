package com.propulse.businessos.hybrid

import android.net.Uri
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Explicit authoring scope is distinct from the all-project stock read page.
 * Every stock action owns a separate local creation identity. */
internal object OperationStockSources {
    const val PREFIX="operation-stock-workspaces:"
    const val CREATION="creation"
    const val PURCHASE="stock_purchase_receipt"
    const val TRANSFER="stock_transfer"
    const val ISSUE="stock_issue_to_site"
    const val RETURN="stock_return_from_site"
    const val CONSUMPTION="stock_consumption"
    const val SCRAP="stock_scrap"
    const val DAMAGE="stock_damage"
    const val ADJUSTMENT="stock_adjustment"
    const val COUNT="stock_count"
    const val REVERSAL="stock_reversal"
    const val MAX_CONTEXT_BYTES=1048576L
    const val MAX_ORIGINAL_BYTES=131072L
    const val MAX_RETAINED_BYTES=2097152L
    const val MAX_INDEX_BYTES=2097152L
    const val MAX_INDEX_ENTRIES=4001
    const val MAX_CHOICES=500
    const val MAX_MOVEMENTS=500
    const val MAX_CANONICAL_BYTES=20000L
    val operations=linkedSetOf(PURCHASE,TRANSFER,ISSUE,RETURN,CONSUMPTION,SCRAP,DAMAGE,ADJUSTMENT,COUNT,REVERSAL)
    val companyOperations=setOf(TRANSFER,ADJUSTMENT,COUNT,REVERSAL)
    val usageOperations=setOf(CONSUMPTION,SCRAP,DAMAGE)
    fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    fun uuid(value:String)=OperationInspectionSources.uuid(value)
    fun rawUuid(value:String)=OperationInspectionSources.rawUuid(value)
    fun owner(value:String)=OperationInspectionSources.owner(value)
    fun generation(value:String)=OperationInspectionSources.generation(value)
    fun exact(a:Any?,b:Any?)=OperationInspectionSources.exact(a,b)
    fun copy(value:JSONObject)=JSONObject(value.toString())
    fun token(value:Any?)=OperationInspectionSources.token(value)
    fun version(value:Any?)=OperationInspectionSources.version(value)

    data class Scope(val projectId:String?) {
        init {require(projectId==null || uuid(projectId))}
        val key get()=projectId?:"company"
        fun json()=JSONObject().put("kind",if(projectId==null)"company" else "project").put("projectId",projectId?:JSONObject.NULL)
    }
    fun scope(value:JSONObject):Scope {
        require(fields(value)==setOf("kind","projectId"))
        val project=if(value.isNull("projectId"))null else value.getString("projectId").also {require(uuid(it))}
        require(value.opt("kind")==if(project==null)"company" else "project")
        return Scope(project)
    }
    fun scopeKey(value:String)=when {value=="company"->Scope(null);uuid(value)->Scope(value);else->error("Invalid stock authoring scope")}
    fun module(scope:Scope)=PREFIX+scope.key
    fun module(project:String?)=module(Scope(project))
    fun project(value:JSONObject):String? {require(value.has("projectId"));return if(value.isNull("projectId"))null else value.getString("projectId").also {require(uuid(it))}}
    fun moduleIdentity(value:String):Scope?=runCatching {require(value.startsWith(PREFIX));scopeKey(value.removePrefix(PREFIX))}.getOrNull()
    data class Identity(val operation:String,val projectId:String?,val mode:String,val recordId:String) {
        init {require(operation in operations && mode==CREATION && uuid(recordId));require(projectId?.let(::uuid)?: (operation in companyOperations))}
        val scope get()=Scope(projectId)
        val sourceId get()="$operation:$mode:$recordId"
        fun json()=JSONObject().put("operation",operation).put("projectId",projectId?:JSONObject.NULL).put("mode",mode).put("recordId",recordId)
    }
    fun identity(value:JSONObject):Identity {
        require(fields(value)==setOf("operation","projectId","mode","recordId"))
        return Identity(value.getString("operation"),if(value.isNull("projectId"))null else value.getString("projectId"),value.getString("mode"),value.getString("recordId"))
    }
    fun locator(scope:Scope,sourceId:String):Identity {
        val parts=sourceId.split(':');require(parts.size==3)
        return Identity(parts[0],scope.projectId,parts[1],parts[2])
    }
    fun validLocator(scope:Scope,sourceId:String)=runCatching {locator(scope,sourceId);true}.getOrDefault(false)
    fun locator(project:String?,sourceId:String)=locator(Scope(project),sourceId)
    fun validLocator(project:String?,sourceId:String)=validLocator(Scope(project),sourceId)
    class Selection(val identity:Identity,private val publicRaw:String) {
        val operation get()=identity.operation;val projectId get()=identity.projectId;val mode get()=identity.mode;val recordId get()=identity.recordId;val id get()=identity.sourceId
        val scope get()=identity.scope;val context get()=publicJson().getString("context");val item get()=title(operation)
        fun publicJson()=JSONObject(publicRaw)
        fun json()=identity.json().put("target",publicJson())
        override fun equals(other:Any?)=other is Selection && identity==other.identity && exact(publicJson(),other.publicJson())
        override fun hashCode()=31*identity.hashCode()+EditorRecovery.fingerprint(publicJson()).hashCode()
    }
    fun title(operation:String)=when(operation) {PURCHASE->"Receive purchased stock";TRANSFER->"Transfer stock";ISSUE->"Issue stock to site";RETURN->"Return stock from site";CONSUMPTION->"Record consumption";SCRAP->"Record scrap";DAMAGE->"Record damage";ADJUSTMENT->"Adjust stock";COUNT->"Count stock";REVERSAL->"Reverse stock movement";else->error("Unknown stock operation")}
    fun target(operation:String,value:JSONObject):JSONObject {
        require(operation in operations && fields(value)==setOf("transactionId","context","selection") && value.isNull("transactionId"));token(value.opt("context"));OperationStockFragments.selection(operation,value.getJSONObject("selection"));return copy(value)
    }
    fun selected(id:Identity,value:JSONObject)=Selection(identity(id.json()),target(id.operation,value).toString())
    fun selection(value:JSONObject):Selection {
        require(fields(value)==setOf("operation","projectId","mode","recordId","target"));val id=copy(value);id.remove("target");return selected(identity(id),value.getJSONObject("target"))
    }
    fun target(value:JSONObject)=selection(value)
    fun policy()=JSONObject().put("blankMovementDate","server_current_date").put("futureMovementDate",false).put("reason","trim_ascii_spaces").put("blankReceivedBy","empty").put("issueReceivedByRequiredInForm",true).put("canonicalIssueReceivedByRequired",false).put("countZeroDelta","record_without_movements").put("existingTransactions","immutable")
    fun fieldPolicy(value:JSONObject):JSONObject {require(exact(value,policy()));return copy(value)}
    fun commitment(value:JSONObject):JSONObject {require(fields(value)==setOf("version","sha256") && value.opt("version")==1 && generation(value.optString("sha256")));return copy(value)}
    fun blockers(value:JSONArray) {require(value.length()<=30);for(i in 0 until value.length())require(value.get(i) is String && value.getString(i).length<=2000)}
    fun base(value:JSONObject):JSONObject {
        require(fields(value)==setOf("operation","context","fragmentContext","canCreate","blockers","documentCommitment") && value.optString("operation") in operations && value.opt("canCreate") is Boolean)
        token(value.opt("context"));token(value.opt("fragmentContext"));blockers(value.getJSONArray("blockers"))
        require((value.getString("operation")==REVERSAL)==value.isNull("documentCommitment"));value.optJSONObject("documentCommitment")?.let(::commitment)
        require(!value.getBoolean("canCreate") || value.getJSONArray("blockers").length()==0);return copy(value)
    }
    private fun common(value:JSONObject) {
        for(key in listOf("organizationId","actorId"))OperationStockRecords.uuid(value.opt(key))
        require(value.has("projectId"));if(!value.isNull("projectId"))OperationStockRecords.uuid(value.opt("projectId"));fieldPolicy(value.getJSONObject("fieldPolicy"))
    }
    fun review(value:JSONObject):JSONObject {
        require(fields(value)==setOf("organizationId","actorId","projectId","operation","fieldPolicy","base","fragments"));common(value)
        val operation=value.getString("operation");require(operation in operations && (!value.isNull("projectId") || operation in companyOperations))
        val authority=base(value.getJSONObject("base"));require(authority.getString("operation")==operation)
        val fragments=OperationStockFragments.fragments(value.getJSONObject("fragments"));val allowed=OperationStockFragments.selectedRoles(operation)
        for(role in OperationStockFragments.roles)if(!fragments.isNull(role)) {
            require(role in allowed)
            val entry=fragments.getJSONObject(role);val fragment=if(role=="sourceBalance")OperationStockFragments.evidenceFragment(entry) else entry
            require(fragment.getString("baseContext")==authority.getString("fragmentContext"))
        }
        for(role in listOf("lot","source","destination"))fragments.optJSONObject(role)?.getJSONObject("body")?.getJSONObject("record")?.let {require(it.getString("organization_id")==value.getString("organizationId"))}
        for(role in listOf("source","destination"))fragments.optJSONObject(role)?.getJSONObject("body")?.getJSONObject("record")?.let {require(it.isNull("site_project_id") || exact(it.get("site_project_id"),value.get("projectId")))}
        for(role in listOf("original","originalIssue"))fragments.optJSONObject(role)?.getJSONObject("body")?.getJSONObject("record")?.let {require(it.getString("organization_id")==value.getString("organizationId") && exact(it.get("project_id"),value.get("projectId")))}
        for(role in listOf("receipt","requestItem","estimateLine"))fragments.optJSONObject(role)?.getJSONObject("body")?.let {require(exact(it.get("projectId"),value.get("projectId")))}
        if(value.isNull("projectId"))require(OperationStockFragments.optional.all(fragments::isNull))
        require(OperationPlanSnapshots.compactBytes(value)<=MAX_RETAINED_BYTES);return copy(value)
    }
    fun selectionFrom(operation:String,fragments:JSONObject):JSONObject?=runCatching {
        val selected=JSONObject().put("operation",operation)
        for(role in OperationStockFragments.selectedRoles(operation)) {
            val fragment=fragments.optJSONObject(role)
            selected.put(role,if(fragment==null)JSONObject.NULL else if(role=="sourceBalance")OperationStockFragments.evidenceSelection(fragment) else fragment.getJSONObject("proof"))
        }
        OperationStockFragments.selection(operation,selected)
    }.getOrNull()
    fun source(value:JSONObject):JSONObject {
        require(fields(value)==setOf("organizationId","actorId","projectId","operation","fieldPolicy","base","fragments","target"))
        val r=copy(value);r.remove("target");review(r);val operation=value.getString("operation");val target=target(operation,value.getJSONObject("target"));val authority=value.getJSONObject("base")
        require(authority.getBoolean("canCreate") && authority.getString("context")==target.getString("context") && exact(target.getJSONObject("selection"),selectionFrom(operation,value.getJSONObject("fragments"))))
        require(OperationPlanSnapshots.compactBytes(value)<=MAX_RETAINED_BYTES);return copy(value)
    }
    fun projection(value:JSONObject)=source(value)
    fun compose(id:Identity,review:JSONObject?,values:JSONObject):JSONObject?=runCatching {
        val r=review(requireNotNull(review));require(r.getString("operation")==id.operation && exact(r.get("projectId"),id.projectId?:JSONObject.NULL) && r.getJSONObject("base").getBoolean("canCreate"))
        OperationStockCommands.validateValues(id.operation,values)
        require(if(id.projectId==null)values.getString("project_id").isEmpty() else values.getString("project_id").lowercase()==id.projectId)
        val fragments=r.getJSONObject("fragments")
        for(role in OperationStockFragments.selectedRoles(id.operation)-"sourceBalance") {
            val raw=values.getString(OperationStockFragments.rawReferences.getValue(role));val fragment=fragments.optJSONObject(role)
            if(raw.isEmpty())require(role in OperationStockFragments.optional && fragment==null)
            else require(rawUuid(raw) && fragment?.getJSONObject("proof")?.getString("id")==raw.lowercase())
        }
        val selection=requireNotNull(selectionFrom(id.operation,fragments))
        source(r.put("target",JSONObject().put("transactionId",JSONObject.NULL).put("context",r.getJSONObject("base").getString("context")).put("selection",selection)))
    }.getOrNull()
    fun submission(id:Identity,review:JSONObject?,values:JSONObject):JSONObject?=runCatching {val s=requireNotNull(compose(id,review,values));OperationStockCommands.validateSubmission(selected(id,s.getJSONObject("target")),values,s);s}.getOrNull()
    fun emptyChoices()=JSONObject().also {v->for(category in OperationStockFragments.categories)v.put(category,JSONObject.NULL)}
    fun label(fragment:JSONObject):String {
        val body=fragment.getJSONObject("body");val record=body.optJSONObject("record")
        if(record!=null)return record.getString(if(record.has("number"))"number" else if(record.has("label"))"label" else "name")
        return when {body.has("receiptNumber")->body.getString("receiptNumber")+" — "+body.getString("label");body.has("requestNumber")->body.getString("requestNumber");body.has("name")->body.getString("name");body.has("title")->body.getString("title");body.has("description")->body.getString("description");body.has("quantity")->body.getString("lotId")+" @ "+body.getString("locationId")+" — "+body.getString("quantity");else->body.getString("lotId")}
    }
    fun metadata(kind:String,value:JSONObject,indexed:Boolean=false):JSONObject {
        if(!indexed) {val fragment=OperationStockFragments.fragment(kind,value);return JSONObject().put("baseContext",fragment.getString("baseContext")).put("proof",fragment.getJSONObject("proof")).put("eligible",true).put("label",label(fragment)).put("fragmentHash",EditorRecovery.fingerprint(fragment)).put("fragmentBytes",OperationPlanSnapshots.compactBytes(fragment))}
        require(fields(value)==setOf("baseContext","proof","eligible","label","fragmentHash","fragmentBytes") && value.opt("eligible")==true && generation(value.optString("fragmentHash")));token(value.opt("baseContext"));OperationStockFragments.proof(kind,value.getJSONObject("proof"));OperationStockRecords.text(value.opt("label"));require(version(value.opt("fragmentBytes")) && value.getLong("fragmentBytes") in 1..MAX_CONTEXT_BYTES);return copy(value)
    }
    fun choices(value:JSONObject,indexed:Boolean=false):JSONObject {
        require(fields(value)==OperationStockFragments.categories.toSet());val result=JSONObject()
        for((i,category) in OperationStockFragments.categories.withIndex()) {
            if(value.isNull(category))result.put(category,JSONObject.NULL) else {val rows=OperationStockFragments.rows(value.getJSONArray(category));require(rows.size<=MAX_CHOICES)
                val valid=rows.map {if(indexed)metadata(OperationStockFragments.kinds[i],it,true) else OperationStockFragments.fragment(OperationStockFragments.kinds[i],it)}
                require(valid.map {it.getJSONObject("proof").getString("id")}.distinct().size==valid.size);result.put(category,JSONArray(valid))}
        }
        return result
    }
    fun access(value:JSONObject)=runCatching {require(fields(value)==setOf("schemaVersion","complete","view","submit") && value.opt("schemaVersion")==1 && listOf("complete","view","submit").all {value.opt(it) is Boolean});true}.getOrDefault(false)
    fun reason(value:Any?)=value===JSONObject.NULL || value is String && value.length<=2000
    fun context(value:JSONObject):JSONObject {
        require(fields(value)==setOf("organizationId","actorId","projectId","scope","access","fieldPolicy","authorityContext","bases","choices","reason"));common(value)
        val scope=scope(value.getJSONObject("scope"));require(exact(scope.projectId?:JSONObject.NULL,value.get("projectId")))
        val access=value.getJSONObject("access");require(access(access) && reason(value.opt("reason")))
        val bases=OperationStockFragments.rows(value.getJSONArray("bases")).map(::base);require(bases.size<=operations.size && value.has("authorityContext"));value.opt("authorityContext")?.takeUnless {it===JSONObject.NULL}?.let(::token)
        val choices=choices(value.getJSONObject("choices"));val fragments=OperationStockFragments.categories.flatMap {choices.optJSONArray(it)?.let(OperationStockFragments::rows)?:emptyList()}
        require(fragments.size+bases.size<MAX_INDEX_ENTRIES)
        if(!access.getBoolean("complete"))require(!access.getBoolean("submit") && value.isNull("authorityContext") && bases.isEmpty() && OperationStockFragments.categories.all(choices::isNull) && !value.isNull("reason"))
        else {
            require(access.getBoolean("view") && !value.isNull("authorityContext"));val expected=if(scope.projectId==null)companyOperations else operations
            require(bases.map {it.getString("operation")}.toSet()==expected && bases.size==expected.size && bases.all {it.getString("fragmentContext")==value.getString("authorityContext")} && fragments.all {it.getString("baseContext")==value.getString("authorityContext")} && access.getBoolean("submit")==bases.any {it.getBoolean("canCreate")})
            val balances=choices.optJSONArray("balances")?.let(OperationStockFragments::rows)?:emptyList();require(balances.map {it.getJSONObject("proof").let {p->p.getString("lotId")+":"+p.getString("locationId")}}.distinct().size==balances.size)
            for(inventory in choices.optJSONArray("balanceInventories")?.let(OperationStockFragments::rows)?:emptyList()) {
                val known=balances.filter {it.getJSONObject("proof").getString("lotId")==inventory.getJSONObject("proof").getString("id")}.map {it.getJSONObject("proof").getString("locationId")}.sorted()
                val listed=inventory.getJSONObject("body").getJSONArray("knownLocationIds");require(known==(0 until listed.length()).map(listed::getString))
            }
        }
        require(OperationPlanSnapshots.compactBytes(value)<=MAX_CONTEXT_BYTES);return copy(value)
    }
    fun seed(id:Identity)=JSONObject().also {value->for(field in OperationStockCommands.fields(id.operation))value.put(field,if(field=="project_id")id.projectId?:"" else "")}
    data class Grant(val identity:Identity,val complete:Boolean,val submit:Boolean,val reviewRaw:String?,val choicesRaw:String,val seedRaw:String?) {
        val operation get()=identity.operation
        fun review()=reviewRaw?.let(::JSONObject);fun choices()=JSONObject(choicesRaw);fun seed()=seedRaw?.let(::JSONObject)
        fun source(values:JSONObject)=submission(identity,review(),values)
        fun target(values:JSONObject)=source(values)?.let {selected(identity,it.getJSONObject("target"))}
        val writable get()=complete && submit && review()?.getJSONObject("base")?.getBoolean("canCreate")==true
        fun accepts(values:JSONObject)=writable && source(values)!=null
    }
    fun readable(header:JSONObject,owner:String,scope:Scope,now:Long):Boolean=runCatching {
        require(owner(owner));val access=header.getJSONObject("operationStockAccess");val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        access(access) && access.getBoolean("view") && header.optString("module")==module(scope) && header.optString("mobileScope")==owner && header.optString("operationStockOrganizationId")==owner.substringAfter(':') && header.optString("operationStockActorId")==owner.substringBefore(':') && header.has("operationStockProjectId") && exact(header.get("operationStockProjectId"),scope.projectId?:JSONObject.NULL) && generation(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now)
    }.getOrDefault(false)
    fun authorityKeys(owner:String,menu:String,scope:Scope):Set<String> {require(owner(owner) && generation(menu));return setOf("editor:$owner:$menu:quotation-options:module:${module(scope)}")}
    fun authorityKeys(owner:String,menu:String,project:String?)=authorityKeys(owner,menu,Scope(project))
    data class ReadSnapshot(val expected:Map<String,String>,val header:JSONObject,val session:String)
    fun readScope(c:Context,owner:String,menu:String,scope:Scope):ReadSnapshot {require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c);val key=authorityKeys(owner,menu,scope).single();val snapshot=LocalWork.moduleSnapshot(c,key);require(readable(snapshot.value,owner,scope,System.currentTimeMillis()) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session);return ReadSnapshot(mapOf(key to snapshot.stamp),snapshot.value,session)}
    fun readScope(c:Context,owner:String,menu:String,project:String?)=readScope(c,owner,menu,Scope(project))
    data class Snapshot(val grant:Grant,val expected:Map<String,String>,val session:String)
    fun read(c:Context,owner:String,menu:String,scope:Scope,sourceId:String,values:JSONObject?=null):Snapshot {val id=locator(scope,sourceId);val read=readScope(c,owner,menu,scope);val key=authorityKeys(owner,menu,scope).single();val snapshot=LocalWork.operationStock(c,key,sourceId,values);require(snapshot.stamp==read.expected.getValue(key) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==read.session);return Snapshot(OperationStockIndex.grant(snapshot.value,owner,id,System.currentTimeMillis()),read.expected,read.session)}
    fun read(c:Context,owner:String,menu:String,project:String?,sourceId:String,values:JSONObject?=null)=read(c,owner,menu,Scope(project),sourceId,values)
    fun route(page:Uri,id:Identity,action:String):Boolean {
        if(action in setOf("read","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        OperationStockWorkspaces.route(page)?.let {return it.identity()==id}
        val balance=OperationStockBalances.route(page)?:return false
        return id.operation in usageOperations && id.projectId!=null && balance.projectId==id.projectId
    }
}
