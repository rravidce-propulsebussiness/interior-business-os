package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Canonical physical inspection rows and frozen checklists. Directory joins do
 * not become part of a retained original or an approval receipt. */
internal object OperationInspectionRecords {
    private val common=setOf("id","organization_id","project_id","version","created_by","created_at","updated_at")
    private val extra=setOf("template_id","area_id","work_package_id","predecessor_id","number","inspector_id","status","inspection_date","is_final","mandatory","template_snapshot","checklist","notes","approved_at","approved_by","document_snapshot")
    private val key=Regex("[a-z][a-z0-9_]{0,63}")
    val results=setOf("not_checked","pass","fail","na")
    val decisions=setOf("passed","failed","requires_rework")
    val statuses=setOf("draft","in_progress")+decisions
    fun copy(value:JSONObject)=JSONObject(value.toString())
    fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    fun text(value:Any?,max:Int=1048576,empty:Boolean=true):String=OperationPlanSnapshots.text(value,max,empty)
    fun uuid(value:Any?)=OperationPlanSnapshots.uuid(value)
    fun version(value:Any?)=OperationPlanSnapshots.integer(value)
    fun timestamp(value:Any?)=OperationPlanSnapshots.timestamp(value)
    fun date(value:Any?):String {require(value is String && OperationPlanCommands.date(value));return value}
    private fun nullable(value:JSONObject,field:String,check:(Any?)->Any) {require(value.has(field));if(!value.isNull(field))check(value.get(field))}
    fun count(value:String)=value.codePointCount(0,value.length)
    fun label(value:Any?,max:Int):String {val raw=text(value,empty=false);require(count(raw.trim(' ')) in 1..max);return raw}
    fun checklist(value:JSONArray,answers:Boolean):JSONArray {
        require(value.length() in 1..100);val seen=mutableSetOf<String>()
        for(i in 0 until value.length()) {
            val item=value.getJSONObject(i);require(fields(item)==setOf("key","label","required")+if(answers)setOf("result","note") else emptySet())
            require(item.opt("key") is String && key.matches(item.getString("key")) && seen.add(item.getString("key")))
            label(item.opt("label"),300);require(item.opt("required") is Boolean)
            if(answers) {require(item.optString("result") in results);require(count(text(item.opt("note")))<=3000)}
        }
        return JSONArray(value.toString())
    }
    fun template(value:JSONObject):JSONObject {
        require(fields(value)==setOf("id","name","kind","is_final","mandatory","active","checklist","version","created_at","updated_at"))
        uuid(value.opt("id"));version(value.opt("version"));label(value.opt("name"),200);text(value.opt("kind"))
        for(field in listOf("is_final","mandatory","active"))require(value.opt(field) is Boolean)
        for(field in listOf("created_at","updated_at"))timestamp(value.opt(field))
        checklist(value.getJSONArray("checklist"),false);require(OperationPlanSnapshots.compactBytes(value)<=2097152)
        return copy(value)
    }
    fun json(value:Any?,depth:Int=0) {
        require(depth<=64)
        when(value) {
            null,JSONObject.NULL->Unit
            is String->text(value)
            is Boolean->Unit
            is Number->require(value.toDouble().isFinite())
            is JSONObject->for(field in value.keys().asSequence()) {text(field);json(value.get(field),depth+1)}
            is JSONArray->for(i in 0 until value.length())json(value.get(i),depth+1)
            else->error("Unsupported inspection document value")
        }
    }
    fun header(value:JSONObject):JSONObject {
        require(fields(value)==setOf("business","project"));val business=value.getJSONObject("business");val project=value.getJSONObject("project")
        require(fields(business)==setOf("name","legal_name","address","phone","email","tax_identifier","logo_data_uri"))
        for(field in listOf("name","legal_name","phone","email","tax_identifier"))text(business.opt(field))
        json(business.get("address"));nullable(business,"logo_data_uri"){text(it)}
        require(fields(project)==setOf("name","code","site_address"));text(project.opt("name"));text(project.opt("code"));json(project.get("site_address"))
        require(OperationPlanSnapshots.compactBytes(value)<=2097152);return copy(value)
    }
    fun documentInputs(value:JSONObject):JSONObject {
        require(fields(value)==setOf("header","area","inspector"));header(value.getJSONObject("header"))
        for(field in listOf("area","inspector"))nullable(value,field){text(it)}
        return copy(value)
    }
    fun document(value:JSONObject):JSONObject {
        require(fields(value)==setOf("business","project","kind","number","date","type","area","inspector","checklist","result","notes"))
        header(JSONObject().put("business",value.getJSONObject("business")).put("project",value.getJSONObject("project")))
        require(value.optString("kind")=="inspection" && value.optString("result") in decisions)
        text(value.opt("number"),empty=false);label(value.opt("type"),200);require(count(text(value.opt("notes")))<=10000);date(value.opt("date"))
        for(field in listOf("area","inspector"))nullable(value,field){text(it)}
        checklist(value.getJSONArray("checklist"),true);require(OperationPlanSnapshots.compactBytes(value)<=2097152);return copy(value)
    }
    fun record(value:JSONObject):JSONObject {
        require(fields(value)==common+extra)
        for(field in listOf("id","organization_id","project_id","template_id","inspector_id"))uuid(value.opt(field))
        for(field in listOf("area_id","work_package_id","predecessor_id","created_by","approved_by"))nullable(value,field,::uuid)
        version(value.opt("version"));for(field in listOf("created_at","updated_at"))timestamp(value.opt(field));nullable(value,"approved_at",::timestamp)
        text(value.opt("number"),empty=false);date(value.opt("inspection_date"));require(value.optString("status") in statuses)
        for(field in listOf("is_final","mandatory"))require(value.opt(field) is Boolean)
        require(count(text(value.opt("notes")))<=10000)
        val snapshot=template(value.getJSONObject("template_snapshot"));val checks=checklist(value.getJSONArray("checklist"),true)
        require(snapshot.getString("id")==value.getString("template_id") && snapshot.getBoolean("is_final")==value.getBoolean("is_final") && snapshot.getBoolean("mandatory")==value.getBoolean("mandatory"));val frozen=snapshot.getJSONArray("checklist")
        require(checks.length()==frozen.length())
        for(i in 0 until checks.length())for(field in listOf("key","label","required"))require(EditorRecovery.fingerprint(checks.getJSONObject(i).get(field))==EditorRecovery.fingerprint(frozen.getJSONObject(i).get(field)))
        if(value.getString("status") in decisions) {
            require(!value.isNull("approved_at") && !value.isNull("approved_by") && !value.isNull("document_snapshot"))
            val document=document(value.getJSONObject("document_snapshot"))
            require(document.getString("number")==value.getString("number") && document.getString("date")==value.getString("inspection_date") && document.getString("type")==snapshot.getString("name") && document.getString("result")==value.getString("status") && document.getString("notes")==value.getString("notes"))
            require(EditorRecovery.fingerprint(document.getJSONArray("checklist"))==EditorRecovery.fingerprint(checks))

        } else require(value.isNull("approved_at") && value.isNull("approved_by") && value.isNull("document_snapshot"))
        require(OperationPlanSnapshots.compactBytes(value)<=2097152);return copy(value)
    }
}
