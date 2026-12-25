package com.propulse.businessos.hybrid

import java.math.BigDecimal

/** Read-only projections over private drafts. Never use these estimates to issue an invoice. */
internal object DraftReview {
    data class Entry(val id:String,val fields:Map<String,String>,val pending:Boolean)
    data class Sheet(val title:String,val rows:List<Pair<String,String>>,val footer:String)
    val supported=setOf("Construction BOQ","BOQ & Estimating","Interior BOQ","Finance")
    fun sheets(section:String,entries:List<Entry>):List<Sheet> {
        if (section !in supported) return emptyList()
        val merged=linkedMapOf<String,Entry>()
        for (e in entries) {
            if (e.id.isBlank() || (!e.pending && merged[e.id]?.pending==true))continue
            merged[e.id]=e
        }
        return merged.values.groupBy {
            if(section=="Finance")"Finance" else it.fields["Project"].orEmpty().trim().ifEmpty{"Unassigned"}
        }.map { (project,group)->
            var amount=BigDecimal.ZERO
            var incomplete=0
            val rows=group.mapIndexed { index,e->
                val f=e.fields
                val pending=if(e.pending)" · pending" else ""
                val label=when(section){
                    "Finance"->f["Description"]
                    "Interior BOQ"->listOfNotNull(f["Room"],f["Material"]).joinToString(" · ")
                    else->f["Item"]
                }.orEmpty().ifBlank{"Untitled"}
                val q=f["Quantity"].orEmpty().trim()
                val rate=f["Rate"].orEmpty().trim()
                val value=when(section){
                    "Interior BOQ"->q.takeIf { it.matches(Regex("[1-9][0-9]{0,4}")) && it.toInt()<=10000 }
                    "Finance"->NativeEstimate.value("1",f["Amount"].orEmpty())
                    else->NativeEstimate.value(q,rate)
                }
                if(value==null)incomplete++ else amount+=value.toBigDecimal()
                val detail=when(section) {
                    "Finance"->listOfNotNull(f["Date"],f["Reference"],value?.let{"₹$it"}).joinToString(" · ")
                    "Interior BOQ"->f["Size"].orEmpty()+" · Qty "+q
                    else->q+" "+f["Unit"].orEmpty()+" × ₹"+rate+(value?.let{" = ₹$it"}?:"")
                }
                ("${index+1}. $label$pending") to (detail+if(value==null)" · Check values" else "")
            }
            val total=amount.stripTrailingZeros().toPlainString()
            val footer=when{
                incomplete>0->"Total unavailable · review $incomplete incomplete entries"
                section=="Interior BOQ"->"Draft quantity · $total pieces"
                section=="Finance"->"Sum of entered amounts · ₹$total (drafts only)"
                else->"Estimate before taxes · ₹$total"
            }
            Sheet(project,rows,footer)
        }
    }
}
