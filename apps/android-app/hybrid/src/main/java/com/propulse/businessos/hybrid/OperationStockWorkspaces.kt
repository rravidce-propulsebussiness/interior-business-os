package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

internal object OperationStockWorkspaces {
    const val PREFIX=OperationStockSources.PREFIX
    const val DIRECTORY="operation-stock-scopes"
    const val CHOOSER="operation-stock-scope-chooser"
    data class Route(val operation:String,val scope:OperationStockSources.Scope?,val recordId:String?) {
        fun identity()=if(scope!=null && recordId!=null)OperationStockSources.Identity(operation,scope.projectId,OperationStockSources.CREATION,recordId) else null
    }
    fun id(name:String)=OperationStockSources.moduleIdentity(name)
    fun routeFamily(uri:Uri)=OperationStockSources.operations.any {uri.path=="/dashboard/operations/command/$it" || uri.path?.startsWith("/dashboard/operations/command/$it/")==true}
    fun route(uri:Uri):Route?=runCatching {
        val operation=OperationStockSources.operations.singleOrNull {uri.encodedPath=="/dashboard/operations/command/$it"}?:return null
        require(uri.encodedFragment==null)
        if(uri.encodedQuery==null)return Route(operation,null,null)
        val values=linkedMapOf<String,String>()
        for(part in uri.encodedQuery!!.split('&')) {
            val pair=part.split('=');require(pair.size==2 && pair[0] in setOf("project","scope","draft") && pair[0] !in values)
            require(if(pair[0]=="scope")pair[1]=="company" else OperationStockSources.uuid(pair[1]));values[pair[0]]=pair[1]
        }
        require(("project" in values) != ("scope" in values))
        val scope=OperationStockSources.Scope(values["project"])
        require(scope.projectId!=null || operation in OperationStockSources.companyOperations)
        Route(operation,scope,values["draft"])
    }.getOrNull()
    fun chooser(uri:Uri)=route(uri)?.scope==null && route(uri)!=null
    fun module(uri:Uri)=route(uri)?.let {it.scope?.let(OperationStockSources::module)?:CHOOSER}
    fun revalidate(name:String)=id(name)!=null || name in setOf(DIRECTORY,CHOOSER) || OperationStockBalances.id(name)!=null
    fun invalidated(current:String?,denied:String?)=current!=null && denied!=null &&
        (current in setOf(DIRECTORY,CHOOSER) && denied==DIRECTORY || OperationStockBalances.id(current)!=null && OperationStockBalances.id(current)?.projectId?.let {OperationStockSources.module(OperationStockSources.Scope(it))==denied}==true)
    fun directoryAccess(value:JSONObject)=OperationStockSources.fields(value)==setOf("schemaVersion","complete","view") && value.opt("schemaVersion")==1 && value.opt("complete")==true && value.opt("view")==true
    fun scopeInventory(value:JSONArray):JSONArray {
        require(value.length()<=251);val seen=mutableSetOf<String>();val result=JSONArray()
        for(i in 0 until value.length()) {
            val row=value.getJSONObject(i);require(OperationStockSources.fields(row)==setOf("scope","label"));val scope=OperationStockSources.scope(row.getJSONObject("scope"))
            require(row.opt("label") is String && row.getString("label").length in 1..2000 && seen.add(scope.key));result.put(JSONObject(row.toString()))
        }
        return result
    }
    fun directory(props:JSONObject,owner:String):JSONObject {
        require(OperationStockSources.owner(owner) && OperationStockSources.fields(props)==setOf("organizationId","actorId","access","scopes"))
        require(props.optString("organizationId")==owner.substringAfter(':') && props.optString("actorId")==owner.substringBefore(':') && directoryAccess(props.getJSONObject("access")))
        scopeInventory(props.getJSONArray("scopes"));require(OperationPlanSnapshots.compactBytes(props)<=OperationStockSources.MAX_CONTEXT_BYTES)
        return JSONObject(props.toString())
    }
    fun chooserProps(props:JSONObject,uri:Uri,owner:String):JSONObject {
        val selected=requireNotNull(route(uri));require(selected.scope==null);val directory=directory(props,owner);val all=scopeInventory(directory.getJSONArray("scopes"));val projects=JSONArray();var company=false
        for(i in 0 until all.length()) {val row=all.getJSONObject(i);val scope=OperationStockSources.scope(row.getJSONObject("scope"));if(scope.projectId==null)company=true else projects.put(JSONObject().put("id",scope.projectId).put("label",row.getString("label")))}
        return JSONObject().put("action",selected.operation).put("projects",projects).put("companyAvailable",company && selected.operation in OperationStockSources.companyOperations).put("local",true)
    }
    fun directoryReadable(header:JSONObject,owner:String,now:Long):Boolean=runCatching {
        require(OperationStockSources.owner(owner));val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        require(header.optString("module")==DIRECTORY && header.optString("mobileScope")==owner && header.optString("stockScopeOrganizationId")==owner.substringAfter(':') && header.optString("stockScopeActorId")==owner.substringBefore(':') && directoryAccess(header.getJSONObject("stockScopeAccess")) && OperationStockSources.generation(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now))
        scopeInventory(header.getJSONArray("stockScopeMembers"));true
    }.getOrDefault(false)
    fun directoryMembers(header:JSONObject,owner:String,now:Long):List<OperationStockSources.Scope> {
        if(!directoryReadable(header,owner,now))return emptyList();val rows=scopeInventory(header.getJSONArray("stockScopeMembers"));return (0 until rows.length()).map {OperationStockSources.scope(rows.getJSONObject(it).getJSONObject("scope"))}
    }
    fun retainedScopes(owner:String,menu:String,history:JSONObject,load:(String)->JSONObject):List<OperationStockSources.Scope> {
        require(OperationStockSources.owner(owner) && OperationStockSources.generation(menu))
        val menus=(ProtectedOriginals.menus(owner,history)+menu).distinct();require(menus.size<=64)
        val scopes=mutableSetOf<OperationStockSources.Scope>()
        for(m in menus) {
            val queue=load(EditorRecovery.store(owner,m));val index=OperationStockDrafts.sourceIndex(queue)
            for(key in index.keys())scopes.add(OperationStockSources.Scope(OperationStockSources.project(index.getJSONObject(key))))
            for(ref in OperationStockLegacyOriginals.references(m,queue))scopes.add(OperationStockSources.Scope(ref.projectId))
        }
        require(scopes.size<=1000);return scopes.sortedBy {it.key}
    }
    fun context(props:JSONObject,owner:String,scope:OperationStockSources.Scope):JSONObject {
        require(OperationStockSources.owner(owner) && props.optString("organizationId")==owner.substringAfter(':') && props.optString("actorId")==owner.substringBefore(':') && OperationStockSources.project(props)==scope.projectId)
        return OperationStockSources.context(props)
    }
    fun select(props:JSONObject,uri:Uri,owner:String):JSONObject?=runCatching {
        val selected=route(uri)?:return null;val result=context(props,owner,requireNotNull(selected.scope))
        require(result.getJSONObject("access").getBoolean("view"))
        result.put("action",selected.operation).put("identity",selected.identity()?.json()?:JSONObject.NULL)
    }.getOrNull()
    /** This bounded navigation catalog is not an authority grant. It records
     * independently cached pages/scopes so a ledger change can refresh them. */
    fun cachedModules(value:JSONObject):List<String> {
        require(OperationStockSources.fields(value).all {id(it)!=null || OperationStockBalances.id(it)!=null} && value.length()<=4000)
        for(key in value.keys())require(value.opt(key)==true)
        return value.keys().asSequence().toList().sorted()
    }
    fun cachedModules(c:Context,base:String)=cachedModules(LocalWork.read(c,"$base:stock-cache"))
    fun remember(c:Context,base:String,name:String,current:()->Boolean) {
        require(id(name)!=null || OperationStockBalances.id(name)!=null)
        if(!current())return
        val prior=LocalWork.read(c,"$base:stock-cache");cachedModules(prior)
        if(prior.opt(name)==true)return
        val next=OperationStockSources.copy(prior).put(name,true);cachedModules(next)
        if(current())LocalWork.save(c,"$base:stock-cache",next)
    }

}
