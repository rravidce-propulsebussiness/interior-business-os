package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** A newly queued project has no server ID yet. Keep further panels and unit
 * controls beside that immutable creation, never inside its in-flight input.
 * Only an explicit, version-checked promotion joins the saved project editor. */
internal object CutlistLocalDrafts {
    private val hash=Regex("[0-9a-f]{64}")
    private val waiting=setOf("pending","sending","review")
    private val fields=setOf("localCutlistParent","creation","editToken","document")
    private fun list(rows:JSONArray)=(0 until rows.length()).map {rows.getJSONObject(it)}
    private fun same(a:Any?,b:Any?)=EditorRecovery.fingerprint(a)==EditorRecovery.fingerprint(b)
    private fun keys(value:JSONObject)=value.keys().asSequence().toSet()
    private fun version(value:Any?)=(value is Int || value is Long) && (value as Number).toLong() in 1..9007199254740990L
    fun marked(row:JSONObject)=row.optJSONObject("input")?.has("localCutlistParent")==true

    fun valid(row:JSONObject):Boolean=runCatching {
        val input=row.getJSONObject("input")
        require(row.optString("kind")=="cutlist" && row.optString("state")=="draft" &&
            keys(row).all {it in setOf("key","kind","state","label","input","created")} &&
            row.opt("label") is String && row.getString("label").length<=300 &&
            NativeCallUiPolicy.validConnection(row.optString("key")))
        require(keys(input)==fields || keys(input)==fields+"controls")
        require(NativeCallUiPolicy.validConnection(input.optString("localCutlistParent")) &&
            input.getString("localCutlistParent")!=row.getString("key") &&
            NativeCallUiPolicy.validConnection(input.optString("editToken")))
        val creation=input.getJSONObject("creation")
        require(keys(creation)==setOf("document") && creation.optJSONObject("document")!=null &&
            input.optJSONObject("document")!=null && (!input.has("controls") || input.optJSONObject("controls")!=null))
        if(row.has("created"))require((row.opt("created") is Int || row.opt("created") is Long) && row.getLong("created")>=0)
        true
    }.getOrDefault(false)

    private fun receipt(row:JSONObject):Boolean {
        val input=row.optJSONObject("input")?:return false
        return row.optString("kind")=="cutlist" && row.optString("state")=="done" && !row.has("file") && !row.has("recovery") &&
            NativeCallUiPolicy.validConnection(row.optString("remote")) && keys(input)==setOf("id","version") &&
            input.optString("id")==row.optString("remote") && version(input.opt("version"))
    }

    private fun creation(row:JSONObject):Boolean {
        val input=row.optJSONObject("input")?:return false
        return row.optString("kind")=="cutlist" && row.optString("state") in waiting && !row.has("file") &&
            !row.has("recovery") && !row.has("remote") && keys(input)==setOf("document") && input.optJSONObject("document")!=null
    }

    private fun bound(child:JSONObject,source:JSONObject,first:Boolean=false):Boolean {
        if(!valid(child) || source.optString("kind")!="cutlist" || source.has("file") || source.has("recovery") ||
            child.getJSONObject("input").getString("localCutlistParent")!=source.optString("key"))return false
        val input=child.getJSONObject("input")
        return if(source.optString("state") in waiting) !source.has("remote") && same(input.getJSONObject("creation"),source.optJSONObject("input"))
            else !first && receipt(source)
    }

    fun readable(row:JSONObject,rows:JSONArray):Boolean {
        if(!marked(row))return true
        val source=list(rows).singleOrNull {it.optString("key")==row.getJSONObject("input").optString("localCutlistParent")}
        return source!=null && bound(row,source)
    }

    // Preserve the pair even if an older client drops unknown drafts or trims
    // successful history. Row-at-a-time recovery must not split this binding.
    fun protectedKeys(rows:JSONArray):Set<String> = list(rows).filter(::marked).flatMap {
        listOf(it.optString("key"),it.getJSONObject("input").optString("localCutlistParent"))
    }.filter {it.isNotEmpty()}.toSet()

