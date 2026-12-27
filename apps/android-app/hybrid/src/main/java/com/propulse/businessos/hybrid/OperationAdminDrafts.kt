package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Owner-bound, encrypted preparations outlive menu generations. Every attempt
 * freezes the original input before I/O. An uncertain attempt is read-only. */
internal object OperationAdminDrafts {
    private fun copy(v:JSONObject)=OperationAdminSources.copy(v)
    private fun exact(a:Any?,b:Any?)=OperationAdminSources.exact(a,b)
    fun storage(owner:String)="editor:$owner:operation-admin"
    private val states=setOf("draft","pending","sending","review","done","cancelled")
    fun document(value:JSONObject,owner:String):JSONObject {
        require(owner.split(':').size==2 && owner.split(':').all(OperationAdminSources::validId))
        if(value.length()==0)return JSONObject().put("format",1).put("owner",owner).put("items",JSONObject())
        require(OperationAdminSources.keys(value)==setOf("format","owner","items") && value.opt("format")==1 && value.getString("owner")==owner)
        val items=value.getJSONObject("items");require(items.length()<=250)
        for(id in items.keys().asSequence()){require(OperationAdminSources.validId(id));slot(items.getJSONObject(id),owner,id)}
        require(JsonUtf8.bytes(value).size<=6*1024*1024);return copy(value)
    }
    fun slot(v:JSONObject,owner:String,id:String):JSONObject {
        require(v.getString("draftId")==id && OperationAdminSources.validId(id) && v.getString("status") in states && OperationAdminSources.integer(v.opt("created"),1,9007199254740991)>0)
        val s=OperationAdminSources.scope(v.getJSONObject("scope"));OperationAdminSources.context(v.getJSONObject("source"),owner,s);OperationAdminSources.raw(s.operation,v.getJSONObject("values"))
        require(OperationAdminSources.keys(v).all {it in setOf("draftId","scope","source","values","status","created","submissionId","command","attempted","claim","receipt","message","reviews")})
        v.optJSONArray("reviews")?.let {a->require(a.length()<=25);for(i in 0 until a.length()){val review=a.getJSONObject(i);require(OperationAdminSources.keys(review)==setOf("source","values","at")&&OperationAdminSources.integer(review.opt("at"),1,9007199254740991)>0);OperationAdminSources.context(review.getJSONObject("source"),owner,s);OperationAdminSources.raw(s.operation,review.getJSONObject("values"))}}
        if(v.has("submissionId")){require(OperationAdminSources.validId(v.getString("submissionId")) && exact(v.getJSONObject("command"),OperationAdminSources.command(s,v.getJSONObject("source"),v.getJSONObject("values"))))}
        if(v.getString("status") in setOf("pending","sending","review","done"))require(v.has("submissionId"))
        if(v.getString("status")=="draft")require(!v.has("submissionId") && !v.has("attempted") && !v.has("claim") && !v.has("receipt"))
        if(v.has("attempted"))require(v.opt("attempted")==true && v.getString("status") in setOf("sending","review","done"))
        if(v.has("claim"))require(v.getString("status")=="sending" && OperationAdminSources.validId(v.getString("claim")))
        if(v.getString("status")=="sending")require(v.opt("attempted")==true && v.has("claim"))
        if(v.getString("status")=="done")require(v.opt("attempted")==true && OperationAdminSources.receipt(owner,v.getJSONObject("command"),v.getString("submissionId"),v.getJSONObject("receipt")))
        else require(!v.has("receipt"))
        if(v.getString("status")=="cancelled")require(!v.has("attempted") && !v.has("claim"))
        return v
    }
    private fun token(v:JSONObject?,source:JSONObject)=EditorRecovery.fingerprint(JSONObject().put("original",v?:JSONObject.NULL).put("current",source))
    fun view(v:JSONObject?,source:JSONObject,owner:String,id:String):JSONObject {
        if(v!=null)slot(v,owner,id)
        val status=v?.getString("status")?:"empty";val unchanged=v!=null && exact(v.getJSONObject("source"),source)
        return JSONObject().put("draftId",id).put("token",token(v,source)).put("original",v?:JSONObject.NULL).put("current",source)
            .put("canSave",status in setOf("empty","draft")).put("canSubmit",status=="draft" && unchanged && source.getJSONObject("access").getBoolean("submit"))
            .put("canReview",status=="draft" && !unchanged).put("canCancel",v!=null && status in setOf("draft","pending","review") && !v.has("attempted"))
            .put("canCheckReceipt",status in setOf("sending","review") && v?.opt("attempted")==true)
    }
    fun save(value:JSONObject,owner:String,id:String,source:JSONObject,scope:OperationAdminSources.Scope,raw:JSONObject,expected:String):JSONObject {
        val d=document(value,owner);val items=d.getJSONObject("items");val before=items.optJSONObject(id);require(expected==token(before,source) && (before==null||before.getString("status")=="draft"))
        if(before!=null)require(exact(before.getJSONObject("scope"),scope.json())) else require(items.length()<250)
        val next=before?.let(::copy)?:JSONObject().put("draftId",id).put("scope",scope.json()).put("source",copy(source)).put("status","draft").put("created",System.currentTimeMillis())
        next.put("values",OperationAdminSources.raw(scope.operation,raw));items.put(id,next);return document(d,owner)
    }
    fun transition(value:JSONObject,owner:String,id:String,source:JSONObject,expected:String,action:String,submission:String?=null):JSONObject {
        val d=document(value,owner);val items=d.getJSONObject("items");val v=items.getJSONObject(id);require(expected==token(v,source));val shown=view(v,source,owner,id)
        when(action){
            "review"->{require(shown.getBoolean("canReview"));val reviews=v.optJSONArray("reviews")?:JSONArray();require(reviews.length()<25){"This preparation has reached its review history budget. Its originals remain saved."};reviews.put(JSONObject().put("source",copy(v.getJSONObject("source"))).put("values",copy(v.getJSONObject("values"))).put("at",System.currentTimeMillis()));v.put("reviews",reviews).put("source",copy(source))}
            "cancel"->{require(shown.getBoolean("canCancel"));v.put("status","cancelled")}
            "submit"->{require(shown.getBoolean("canSubmit") && submission!=null && OperationAdminSources.validId(submission));
                require(items.keys().asSequence().map {items.getJSONObject(it)}.none {it.getString("draftId")!=id && it.has("submissionId") && it.getString("submissionId")==submission})
                OperationAdminSources.input(OperationAdminSources.command(OperationAdminSources.scope(v.getJSONObject("scope")),source,v.getJSONObject("values")));OperationAdminSources.references(source,v.getJSONObject("values"))
                val scope=OperationAdminSources.scope(v.getJSONObject("scope"));require(scope.recordId==null || items.keys().asSequence().map {items.getJSONObject(it)}.none {it.getString("draftId")!=id && it.getString("status") in setOf("pending","sending","review") && exact(it.getJSONObject("scope"),scope.json())})
                v.put("submissionId",submission).put("command",OperationAdminSources.command(scope,source,v.getJSONObject("values"))).put("status","pending")
            }
            else->error("Unknown administration preparation action")
        };return document(d,owner)
    }
    fun claim(value:JSONObject,owner:String,id:String,source:JSONObject,claim:String):JSONObject {
        val d=document(value,owner);val v=d.getJSONObject("items").getJSONObject(id);require(OperationAdminSources.validId(claim) && v.getString("status")=="pending" && !v.has("attempted"))
        if(!exact(v.getJSONObject("source"),source)||!source.getJSONObject("access").getBoolean("submit"))v.put("status","review").put("message","Current administration source changed. This original was never dispatched; cancel it before preparing a reviewed replacement.")
        else v.put("status","sending").put("attempted",true).put("claim",claim)
        return document(d,owner)
    }
    fun resolve(value:JSONObject,owner:String,id:String,original:JSONObject,result:JSONObject,lookup:Boolean):JSONObject {
        val d=document(value,owner);val v=d.getJSONObject("items").getJSONObject(id);require(exact(v,original) && v.getString("status") in setOf("sending","review") && v.opt("attempted")==true)
        if(OperationAdminSources.receipt(owner,v.getJSONObject("command"),v.getString("submissionId"),result)){v.remove("claim");v.remove("message");v.put("receipt",copy(result)).put("status","done")}
        else if(!lookup){v.remove("claim");v.put("status","review").put("message","Delivery unconfirmed. Check the original receipt; this submission will not be sent twice.")}
        return document(d,owner)
    }
    data class LegacyGuard(val expected:Map<String,String>,val edits:String)
    private fun legacyGuard(c:Context,owner:String,scope:OperationAdminSources.Scope):LegacyGuard {
        val expected=linkedMapOf<String,String>();val historyKey="editor:$owner:menu-history";val history=LocalWork.editorSnapshot(c,historyKey);expected[historyKey]=history.stamp
        val menus=ProtectedOriginals.menus(owner,history.value);require(menus.size<=64){"Earlier workspace history must be reviewed before administration delivery."}
        for(menu in menus){val key=EditorRecovery.store(owner,menu);val snapshot=LocalWork.editorSnapshot(c,key);expected[key]=snapshot.stamp;val rows=snapshot.value.optJSONArray("rows")?:JSONArray()
            for(i in 0 until rows.length()){val row=rows.getJSONObject(i);if(!OperationAdminSources.legacy(row)||row.optString("state") !in setOf("pending","sending","review"))continue
                val envelope=row.getJSONObject("input");val command=if(row.optString("kind")=="operation")envelope else envelope.optJSONObject("values");val action=command?.optString("action")?.ifEmpty {command.optString("operation")};val input=command?.optJSONObject("input")
                if(action==scope.operation && (scope.recordId==null||input?.optString("id").isNullOrEmpty()||input?.optString("id")==scope.recordId))error("An earlier administration command remains held. Inspect its original before preparing a replacement.")
            }
        }
        val edits=LocalWork.read(c,"edits");for(key in edits.keys().asSequence()){val body=edits.optJSONObject(key)?.optJSONObject("body")?:continue;if(body.optString("scope")==owner && body.optString("kind")=="cmd_op_${scope.operation}")error("An earlier administration command remains held with its exact original values.")}
        return LegacyGuard(expected,EditorRecovery.fingerprint(edits))
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        require(ModuleRuntime.enabled(c));if(request.optString("action").startsWith("recover"))return recover(c,owner,menu,page,request);val scope=OperationAdminSources.scope(request.getJSONObject("scope"));require(OperationAdminSources.route(page)==scope)
        val access=OperationAdminSources.read(c,owner,menu,scope);val key=storage(owner);val saved=LocalWork.editorSnapshot(c,key);val d=document(saved.value,owner);val items=d.getJSONObject("items");val action=request.getString("action")
        fun current()=EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==access.session
        if(action=="list"){
            require(OperationAdminSources.keys(request)==setOf("scope","action","cursor"));val cursor=if(request.isNull("cursor"))null else request.getString("cursor").also {require(OperationAdminSources.validId(it))}
            val listed=items.keys().asSequence().sorted().filter {cursor==null||it>cursor}.map {items.getJSONObject(it)}.filter {exact(it.getJSONObject("scope"),scope.json())}.take(26).toList()
            require(current());return history(listed)
        }
        val id=request.getString("draftId");require(OperationAdminSources.validId(id));val v=items.optJSONObject(id)
        if(v!=null)require(exact(v.getJSONObject("scope"),scope.json()))
        val basic=setOf("scope","action","draftId");require(OperationAdminSources.keys(request)==basic+when(action){"read"->emptySet();"save"->setOf("token","values");"replace"->setOf("token","replacementId");"submit"->setOf("token","submissionId");"review","cancel","checkReceipt"->setOf("token");else->error("Unknown administration request")})
        if(action=="read"){require(current());return view(v,access.context,owner,id)}
        val expected=request.getString("token")
        if(action=="checkReceipt"){val shown=view(v,access.context,owner,id);require(shown.getBoolean("canCheckReceipt") && shown.getString("token")==expected && PhoneSync.enabled(c,owner) && current());wake(c,owner,menu,id,true);return shown}
        val returnId=if(action=="replace")request.getString("replacementId").also {require(OperationAdminSources.validId(it)&&!items.has(it)&&v?.getString("status")=="cancelled"&&expected==token(v,access.context))} else id
        val guard=if(action=="submit")legacyGuard(c,owner,scope) else null
        val next=if(action=="replace")save(d,owner,returnId,access.context,scope,v!!.getJSONObject("values"),token(null,access.context)) else if(action=="save")save(d,owner,id,access.context,scope,request.getJSONObject("values"),expected) else transition(d,owner,id,access.context,expected,action,request.optString("submissionId").takeIf {it.isNotEmpty()})
        require(LocalWork.editorTransaction(c,mapOf(key to saved.stamp,access.key to access.stamp)+(guard?.expected?:emptyMap()),mapOf(key to next),{current()&&(guard==null||guard.edits==EditorRecovery.fingerprint(LocalWork.read(c,"edits")))})) {"Administration changed. Reopen the original preparation."}
        if(action=="submit"){Edits.schedule(c);wake(c,owner,menu,id,false)}
        return view(next.getJSONObject("items").getJSONObject(returnId),access.context,owner,returnId)
    }
    private fun wake(c:Context,owner:String,menu:String,id:String,lookup:Boolean){val app=c.applicationContext;Edits.network.execute {runCatching {dispatch(app,owner,menu,id,lookup){true}}}}
    private fun dispatch(c:Context,owner:String,menu:String,id:String,lookup:Boolean,active:()->Boolean):Boolean {
        val session=LocalWork.session(c);fun current()=active() && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c)
        if(!current())return false
        val prepared=LocalWork.io.submit<JSONObject?> {
            if(!current())return@submit null
            val key=storage(owner);val saved=LocalWork.editorSnapshot(c,key);val d=document(saved.value,owner);val v=d.getJSONObject("items").optJSONObject(id)?:return@submit null
            val scope=OperationAdminSources.scope(v.getJSONObject("scope"));val access=if(lookup)OperationAdminSources.readRecovery(c,owner,menu).also {require(OperationAdminSources.canRecover(it.context,v))} else OperationAdminSources.read(c,owner,menu,scope)
            if(lookup){if(v.getString("status") !in setOf("sending","review")||v.opt("attempted")!=true)return@submit null;return@submit copy(v)}
            if(v.getString("status")!="pending"||v.has("attempted"))return@submit null
            val refreshKey="editor:$owner:$menu:quotation-options:operation-refresh";val refresh=LocalWork.editorSnapshot(c,refreshKey);if(OperationRefresh.token(refresh.value,scope.module)!=null)return@submit null
            val guard=legacyGuard(c,owner,scope);val next=claim(d,owner,id,access.context,UUID.randomUUID().toString());require(LocalWork.editorTransaction(c,mapOf(key to saved.stamp,access.key to access.stamp,refreshKey to refresh.stamp)+guard.expected,mapOf(key to next),{current()&&guard.edits==EditorRecovery.fingerprint(LocalWork.read(c,"edits"))}))
            next.getJSONObject("items").getJSONObject(id).takeIf {it.getString("status")=="sending"}?.let(::copy)
        }.get()?:return false
        fun eligible()=current() && LocalWork.io.submit<Boolean>{
            if(!current())return@submit false;val d=document(LocalWork.editorSnapshot(c,storage(owner)).value,owner);val actual=d.getJSONObject("items").optJSONObject(id)?:return@submit false
            val access=if(lookup)OperationAdminSources.readRecovery(c,owner,menu).also {require(OperationAdminSources.canRecover(it.context,actual))} else OperationAdminSources.read(c,owner,menu,OperationAdminSources.scope(actual.getJSONObject("scope")))
            if(!lookup)legacyGuard(c,owner,OperationAdminSources.scope(actual.getJSONObject("scope")))
            exact(actual,prepared) && (lookup||exact(actual.getJSONObject("source"),access.context)&&access.context.getJSONObject("access").getBoolean("submit"))
        }.get()
        val result=runCatching {NativeCallApi(c,"").operationAdmin(owner,prepared.getJSONObject("command"),prepared.getString("submissionId"),lookup,::eligible)}.getOrElse {JSONObject().put("ok",false)}
        if(!current())return true
        LocalWork.io.submit {
            if(!current())return@submit
            val key=storage(owner);val saved=LocalWork.editorSnapshot(c,key);val d=document(saved.value,owner);val actual=d.getJSONObject("items").optJSONObject(id)?:return@submit
            if(!exact(actual,prepared))return@submit
            val access=if(lookup)OperationAdminSources.readRecovery(c,owner,menu).also {require(OperationAdminSources.canRecover(it.context,actual))} else OperationAdminSources.read(c,owner,menu,OperationAdminSources.scope(actual.getJSONObject("scope")))
            val next=resolve(d,owner,id,prepared,result,lookup)
            val expected=mutableMapOf(key to saved.stamp,access.key to access.stamp);val writes=mutableMapOf(key to next)
            if(next.getJSONObject("items").getJSONObject(id).getString("status")=="done"){
                val refreshKey="editor:$owner:$menu:quotation-options:operation-refresh";val refresh=LocalWork.editorSnapshot(c,refreshKey);expected[refreshKey]=refresh.stamp
                writes[refreshKey]=OperationRefresh.recordAdmin(refresh.value,OperationAdminSources.scope(actual.getJSONObject("scope")),java.util.UUID.randomUUID().toString(),scopes(c,owner))
            }
            require(LocalWork.editorTransaction(c,expected,writes,::current))
        }.get()
        return true
    }
    fun scopes(c:Context,owner:String):List<OperationAdminSources.Scope> {
        val d=document(LocalWork.editorSnapshot(c,storage(owner)).value,owner);val items=d.getJSONObject("items");return items.keys().asSequence().map {OperationAdminSources.scope(items.getJSONObject(it).getJSONObject("scope"))}.distinct().toList()
    }
    private fun history(rows:List<JSONObject>):JSONObject {
        val shown=rows.take(25).map {r->JSONObject().put("draftId",r.getString("draftId")).put("status",r.getString("status")).put("created",r.getLong("created")).also {if(r.has("submissionId"))it.put("submissionId",r.getString("submissionId"))}}
        return JSONObject().put("items",JSONArray(shown)).put("next",if(rows.size>25)rows[24].getString("draftId") else JSONObject.NULL)
    }
    private fun recoveryView(v:JSONObject,access:JSONObject,owner:String):JSONObject {
        require(OperationAdminSources.canRecover(access,v));slot(v,owner,v.getString("draftId"));val raw=copy(v);val source=raw.getJSONObject("source");source.put("choices",JSONObject().put("projects",JSONArray()).put("members",JSONArray()).put("vendors",JSONArray()));raw.optJSONArray("reviews")?.let {a->for(i in 0 until a.length())a.getJSONObject(i).getJSONObject("source").put("choices",JSONObject().put("projects",JSONArray()).put("members",JSONArray()).put("vendors",JSONArray()))}
        return JSONObject().put("original",raw).put("token",token(v,access)).put("readOnly",true).put("canCheckReceipt",v.getString("status") in setOf("sending","review")&&v.opt("attempted")==true)
            .put("canCancel",v.getString("status") in setOf("draft","pending","review")&&!v.has("attempted"))
    }
    private fun recover(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        require(page.encodedPath==OperationAdminSources.RECOVERY_PATH && page.encodedQuery==null && page.encodedFragment==null)
        val access=OperationAdminSources.readRecovery(c,owner,menu);val key=storage(owner);val snapshot=LocalWork.editorSnapshot(c,key);val d=document(snapshot.value,owner);val items=d.getJSONObject("items")
        fun current()=EditorRecovery.current(c,owner,menu)&&LocalWork.session(c)==access.session
        val action=request.getString("action")
        if(action=="recoverList"){
            require(OperationAdminSources.keys(request)==setOf("action","cursor"));val cursor=if(request.isNull("cursor"))null else request.getString("cursor").also {require(OperationAdminSources.validId(it))}
            val rows=items.keys().asSequence().sorted().filter {cursor==null||it>cursor}.map {items.getJSONObject(it)}.filter {OperationAdminSources.canRecover(access.context,it)}.take(26).toList();val result=history(rows)
            for(i in 0 until result.getJSONArray("items").length())result.getJSONArray("items").getJSONObject(i).put("scope",rows[i].getJSONObject("scope"))
            require(current());return result
        }
        require(action in setOf("recoverRead","recoverCancel","recoverReceipt") && OperationAdminSources.keys(request)==setOf("action","draftId")+(if(action=="recoverRead")emptySet()else setOf("token")))
        val id=request.getString("draftId");require(OperationAdminSources.validId(id));val v=items.getJSONObject(id);val shown=recoveryView(v,access.context,owner);require(current())
        if(action!="recoverRead")require(request.getString("token")==shown.getString("token"))
        if(action=="recoverReceipt"){require(shown.getBoolean("canCheckReceipt")&&PhoneSync.enabled(c,owner));wake(c,owner,menu,id,true)}
        if(action=="recoverCancel"){require(shown.getBoolean("canCancel"));v.put("status","cancelled");require(LocalWork.editorTransaction(c,mapOf(key to snapshot.stamp,access.key to access.stamp),mapOf(key to document(d,owner)),::current));return recoveryView(v,access.context,owner)}
        return shown
    }
    /** Unknown receipt lookups cannot consume the independent pending budget. */
    fun select(value:JSONObject,owner:String,after:String?):List<Pair<String,Boolean>> {
        val items=document(value,owner).getJSONObject("items");val rows=items.keys().asSequence().sorted().map {items.getJSONObject(it)}.toList()
        val pending=rows.filter {it.getString("status")=="pending"}.take(4).map {it.getString("draftId") to false}
        val uncertain=rows.filter {it.getString("status") in setOf("sending","review")&&it.opt("attempted")==true}.map {it.getString("draftId")}
        val rotate=if(after==null)uncertain else uncertain.filter {it>after}+uncertain.filter {it<=after}
        return pending+rotate.take(4).map {it to true}
    }
    private val cursors=java.util.concurrent.ConcurrentHashMap<String,String>()
    fun drain(c:Context,active:()->Boolean):Boolean {
        val owner=ChatFiles.scope(c);val menu=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu",null)?:return false
        if(owner.length!=73||!ModuleRuntime.enabled(c)||!PhoneSync.enabled(c,owner)||!SavedWebsite.connected(c))return false
        val list=LocalWork.io.submit<List<Pair<String,Boolean>>>{select(LocalWork.editorSnapshot(c,storage(owner)).value,owner,cursors[owner])}.get()
        for((id,lookup) in list){if(!active())return false;if(lookup)cursors[owner]=id;runCatching {dispatch(c,owner,menu,id,lookup,active)}}
        return list.any {!it.second}
    }
}
