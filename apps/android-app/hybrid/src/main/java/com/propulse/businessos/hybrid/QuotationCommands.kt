package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal

/** Fixed quotation actions derived from retained forms. No caller can supply
 * a command body independently of the mounted section that creates it. */
internal object QuotationCommands {
    val kinds=setOf("conditions","custom-brand","interior-line","interior-package")
    val revisionKinds=kinds+"sft"
    private val entryFields=setOf("room","item","length","width","rate","plywood","finish","hardware","door","remarks")
    private val area=Regex("^(0|[1-9]\\d{0,5})(\\.\\d{1,2})?$")
    private val dimension=Regex("^(0|[1-9]\\d{0,3})(\\.\\d{1,2})?$")
    private val quantity=Regex("^(0|[1-9]\\d{0,6})(\\.\\d{1,2})?$")
    data class Command(val kind:String,val input:JSONObject)
    private fun keys(value:JSONObject)=value.keys().asSequence().toSet()
    private fun numeric(value:Any?,pattern:Regex):Boolean=value is String && pattern.matches(value) && value.toBigDecimal()>BigDecimal.ZERO
    private fun list(values:JSONArray)=(0 until values.length()).map {values.get(it)}

    fun allowed(kind:String,actions:JSONObject):Boolean {
        if(kind=="conditions")return true
        val name=when(kind) {
            "custom-brand" -> "customBrand"
            "interior-line" -> "interiorLine"
            "interior-package" -> "interiorPackage"
            else -> return false
        }
        return QuotationWorkspaces.validActions(actions) && actions.opt(name)==true
    }

    fun valid(kind:String,input:JSONObject):Boolean=runCatching {
        require(NativeCallUiPolicy.validConnection(input.optString("id")) &&
            input.opt("version").let {it is Int || it is Long} && input.getLong("version") in 1..9007199254740990L)
        val base=setOf("id","version")
        when(kind) {
            "conditions" -> require(keys(input)==base+"conditions" && input.getJSONObject("conditions").optString("kind") in setOf("terms","payments"))
            "custom-brand" -> {
                require(keys(input)==base+setOf("ids","areaSqft") && numeric(input.opt("areaSqft"),area))
                val ids=list(input.getJSONArray("ids"))
                require(ids.size in 1..20 && ids.toSet().size==ids.size && ids.all {it is String && NativeCallUiPolicy.validConnection(it)})
            }
            "interior-line" -> {
                require(keys(input)==base+entryFields && entryFields.all {input.opt(it) is String})
                require(input.getString("room").trim().length in 2..80 && input.getString("item").trim().length in 2..150)
                require(numeric(input.opt("length"),dimension) && numeric(input.opt("width"),dimension) && numeric(input.opt("rate"),area))
                for(name in setOf("plywood","finish","hardware","door"))require(input.getString(name).trim().length<=120)
                require(input.getString("remarks").trim().length<=350)
            }
            "interior-package" -> require(keys(input)==base+setOf("packageId","quantity") &&
                NativeCallUiPolicy.validConnection(input.optString("packageId")) && numeric(input.opt("quantity"),quantity) &&
                input.getString("quantity").toBigDecimal()<=BigDecimal("1000000"))
            else -> return false
        }
        true
    }.getOrDefault(false)

