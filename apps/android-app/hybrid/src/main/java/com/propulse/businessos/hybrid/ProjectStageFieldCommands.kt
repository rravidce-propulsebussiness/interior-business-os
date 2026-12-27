package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Action validation derives the canonical payload without rewriting any of
 * the original form, including business-invalid fields unused by that action. */
internal object ProjectStageFieldCommands {
    private val rawFields=setOf("action","note","measurements","userId","crew","reason","changeOrderId","title","photo")
    private val strings=listOf("note","userId","crew","reason","changeOrderId","title")
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    fun marked(row:JSONObject)=row.has("projectStageField")
    fun field(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation")=="stage_field"
    fun legacy(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation") in setOf("work","checklist")
    fun legacyAllowed(row:JSONObject,bundled:Boolean)=!bundled || !legacy(row)
    fun genericAllowed(row:JSONObject,bundled:Boolean)=!marked(row) && !field(row) && legacyAllowed(row,bundled)
    fun validateValues(values:JSONObject) {
        require(fields(values)==rawFields && values.opt("action") is String && (values.getString("action").isEmpty() || values.getString("action") in ProjectStageFieldSources.actions))
        for(name in strings)require(values.opt(name) is String && values.getString(name).length<=if(name in setOf("userId","changeOrderId"))128 else 16000)
        val measurements=values.getJSONArray("measurements");require(measurements.length()<=20)
        for(i in 0 until measurements.length()) {
            val row=measurements.getJSONObject(i);require(fields(row)==setOf("label","value","unit"))
            for(name in listOf("label","value","unit"))require(row.opt(name) is String && row.getString(name).length<=if(name=="label")320 else 128)
        }
        require(rawStrings(values).all {Charsets.UTF_8.newEncoder().canEncode(it)}) {"The field form contains an incomplete Unicode character. Its earlier saved copy remains retained."}
        if(!values.isNull("photo"))ProjectStageFieldSources.evidence(values.getJSONObject("photo"))
    }
    private fun rawStrings(values:JSONObject):List<String> {
        val result=strings.map {values.getString(it)}.toMutableList();val rows=values.getJSONArray("measurements")
        for(i in 0 until rows.length())for(name in listOf("label","value","unit"))result.add(rows.getJSONObject(i).getString(name))
        return result
    }
    /** ECMAScript trim, including NBSP/BOM but excluding U+0085 and U+180E. */
    fun trim(value:String)=value.trim {it in '\u0009'..'\u000d' || it in '\u2000'..'\u200a' ||
        it in setOf(' ','\u00a0','\u1680','\u2028','\u2029','\u202f','\u205f','\u3000','\ufeff')}
    private fun quoted(value:String)=buildString {
        append('"')
        for(c in value)when(c) {
            '"','\\'->{append('\\');append(c)}
            '\b'->append("\\b")
            '\t'->append("\\t")
            '\n'->append("\\n")
            '\u000c'->append("\\f")
            '\r'->append("\\r")
            else->if(c.code<32)append("\\u"+c.code.toString(16).padStart(4,'0')) else append(c)
        }
        append('"')
    }
    fun jsonbSize(value:Any?):Int {
        fun json(item:Any?):String=when(item) {
            null,JSONObject.NULL->"null"
            is JSONObject->item.keys().asSequence().toList().joinToString(", ","{","}"){quoted(it)+": "+json(item.get(it))}
            is JSONArray->(0 until item.length()).joinToString(", ","[","]"){json(item.get(it))}
            is String->quoted(item)
            is Int,is Long,is Boolean->item.toString()
            else->error("Invalid field JSON")
        }
        return json(value).toByteArray(Charsets.UTF_8).size
    }
    fun usesPhoto(target:ProjectStageFieldSources.Target,action:String)=if(target.kind=="work")action=="complete" else action in setOf("done","failed","reopen")
    fun usesPhoto(value:JSONObject)=usesPhoto(ProjectStageFieldSources.target(value.getJSONObject("target")),value.getJSONObject("values").getString("action"))
    fun expectedStatus(target:ProjectStageFieldSources.Target,action:String):String {
        require(action in ProjectStageFieldSources.actionsForKind(target.kind))
        if(target.kind=="check")return when(action){"done"->"passed";"failed"->"failed";else->"recheck"}
        if(target.kind=="activity")return if(action=="done")"completed" else "pending"
        return when(action) {"start","resume"->"in_progress";"pause"->"on_hold";"complete"->"completed";"skip"->"skipped";"reopen","add_optional"->"pending";else->target.status}
    }
    private fun points(value:String)=value.codePointCount(0,value.length)
    fun payload(target:ProjectStageFieldSources.Target,values:JSONObject):JSONObject {
        validateValues(values);val action=values.getString("action");require(action in ProjectStageFieldSources.actionsForKind(target.kind))
        require(rawStrings(values).all(ProjectStageFieldSources::unicode) && jsonbSize(values)<=262144) {"Review invalid characters or oversized retained field text."}
        if(target.kind!="work") {
            require(points(values.getString("note"))<=2000 && (target.kind!="check" || action!="done" || !values.isNull("photo"))) {"A passed field check needs an explicitly selected photograph."}
            return JSONObject().put("note",values.getString("note"))
        }
        val payload=JSONObject()
        if(action in setOf("start","pause","resume","measure","complete","reopen")) {
            val note=trim(values.getString("note"));require(points(note)<=2000);if(note.isNotEmpty())payload.put("note",note)
        }
        if(action in setOf("measure","complete")) {
            val all=values.getJSONArray("measurements");val rows=JSONArray()
            for(i in 0 until all.length()) {
                val original=all.getJSONObject(i);val value=trim(original.getString("value"));if(value.isEmpty())continue
                val label=trim(original.getString("label"));val unit=original.getString("unit")
                require(points(label) in 2..80 && value.matches(Regex("-?[0-9]{1,7}(\\.[0-9]{1,3})?")) && unit in ProjectStageFieldSources.units)
                rows.put(JSONObject().put("label",label).put("value",value).put("unit",unit))
            }
            require(action!="measure" || rows.length()>0);if(rows.length()>0)payload.put("measurements",rows)
        }
        if(action=="complete") {
            require(!values.isNull("photo") || target.photo!=null) {"Select a site photograph before completing work."}
            if(!values.isNull("photo")) {
                val photo=values.getJSONObject("photo");payload.put("photo_id",if(photo.getString("kind")=="existing")photo.getString("mediaId") else "00000000-0000-4000-8000-000000000000")
            }
        }
        if(action=="assign") {
            val user=values.getString("userId");require(user.isEmpty() || ProjectStageFieldSources.uuid(user))
            val crew=trim(values.getString("crew"));require(points(crew)<=120);payload.put("user_id",user.ifEmpty {null}?:JSONObject.NULL).put("crew",crew)
        }
        if(action in setOf("skip","add_optional")) {
            val reason=trim(values.getString("reason"));require(points(reason) in 10..1000);payload.put("reason",reason)
        }
        if(action=="skip") {
            val change=trim(values.getString("changeOrderId"));require(change.isEmpty() || ProjectStageFieldSources.uuid(change));require(target.index>=1000 || change.isNotEmpty())
            if(change.isNotEmpty())payload.put("change_order_id",change)
        }
        if(action=="add_optional") {
            val title=trim(values.getString("title"));require(points(title) in 3..200);payload.put("title",title)
        }
        require(jsonbSize(payload)<=8000) {"The selected work action exceeds the canonical 8 KB input limit."};return payload
    }
    fun derive(target:ProjectStageFieldSources.Target,values:JSONObject):JSONObject {
        ProjectStageFieldSources.target(target.json());require(target.version<=ProjectStageFieldSources.MAX_WRITE_VERSION);payload(target,values)
        return JSONObject().put("operation","stage_field").put("projectId",target.projectId).put("target",target.publicJson()).put("values",JSONObject(values.toString()))
    }
    /** Read-only original shape, independent of corrected canonical text limits. */
    fun original(target:ProjectStageFieldSources.Target,values:JSONObject):JSONObject {
        ProjectStageFieldSources.target(target.json());validateValues(values)
        require(target.version<=ProjectStageFieldSources.MAX_WRITE_VERSION && values.getString("action") in ProjectStageFieldSources.actionsForKind(target.kind) &&
            rawStrings(values).all(ProjectStageFieldSources::unicode) && jsonbSize(values)<=262144)
        return JSONObject().put("operation","stage_field").put("projectId",target.projectId).put("target",target.publicJson()).put("values",JSONObject(values.toString()))
    }
    fun original(input:JSONObject):Boolean=runCatching {
        require(fields(input)==setOf("operation","projectId","target","values"));original(target(input),input.getJSONObject("values"));true
    }.getOrDefault(false)
    fun target(input:JSONObject):ProjectStageFieldSources.Target {
        require(input.optString("operation")=="stage_field");return ProjectStageFieldSources.selected(input.getString("projectId"),input.getJSONObject("target"))
    }
    fun valid(input:JSONObject):Boolean=runCatching {
        require(fields(input)==setOf("operation","projectId","target","values"));derive(target(input),input.getJSONObject("values"));true
    }.getOrDefault(false)
    fun receipt(input:JSONObject,submission:String,result:JSONObject):Boolean=runCatching {
        require(original(input) && ProjectStageFieldSources.uuid(submission));val target=target(input);val values=input.getJSONObject("values");val action=values.getString("action")
        require(fields(result)==setOf("ok","operation","projectId","stageId","kind","index","submissionId","target","values","recordId","resultIndex","status","photoId") &&
            result.opt("ok")==true && result.optString("operation")=="stage_field" && result.optString("projectId")==target.projectId && result.optString("stageId")==target.stageId &&
            result.optString("kind")==target.kind && ProjectStageFieldSources.index(result.opt("index"),target.kind) && result.getInt("index")==target.index &&
            result.optString("submissionId")==submission && result.optString("status")==expectedStatus(target,action) && ProjectStageFieldSources.version(result.opt("resultIndex"),1199) &&
            listOf("recordId","photoId").all {result.isNull(it) || ProjectStageFieldSources.uuid(result.optString(it))} &&
            EditorRecovery.fingerprint(result.getJSONObject("target"))==EditorRecovery.fingerprint(target.publicJson()) &&
            EditorRecovery.fingerprint(result.getJSONObject("values"))==EditorRecovery.fingerprint(values))
        if(action=="add_optional")return@runCatching target.kind=="work" && result.isNull("recordId") && result.isNull("photoId") && result.getInt("resultIndex") in 1000..1199 && result.getInt("resultIndex")>target.index
        require(result.getInt("resultIndex")==target.index && if(target.kind=="check")!result.isNull("recordId") && (target.recordId==null || result.getString("recordId")==target.recordId) else result.isNull("recordId"))
        val selected=if(usesPhoto(target,action) && !values.isNull("photo"))values.getJSONObject("photo") else null
        if(selected?.optString("kind")=="upload")!result.isNull("photoId") else {
            val expected=selected?.getString("mediaId")?:target.photo?.mediaId
            if(expected==null)result.isNull("photoId") else result.opt("photoId")==expected
        }
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && ProjectStageFieldSources.uuid(owner.substringBefore(':')) && ProjectStageFieldSources.uuid(owner.substringAfter(':')) && (if(receiptOnly)original(input) else valid(input)) && ProjectStageFieldSources.uuid(submission))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"project-stage-field-receipt" else "project-stage-field").put("input",JSONObject(input.toString())).put("submissionId",submission)
    }
    fun same(a:ProjectStageFieldSources.Target,b:ProjectStageFieldSources.Target)=a.projectId==b.projectId && a.stageId==b.stageId && a.kind==b.kind && a.index==b.index
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    fun evidence(queue:JSONObject,target:ProjectStageFieldSources.Target,exclude:String?=null):Evidence {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250)
        require((0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length());var pending=false;var acknowledged=-1L
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue
            if(marked(row))require(field(row) && original(row.getJSONObject("input")))
            if(row.optString("kind")!="site")continue;val input=row.optJSONObject("input")?:continue;val phase=row.optString("state")
            if(field(row) && !ProjectStageFieldSources.uuid(input.optString("projectId"))) {if(phase!="done")pending=true;continue}
            if(input.optString("projectId")!=target.projectId)continue
            if(phase in setOf("sending","review"))pending=true
            if(!field(row))continue;val other=runCatching {target(input)}.getOrNull()
            if(other==null) {if(phase!="done")pending=true;continue}
            if(!same(target,other))continue
            if(phase!="done")pending=true else if(marked(row)) {
                require(receipt(input,row.getString("key"),row.getJSONObject("receipt")))
                if(other.context==target.context)acknowledged=maxOf(acknowledged,other.version)
            }
        }
        return Evidence(pending,acknowledged)
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")}
        fun protected(row:JSONObject)=marked(row) || field(row) || bundled && legacy(row)
        for(i in 0 until incoming.length()) {
            val row=incoming.getJSONObject(i);val before=old[row.getString("key")]
            if(protected(row) || before?.let(::protected)==true)
                require(before!=null && EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {"Field work uses its dedicated retained form and exact original receipt controls."}
        }
        val merged=ProjectDailyReportCommands.merge(prior,incoming,allows,bundled);val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet()
        for(row in old.values)if(protected(row) && row.optString("state")!="done" && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250);return merged
    }
}