    private fun transition(before:JSONObject,after:JSONObject,confirmed:(JSONObject,JSONObject)->Boolean) {
        require(after.optString("kind")=="cutlist" && !after.has("file") && !after.has("recovery"))
        val from=before.optString("state");val to=after.optString("state")
        require(when(from) {
            "pending" -> to in setOf("pending","sending")
            "sending" -> to in setOf("sending","review","done")
            "review" -> to=="review"
            "done" -> to=="done"
            else -> false
        }) {"The original project creation cannot be resubmitted. Keep its saved copy for review."}
        if(to=="done") {
            require(receipt(after)) {"The project creation receipt is incomplete. Its saved copy is retained."}
            if(from=="done")require(same(before.getJSONObject("input"),after.getJSONObject("input")) && before.getString("remote")==after.getString("remote"))
            else require(confirmed(before,after)) {"The synced project has not yet confirmed this creation. Keep its saved copy for review."}
        } else require(!after.has("remote") && same(before.getJSONObject("input"),after.optJSONObject("input"))) {
            "The original project creation keeps its submitted panels. Further changes stay in a separate draft."
        }
    }

    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean,
              confirmed:(JSONObject,JSONObject)->Boolean={_,_->false}):JSONArray {
        val old=list(prior).associateBy {it.getString("key")}
        val proposed=list(incoming).associateBy {it.getString("key")}
        val existing=old.values.filter(::marked)
        val introduced=proposed.values.filter {marked(it) && it.getString("key") !in old}
        require((existing+introduced).map {it.getJSONObject("input").optString("localCutlistParent")}.distinct().size==existing.size+introduced.size) {
            "This project already has a saved panel draft. Reopen that copy."
        }
        for(row in proposed.values) {
            val before=old[row.getString("key")]
            if(marked(row) || before?.let(::marked)==true) {
                require(bundled && valid(row)) {"Reopen the saved project draft before changing it."}
                val source=old[row.getJSONObject("input").getString("localCutlistParent")]
                require(source!=null && bound(row,source,before==null)) {"The original project creation changed. Its saved draft is retained."}
                if(before!=null)require(marked(before) &&
                    same(before.getJSONObject("input").getJSONObject("creation"),row.getJSONObject("input").getJSONObject("creation")) &&
                    before.getJSONObject("input").getString("localCutlistParent")==row.getJSONObject("input").getString("localCutlistParent")) {
                    "A saved project draft cannot change its original creation."
                }
                if(before!=null && !same(before.getJSONObject("input"),row.getJSONObject("input")))require(
                    before.getJSONObject("input").getString("editToken")!=row.getJSONObject("input").getString("editToken")) {
                    "The saved panel draft changed. Reopen it before saving again."
                }
            }
        }
        val retained=(existing+introduced).flatMap {listOf(it.getString("key"),it.getJSONObject("input").getString("localCutlistParent"))}.toSet()
        val parents=(existing+introduced).map {it.getJSONObject("input").getString("localCutlistParent")}.toSet()+
            old.values.filter {bundled && creation(it)}.map {it.getString("key")}
        for(id in parents) {
            val before=requireNotNull(old[id]) {"The original project creation is missing. Keep this draft for review."}
            proposed[id]?.let {transition(before,it,confirmed)}
        }
        val result=OperationWorkOrderCommands.merge(prior,OperationAdminSources.merge(prior,incoming,allows,bundled),allows,bundled)
        val present=list(result).map {it.getString("key")}.toSet()
        for(id in retained)if(id !in present)old[id]?.let {result.put(it)}
        require(result.length()<=250)
        return result
    }

    fun currentProject(data:JSONObject,owner:String,remote:String,expected:Long,creation:JSONObject,now:Long,editable:Boolean=true):Boolean=runCatching {
        require(owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) &&
            NativeCallUiPolicy.validConnection(owner.substringAfter(':')) && NativeCallUiPolicy.validConnection(remote))
        val lease=data.optLong("leaseMs",OfflineGrant.DAY)
        require(data.optString("mobileScope")==owner && hash.matches(data.optString("version")) &&
            lease<=OfflineGrant.duration("cutlist",Long.MAX_VALUE) && OfflineGrant.valid(data.optLong("verified"),lease,now))
        val options=data.getJSONObject("options");val props=options.getJSONObject("props")
        require(options.optString("module")=="cutlist" && props.optString("org")==owner.substringAfter(':') && (!editable || props.opt("canEdit")==true))
        val project=list(props.getJSONArray("projects")).single {it.optString("id")==remote}
        require(version(project.opt("version")) && project.getLong("version")==expected &&
            same(project.getJSONObject("document"),creation.getJSONObject("document")))
        true
    }.getOrDefault(false)

    data class Promotion(val rows:JSONArray,val row:JSONObject,val reply:JSONObject)
    fun promote(rows:JSONArray,request:JSONObject,allows:(JSONObject)->Boolean,
                currentProject:(String,Long,JSONObject)->Boolean):Promotion {
        require(keys(request)==setOf("action","key","parent","editToken","remote","version") && request.optString("action")=="promote" &&
            NativeCallUiPolicy.validConnection(request.optString("key")) && NativeCallUiPolicy.validConnection(request.optString("parent")) &&
            NativeCallUiPolicy.validConnection(request.optString("editToken")) && NativeCallUiPolicy.validConnection(request.optString("remote")) &&
            version(request.opt("version")))
        val all=list(rows);require(all.size<=250 && all.map {it.getString("key")}.distinct().size==all.size)
        val child=all.single {it.optString("key")==request.getString("key")}
        val source=all.single {it.optString("key")==request.getString("parent")}
        require(bound(child,source) && allows(child) && receipt(source)) {"Keep this panel draft until its original project creation is confirmed."}
        val input=child.getJSONObject("input");val remote=request.getString("remote");val expected=request.getLong("version")
        require(input.getString("localCutlistParent")==request.getString("parent") && input.getString("editToken")==request.getString("editToken") &&
            remote!=child.getString("key") && source.getString("remote")==remote && source.getJSONObject("input").getLong("version")==expected) {"This project draft changed. Reopen it before continuing."}
        require(all.none {it!==source && it!==child && it.optString("kind")=="cutlist" &&
            (it.getString("key")==remote || it.optJSONObject("input")?.optString("cutlistParent")==remote ||
                it.optString("state")!="done" && it.optJSONObject("input")?.optString("id")==remote)}) {
            "The synced project already has saved changes. Review both copies before continuing."
        }
        require(currentProject(remote,expected,input.getJSONObject("creation"))) {"Refresh the synced project and review its current version. This local draft remains saved."}
        val token=UUID.randomUUID().toString()
        val nextInput=JSONObject().put("cutlistParent",remote).put("version",expected).put("editToken",token)
            .put("document",JSONObject(input.getJSONObject("document").toString()))
        input.optJSONObject("controls")?.let {nextInput.put("controls",JSONObject(it.toString()))}
        val next=JSONObject(child.toString()).put("input",nextInput)
        require(allows(next)) {"Editing this synced project is no longer allowed. Its local draft remains saved."}
        val updated=JSONArray(all.map {if(it===child)next else JSONObject(it.toString())})
        return Promotion(updated,next,JSONObject().put("promoted",true).put("key",next.getString("key"))
            .put("remote",remote).put("version",expected).put("editToken",token))
    }

    fun currentProject(c:Context,owner:String,menu:String,remote:String,version:Long,creation:JSONObject,editable:Boolean=true):Boolean=runCatching {
        val base="editor:$owner:$menu:quotation-options"
        require(ModuleRuntime.enabled(c) && owner==ChatFiles.scope(c) && base==QuotationRuntime.key(c))
        val uri=Uri.parse("/dashboard/execution/cutlist/$remote/cabinets")
        val data=LocalWork.directory(c,"$base:module:cutlist",DirectoryQuery("cutlist",uri))
        currentProject(data,owner,remote,version,creation,System.currentTimeMillis(),editable) &&
            owner==ChatFiles.scope(c) && base==QuotationRuntime.key(c)
    }.getOrDefault(false)
}