    fun derive(section:String,id:String,version:Long,values:JSONObject):Command {
        val form=values.getJSONObject("form")
        val input=JSONObject().put("id",id).put("version",version)
        val kind=when(section) {
            "terms","payments" -> {
                require(values.getJSONObject("conditions").getString("kind")==section)
                input.put("conditions",JSONObject(values.getJSONObject("conditions").toString()))
                "conditions"
            }
            "custom-pricing" -> {
                require(keys(form)==setOf("area","chosen") && form.opt("area") is String)
                val chosen=form.getJSONObject("chosen")
                val categories=keys(chosen).sorted()
                require(categories.size<=100 && categories.all {it.length in 1..100 && chosen.opt(it) is String})
                val ids=categories.map {chosen.getString(it)}.filter {it.isNotEmpty()}
                input.put("ids",JSONArray(ids)).put("areaSqft",form.getString("area"))
                "custom-brand"
            }
            "interior" -> {
                require(keys(form)==setOf("packageId","packageQuantity","entry") && form.opt("packageId") is String &&
                    form.opt("packageQuantity") is String && form.optJSONObject("entry")!=null)
                if(form.getString("packageId")=="custom") {
                    val entry=form.getJSONObject("entry")
                    require(keys(entry)==entryFields)
                    for(name in entryFields)input.put(name,entry.get(name))
                    "interior-line"
                } else {
                    input.put("packageId",form.getString("packageId")).put("quantity",form.getString("packageQuantity"))
                    "interior-package"
                }
            }
            else -> error("Unsupported quotation section")
        }
        require(valid(kind,input)) {"Complete the selected quotation form before submitting. Earlier inputs remain saved."}
        return Command(kind,input)
    }

    fun row(row:JSONObject):Command?=runCatching {
        val kind=row.getString("kind");val input=row.getJSONObject("input")
        val section=row.getJSONObject("quotationDraft").getString("section")
        require(kind in kinds && valid(kind,input) && !row.has("file") && !row.has("recovery"))
        require(when(kind) {
            "conditions" -> section==input.getJSONObject("conditions").getString("kind")
            "custom-brand" -> section=="custom-pricing"
            else -> section=="interior"
        })
        Command(kind,input)
    }.getOrNull()

    /** Current references are checked again before dispatch; the command stays
     * unchanged even when a later refresh removes one of its selections. */
    fun references(command:Command,values:JSONObject,data:JSONObject):Boolean=runCatching {
        val input=command.input
        require(valid(command.kind,input) && data.getString("revisionId")==input.getString("id") &&
            data.getLong("revisionVersion")==input.getLong("version") &&
            allowed(command.kind,data.optJSONObject("quotationActions")?:JSONObject()))
        val section=when(command.kind) {
            "conditions" -> input.getJSONObject("conditions").getString("kind")
            "custom-brand" -> "custom-pricing"
            else -> "interior"
        }
        val original=derive(section,input.getString("id"),input.getLong("version"),values)
        require(original.kind==command.kind && EditorRecovery.fingerprint(original.input)==EditorRecovery.fingerprint(input))
        when(command.kind) {
            "custom-brand" -> {
                require(data.getString("industryKey")=="construction" && data.getString("currency")=="INR")
                val rates=list(data.getJSONArray("rates")).map {it as JSONObject}
                val chosen=values.getJSONObject("form").getJSONObject("chosen")
                for(category in keys(chosen)) {
                    require(rates.any {it.optString("category")==category && it.optString("status")=="active"})
                    val id=chosen.getString(category)
                    if(id.isEmpty())continue
                    val selected=rates.singleOrNull {it.optString("id")==id}
                    require(selected!=null && selected.optString("category")==category && selected.optString("status")=="active")
                }
            }
            "interior-line" -> require(data.getString("industryKey").isNotEmpty() && data.getString("industryKey")!="construction")
            "interior-package" -> {
                val selected=list(data.getJSONArray("industryPackages")).map {it as JSONObject}
                    .singleOrNull {it.optString("id")==input.getString("packageId")}
                require(selected!=null && selected.optString("status")=="active" &&
                    selected.getString("industryKey")==data.getString("industryKey") && selected.getString("industryKey")!="construction" &&
                    selected.getString("currency")==data.getString("currency"))
                val count=input.getString("quantity").toBigDecimal()
                require(when(selected.getString("pricingBasis")) {
                    "fixed" -> count.compareTo(BigDecimal.ONE)==0
                    "per_bhk" -> count.stripTrailingZeros().scale()<=0 && count<=BigDecimal("20")
                    "per_unit" -> count.stripTrailingZeros().scale()<=0 && count<=BigDecimal("1000")
                    "per_sqft" -> true
                    else -> false
                })
            }
            "conditions" -> Unit
            else -> return false
        }
        true
    }.getOrDefault(false)
}
