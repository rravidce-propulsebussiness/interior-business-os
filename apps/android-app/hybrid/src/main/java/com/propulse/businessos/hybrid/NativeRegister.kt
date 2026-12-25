package com.propulse.businessos.hybrid

import org.json.JSONObject

/** Read only the fields approved for each directory. Never show arbitrary JSON or sum drafts. */
internal object NativeRegister {
    val routes=mapOf(
        "/dashboard/finance" to "finance",
        "/dashboard/finance?tab=invoices" to "finance",
        "/dashboard/finance?tab=expenses" to "expenses",
        "/dashboard/execution/boq" to "boq",
        "/dashboard/execution/interior" to "cutlist",
        "/dashboard/execution/cutlist" to "cutlist"
    )
    val titles=mapOf("finance" to "Invoices","expenses" to "Expenses",
        "boq" to "Construction BOQ","cutlist" to "Interior cutlist")
    data class Item(val name:String,val detail:String,val index:Int)
    data class Page(val summary:String,val rows:List<Item>,val more:Boolean)
    private fun JSONObject.field(key:String):String=when(val v=opt(key)){
        is Number,is String -> v.toString().take(250)
        else -> ""
    }
    private fun JSONObject.join(vararg keys:String)=keys.map {field(it)}.filter { it.isNotBlank() }.joinToString(" · ")
    fun page(module:String,props:JSONObject,owner:String,term:String,offset:Int):Page? {
        if(offset<0)return null
        val source=when(module){
            "finance" -> if(props.optString("tab")=="invoices") "invoiceRows" else return null
            "expenses" -> if(props.optString("tab")=="expenses") "expenseRows" else return null
            "boq" -> if(props.opt("canViewCost")==true) "documents" else return null
            "cutlist" -> if(owner.isNotBlank() && owner==props.field("userId")+":"+props.field("org")) "projects" else return null
            else -> return null
        }
        val data=props.optJSONArray(source)?:return null
        val summary=when(module){
            "finance" -> props.field("issuedTotal").takeIf { it.isNotBlank() }?.let { "Issued · ₹$it" }
            "expenses" -> props.field("recordedTotal").takeIf { it.isNotBlank() }?.let { "Recorded · ₹$it" }
            else -> null
        } ?: "${data.length()} saved documents"
        val rows=mutableListOf<Item>()
        var skipped=0
        for(i in 0 until data.length()){
            val row=data.optJSONObject(i)?:continue
            val label=if(module=="finance"||module=="expenses")row.join("number","partyName") else row.field("title")
            val detail=when(module){
                "finance","expenses"->row.join("date","total","status","detail")
                "boq"->row.join("status","currency","updated_at")
                else->row.join("updated_at")
            }
            if(!label.contains(term,true) && !detail.contains(term,true))continue
            if(skipped++<offset)continue
            rows.add(Item(label.ifBlank { "Saved document" },detail,i))
            if(rows.size>25)break
        }
        return Page(summary,rows.take(25),rows.size>25)
    }
    fun lines(module:String,props:JSONObject,owner:String,index:Int,offset:Int):Page? {
        if(index<0 || offset<0)return null
        val items=when(module){
            "boq"->if(props.opt("canViewCost")==true) props.optJSONArray("documents")?.optJSONObject(index)
                ?.optJSONObject("document")?.optJSONArray("items") else null
            "cutlist"->if(owner.isNotBlank() && owner==props.field("userId")+":"+props.field("org"))
                props.optJSONArray("projects")?.optJSONObject(index)?.optJSONObject("document")?.optJSONArray("panels") else null
            else->null
        }?:return null
        val rows=mutableListOf<Item>()
        for(i in offset until minOf(items.length(),offset+25)){
            val row=items.optJSONObject(i)?:continue
            if(module=="cutlist"){
                val detail=listOf("quantity" to "Qty","material" to "Material","innerLaminate" to "Inner","outerLaminate" to "Outer")
                    .mapNotNull { (k,v)->row.field(k).takeIf { it.isNotBlank() }?.let { "$v $it" } }.joinToString(" · ")
                rows.add(Item(row.join("item","panel"),detail,i))
            } else {
                val outputs=row.optJSONArray("outputs")
                val lines=(0 until (outputs?.length()?:0)).mapNotNull { j->
                    outputs?.optJSONObject(j)?.join("name","quantity","unit")
                }
                rows.add(Item(row.join("section","name"),lines.joinToString("\n"),i))
            }
        }
        return Page("${items.length()} entries",rows,items.length()>offset+25)
    }
}
