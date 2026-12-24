package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** Local unresolved outcomes protect only overlapping ledger dependencies and
 * linked request headers. Stock does not alter execution readiness authority. */
internal object OperationStockInterlocks {
    sealed interface Focus {val project:String?}
    data class Stock(val target:OperationStockSources.Selection,val source:JSONObject?):Focus {override val project get()=target.projectId}
    data class Request(val target:OperationRequestSources.Target):Focus {override val project get()=target.projectId}
    data class Resources(val project:String?,val pairs:Set<String> = emptySet(),val receipts:Set<String> = emptySet(),val originals:Set<String> = emptySet(),val requestIds:Set<String> = emptySet(),val requestItems:Set<String> = emptySet(),val unknownRequest:Boolean=false)
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).map {value!!.getJSONObject(it)}
    private fun rawId(value:JSONObject,key:String)=value.optString(key).takeIf(OperationStockSources::rawUuid)?.lowercase()
    fun resources(source:JSONObject):Resources {
        val s=OperationStockSources.source(source);val f=s.getJSONObject("fragments");val operation=s.getString("operation");val project=OperationStockSources.project(s)
        if(operation==OperationStockSources.REVERSAL) {
            val original=f.getJSONObject("original").getJSONObject("body");val record=original.getJSONObject("record");val request=record.optString("request_item_id").takeIf(OperationStockSources::uuid)
            return Resources(project,pairs=rows(original.getJSONArray("movements")).map {it.getString("lot_id")+":"+it.getString("location_id")}.toSet(),originals=setOf(record.getString("id")),requestItems=setOfNotNull(request),unknownRequest=request!=null)
        }
        val lot=f.optJSONObject("lot")?.getJSONObject("proof")?.getString("id");val pairs=if(lot==null)emptySet() else listOfNotNull(f.optJSONObject("source"),f.optJSONObject("destination")).map {lot+":"+it.getJSONObject("proof").getString("id")}.toSet()
        val receipt=f.optJSONObject("receipt")?.getJSONObject("proof")?.getString("id");val original=f.optJSONObject("originalIssue")?.getJSONObject("proof")?.getString("id");val request=f.optJSONObject("requestItem")
        return Resources(project,pairs,setOfNotNull(receipt),setOfNotNull(original),setOfNotNull(request?.getJSONObject("body")?.getString("requestId")),setOfNotNull(request?.getJSONObject("proof")?.getString("id")))
    }
    fun legacyResources(operation:String,project:String?,input:JSONObject):Resources {
        require(operation in OperationStockSources.operations)
        val lot=rawId(input,"lot_id");val pairs=if(lot==null)emptySet() else listOfNotNull(rawId(input,"source_location_id"),rawId(input,"destination_location_id")).map {"$lot:$it"}.toSet()
        val original=rawId(input,"original_transaction_id");val request=rawId(input,"request_item_id")
        return Resources(project,pairs,setOfNotNull(rawId(input,"receipt_item_id")),setOfNotNull(original),requestItems=setOfNotNull(request),unknownRequest=operation==OperationStockSources.ISSUE || operation==OperationStockSources.REVERSAL)
    }
    fun overlaps(a:Resources,b:Resources):Boolean {
        if(a.pairs.any {it in b.pairs} || a.receipts.any {it in b.receipts} || a.originals.any {it in b.originals} || a.requestIds.any {it in b.requestIds} || a.requestItems.any {it in b.requestItems})return true
        return a.project==b.project && (a.unknownRequest && (b.unknownRequest || b.requestIds.isNotEmpty() || b.requestItems.isNotEmpty()) || b.unknownRequest && (a.requestIds.isNotEmpty() || a.requestItems.isNotEmpty()))
    }
    private fun requestRelated(resources:Resources,project:String,request:String?)=request!=null && resources.project==project && (request in resources.requestIds || resources.unknownRequest)
    fun legacy(owner:String,all:JSONObject):JSONObject {
        val result=OperationStockCommands.legacyEdits(owner,all)
        for(key in all.keys().asSequence()) {val body=all.optJSONObject(key)?.optJSONObject("body");val kind=body?.optString("kind")
            if(OperationRequestSources.operations.any {key.startsWith("$owner:cmd_op_$it:")} || body?.optString("scope")==owner && kind?.removePrefix("cmd_op_") in OperationRequestSources.operations)result.put(key,all.get(key))}
        return result
    }
    fun scan(owner:String,menu:String,focus:Focus,global:JSONObject,load:(String)->ProtectedOriginals.Observation):ProtectedOriginals.EvidenceScan {
        require(OperationStockSources.owner(owner) && OperationStockSources.generation(menu));val expected=linkedMapOf<String,String>();var held=false
        if(focus is Request && focus.target.requestId==null)return ProtectedOriginals.EvidenceScan(ProtectedOriginals.Evidence(),expected)
        fun observe(key:String):JSONObject {val found=load(key);require(expected[key]==null || expected[key]==found.stamp);expected[key]=found.stamp;return found.value}
        return try {
            val current=when(focus) {is Stock->{val source=requireNotNull(focus.source);require(source.getString("organizationId")==owner.substringAfter(':') && source.getString("actorId")==owner.substringBefore(':') && OperationStockSources.project(source)==focus.project && source.getString("operation")==focus.target.operation && OperationStockSources.exact(source.getJSONObject("target"),focus.target.publicJson()));resources(source)};is Request->Resources(focus.project,requestIds=setOfNotNull(focus.target.requestId))}
            val menus=ProtectedOriginals.menus(owner,observe("editor:$owner:menu-history"));require(menu in menus && menus.size<=64)
            for(sourceMenu in menus) {
                val queue=observe(EditorRecovery.store(owner,sourceMenu));val all=rows(queue.optJSONArray("rows"));require(all.size<=250 && all.map {it.getString("key")}.distinct().size==all.size);val refs=ProtectedOriginals.references(sourceMenu,queue)
                for(row in all) {
                    if(OperationStockCommands.marked(row))require(ProtectedOriginals.Stock(sourceMenu,OperationStockCommands.target(row).identity) in refs)
                    else if(OperationStockCommands.stock(row))held=true
                    if(OperationStockCommands.legacy(row)) {
                        if(!OperationStockLegacyOriginals.proven(row)) {held=true;continue}
                        val op=OperationStockLegacyOriginals.action(row);val project=OperationStockLegacyOriginals.project(row);val raw=row.getJSONObject("input").getJSONObject("values").getJSONObject("input")
                        val r=legacyResources(op,project,raw)
                        if(op==OperationStockSources.REVERSAL && (focus is Stock && focus.project==project || focus is Request && focus.project==project) || overlaps(current,r))held=true
                    }
                    if(focus is Stock && OperationRequestCommands.marked(row)) {val target=OperationRequestCommands.target(row);require(ProtectedOriginals.Request(sourceMenu,target.operation,target.projectId,target.recordId) in refs)}
                    if(focus is Stock && OperationRequestCommands.legacy(row)) {
                        val input=row.optJSONObject("input");val command=input?.optJSONObject("values")?:input;val raw=command?.optJSONObject("input");val op=command?.optString("action")?:command?.optString("operation")
                        if(op!=OperationRequestSources.CREATE) {val project=raw?.let {rawId(it,"project_id")}?:input?.optString("projectId")?.takeIf(OperationStockSources::uuid);val id=raw?.let {rawId(it,"id")};if(project==null || current.project==project && (id==null || id in current.requestIds || current.unknownRequest))held=true}
                    }
                }
                for(ref in refs) {
                    if(ref is ProtectedOriginals.Stock) {
                        if(focus is Stock && sourceMenu==menu && ref.identity==focus.target.identity)continue
                        val data=ProtectedOriginals.document(owner,ref,observe(ProtectedOriginals.storage(owner,ref)));val shown=ProtectedOriginals.inspect(ref,data,queue)
                        if(shown.getString("status") !in setOf("pending","sending","review"))continue
                        val r=resources(shown.getJSONObject("source"));if(overlaps(current,r))held=true
                    } else if(focus is Stock && ref is ProtectedOriginals.Request) {
                        if(current.requestIds.isEmpty() && !current.unknownRequest)continue
                        val data=ProtectedOriginals.document(owner,ref,observe(ProtectedOriginals.storage(owner,ref)));val shown=ProtectedOriginals.inspect(ref,data,queue)
                        if(shown.getString("status") in setOf("pending","sending","review") && requestRelated(current,ref.projectId,shown.optJSONObject("target")?.optString("requestId")?.takeIf(OperationRequestSources::uuid)))held=true
                    }
                }
            }
            val old=legacy(owner,global);require(old.length()<=250)
            for(key in old.keys().asSequence()) {
                val value=old.getJSONObject(key);val body=value.getJSONObject("body");val kind=body.getString("kind")
                if(OperationStockCommands.legacyEdit(kind)) {
                    val original=OperationStockLegacyEdits.original(owner,key,value);val r=legacyResources(original.operation,original.projectId,original.input)
                    if(original.operation==OperationStockSources.REVERSAL && current.project==original.projectId || overlaps(current,r))held=true
                } else if(focus is Stock) {
                    val operation=kind.removePrefix("cmd_op_");require(operation in OperationRequestSources.operations && body.getString("scope")==owner && OperationStockSources.uuid(body.optString("id")) && key=="$owner:$kind:${body.getString("id")}" && OperationStockSources.uuid(value.optString("token")))
                    val fields=body.getJSONObject("fields");require(OperationStockSources.fields(fields)==setOf("payload"));val parser=JSONTokener(fields.getString("payload"));val payload=parser.nextValue();require(payload is JSONObject && parser.nextClean()==0.toChar() && OperationStockSources.fields(payload)==setOf("action","input") && payload.getString("action")==operation)
                    if(operation==OperationRequestSources.CREATE)continue
                    val raw=payload.getJSONObject("input");val project=rawId(raw,"project_id");val id=rawId(raw,"id");if(project==null || current.project==project && (id==null || id in current.requestIds || current.unknownRequest))held=true
                }
            }
            ProtectedOriginals.EvidenceScan(ProtectedOriginals.Evidence(pending=held),expected)
        } catch(_:Exception) {ProtectedOriginals.EvidenceScan(ProtectedOriginals.Evidence(pending=true),expected)}
    }
    data class Guard(val owner:String,val menu:String,val session:String,val evidence:ProtectedOriginals.Evidence,val expected:Map<String,String>,val legacyStamp:String,val refreshStamp:String) {
        fun current(c:Context)=runCatching {EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session && legacyStamp==EditorRecovery.fingerprint(legacy(owner,LocalWork.read(c,"edits"))) && refreshStamp==EditorRecovery.fingerprint(OperationRefresh.snapshot(c,owner,"editor:$owner:$menu:quotation-options"))}.getOrDefault(false)
        fun unchanged(c:Context)=current(c) && expected.all {(key,stamp)->LocalWork.editorSnapshot(c,key).stamp==stamp}
    }
    fun read(c:Context,owner:String,menu:String,focus:Focus):Guard {
        require(EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c);val global=LocalWork.read(c,"edits");val result=scan(owner,menu,focus,global){key->LocalWork.editorSnapshot(c,key).let {ProtectedOriginals.Observation(it.value,it.stamp)}}
        val refresh=OperationRefresh.snapshot(c,owner,"editor:$owner:$menu:quotation-options");val module=when(focus) {is Stock->OperationStockSources.module(focus.target.scope);is Request->OperationRequestWorkspaces.PREFIX+focus.project}
        val evidence=if(OperationRefresh.token(refresh,module)!=null)result.evidence.merge(ProtectedOriginals.Evidence(pending=true)) else result.evidence
        return Guard(owner,menu,session,evidence,result.expected,EditorRecovery.fingerprint(legacy(owner,global)),EditorRecovery.fingerprint(refresh)).also {require(it.unchanged(c))}
    }
}
