package com.propulse.businessos.hybrid

import java.math.BigInteger
import org.json.JSONArray
import org.json.JSONObject

/** Independent append-only reports retain the exact eight input strings.
 * Neither a lost response nor an expired date window can rewrite an original. */
internal object ProjectDailyReportCommands {
    val fields=listOf("report_date","worker_count","completed_work","tomorrow_plan","tomorrow_workers","blockers","checks_done","checks_required")
    private val short=setOf("report_date","worker_count","tomorrow_workers")
    private val integer=Regex("[\\t\\n\\u000b\\f\\r ]*[+-]?[0-9]+[\\t\\n\\u000b\\f\\r ]*")
    fun marked(row:JSONObject)=row.has("projectDailyReport")
    fun report(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation")=="site_report"
    fun legacy(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation")=="report_add"
    fun validateValues(values:JSONObject) {
        require(values.keys().asSequence().toSet()==fields.toSet() && fields.all {field->
            val value=values.opt(field);value is String && value.length<=if(field in short)128 else 16000
        }) {"Daily report fields must retain their original text within the phone draft limits."}
        require(fields.all {Charsets.UTF_8.newEncoder().canEncode(values.getString(it))}) {"One field contains an incomplete Unicode character. The earlier saved report remains unchanged."}
    }
    fun workers(value:String):Int?=runCatching {
        require(value.length<=128 && integer.matches(value));val number=BigInteger(value.trim {it in " \t\n\u000b\u000c\r"})
        require(number>=BigInteger.ZERO && number<=BigInteger.valueOf(10000));number.toInt()
    }.getOrNull()
    private fun quoted(value:String)=buildString {
        append('"')
        for(c in value)when(c) {
            '"','\\' -> {append('\\');append(c)}
            '\b' -> append("\\b")
            '\t' -> append("\\t")
            '\n' -> append("\\n")
            '\u000c' -> append("\\f")
            '\r' -> append("\\r")
            else -> if(c.code<32)append("\\u"+c.code.toString(16).padStart(4,'0')) else append(c)
        }
        append('"')
    }
    fun inputBytes(values:JSONObject):Int {
        validateValues(values)
        return fields.joinToString(",","{","}"){quoted(it)+":"+quoted(values.getString(it))}.toByteArray(Charsets.UTF_8).size+15
    }
    fun validateSubmission(values:JSONObject) {
        validateValues(values)
        require(fields.all {ProjectStageQcSources.unicode(values.getString(it))} && ProjectDailyReportSources.date(values.getString("report_date")) &&
            workers(values.getString("worker_count"))!=null && (values.getString("tomorrow_workers").isEmpty() || workers(values.getString("tomorrow_workers"))!=null))
        fun length(field:String,trim:Boolean=false)=values.getString(field).let {if(trim)it.trim(' ') else it}.let {it.codePointCount(0,it.length)}
        require(length("completed_work",true) in 5..5000 && length("tomorrow_plan",true) in 5..3000 && length("blockers")<=2000 &&
            length("checks_done")<=3000 && length("checks_required")<=3000 && inputBytes(values)<=16000) {
            "Review the report date, worker counts and daily work text. The exact original form remains saved."
        }
    }
    fun seed(policy:ProjectDailyReportSources.Policy?)=JSONObject().also {out->fields.forEach {out.put(it,when(it){"report_date"->policy?.today.orEmpty();"worker_count"->"0";else->""})}}
    fun derive(target:ProjectDailyReportSources.Target,values:JSONObject):JSONObject {
        ProjectDailyReportSources.target(target.json());validateSubmission(values)
        return JSONObject().put("operation","site_report").put("projectId",target.projectId).put("target",target.publicJson()).put("values",JSONObject(values.toString()))
    }
    fun target(input:JSONObject):ProjectDailyReportSources.Target {
        require(input.optString("operation")=="site_report");return ProjectDailyReportSources.selected(input.getString("projectId"),input.getJSONObject("target"))
    }
    fun valid(input:JSONObject):Boolean=runCatching {
        require(input.keys().asSequence().toSet()==setOf("operation","projectId","target","values"));derive(target(input),input.getJSONObject("values"));true
    }.getOrDefault(false)
    fun receipt(input:JSONObject,submission:String,result:JSONObject):Boolean=runCatching {
        require(valid(input) && ProjectDailyReportSources.uuid(submission));val target=target(input)
        result.keys().asSequence().toSet()==setOf("ok","operation","projectId","submissionId","reportId","target","values") && result.opt("ok")==true &&
            result.optString("operation")=="site_report" && result.optString("projectId")==target.projectId && result.optString("submissionId")==submission && ProjectDailyReportSources.uuid(result.optString("reportId")) &&
            EditorRecovery.fingerprint(result.getJSONObject("target"))==EditorRecovery.fingerprint(target.publicJson()) && EditorRecovery.fingerprint(result.getJSONObject("values"))==EditorRecovery.fingerprint(input.getJSONObject("values"))
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && ProjectDailyReportSources.uuid(owner.substringBefore(':')) && ProjectDailyReportSources.uuid(owner.substringAfter(':')) && valid(input) && ProjectDailyReportSources.uuid(submission))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"project-site-report-receipt" else "project-site-report").put("input",JSONObject(input.toString())).put("submissionId",submission)
    }
    /** Only independently proven native reports are exempt. Legacy reports and
     * uncertain stage, QC or other project writes keep their existing hold. */
    fun held(queue:JSONObject,project:String,exclude:String?,independent:(JSONObject)->Boolean={false}):Boolean {
        val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250)
        require((0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length())
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude || row.optString("state")=="done" || row.optString("kind")!="site")continue
            val input=row.optJSONObject("input")?:continue;if(input.optString("projectId")!=project)continue
            if(marked(row) && report(row) && independent(row))continue
            if(report(row) || legacy(row) || row.optString("state") in setOf("sending","review"))return true
        }
        return false
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")}
        fun protected(row:JSONObject)=marked(row) || report(row) || legacy(row)
        for(i in 0 until incoming.length()) {
            val row=incoming.getJSONObject(i);val before=old[row.getString("key")]
            if(protected(row) || before?.let(::protected)==true)require(before!=null && EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {
                "Daily reports use their saved original and receipt controls. Earlier unconfirmed reports remain held."
            }
        }
        val result=ProjectStageQcCommands.merge(prior,incoming,allows,bundled);val ids=(0 until result.length()).map {result.getJSONObject(it).getString("key")}.toSet()
        for(row in old.values)if(protected(row) && row.optString("state")!="done" && row.getString("key") !in ids)result.put(row)
        require(result.length()<=250);return result
    }
}
