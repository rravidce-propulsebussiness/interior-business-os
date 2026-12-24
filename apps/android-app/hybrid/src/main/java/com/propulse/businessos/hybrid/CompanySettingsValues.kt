package com.propulse.businessos.hybrid

import java.net.URI
import java.math.BigInteger
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

/** Typed local forms retain their original spelling. Canonical validation is
 * separate from persistence and never rewrites a saved form or receipt. */
internal object CompanySettingsValues {
    val imageLimits=linkedMapOf("logoDataUri" to 180000,"coverImageDataUri" to 85000,"detailImageDataUri" to 55000,"materialsImageDataUri" to 60000)
    private val company=listOf("tradeName","businessType","pan","cin","phone","email","website","address","city","state","pin","bankHolder","bankAccount","bankIfsc","bankName","bankBranch")
    private val branding=listOf("prefix","validityDays","defaultTerms","defaultCustomerNotes","accent")+imageLimits.keys
    private val billing=listOf("legalName","address","stateCode","gstin","authorizedSignatory")
    private val invoice=listOf("templateId","mode","layout","accent","subtitle","footer","blankRows")
    private val categories=setOf("Residential Construction","Commercial Construction","Interior Design & Execution","Renovation / Remodeling","Real Estate Services","Structural Consulting","Project Management","Other Services")
    private val kinds=setOf("work","design","material","check","test","qc","payment")
    fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    private fun units(value:String,historical:Boolean)=if(historical)value.codePointCount(0,value.length) else value.length
    private fun strings(value:JSONObject,names:Collection<String>,small:Set<String> = emptySet(),historical:Boolean=false) {
        for(name in names)require(value.opt(name) is String && units(value.getString(name),historical)<=if(name in small)128 else 16000)
    }
    private fun bools(value:JSONObject,vararg names:String) {for(name in names)require(value.opt(name) is Boolean)}
    private fun textTree(value:Any?,valid:(String)->Boolean):Boolean=when(value) {
        is String -> valid(value)
        is JSONObject -> value.keys().asSequence().all {valid(it) && textTree(value.get(it),valid)}
        is JSONArray -> (0 until value.length()).all {textTree(value.get(it),valid)}
        null,JSONObject.NULL,is Boolean,is Int,is Long,is Double -> true
        else -> false
    }
    fun raw(section:String,value:JSONObject,historical:Boolean=false) {
        when(section) {
            "company" -> {
                require(fields(value)==company.toSet()+"categories");strings(value,company,setOf("pan","cin","pin","bankAccount","bankIfsc"),historical=historical)
                val all=value.getJSONArray("categories");require(all.length()<=8 && (0 until all.length()).all {all.opt(it) is String && units(all.getString(it),historical)<=200})
            }
            "branding" -> {
                require(fields(value)==branding.toSet()+setOf("showQuantity","showUnitRate","showSpecifications"));strings(value,branding-imageLimits.keys,setOf("prefix","validityDays","accent"),historical=historical)
                bools(value,"showQuantity","showUnitRate","showSpecifications")
                val rawLimits=listOf(240000,120000,80000,90000)
                imageLimits.keys.forEachIndexed {i,name->require(value.opt(name) is String && units(value.getString(name),historical)<=rawLimits[i])}
            }
            "billing" -> {require(fields(value)==billing.toSet());strings(value,billing,setOf("stateCode","gstin"),historical=historical)}
            "invoice_template" -> {
                require(fields(value)==invoice.toSet()+setOf("showUnit","showDiscount"));strings(value,invoice,setOf("templateId","layout","accent","blankRows","mode"),historical=historical);bools(value,"showUnit","showDiscount")
                require(value.getString("mode") in setOf("preset","custom"))
            }
            "workflow" -> {
                require(fields(value)==setOf("industryKey","rows"));strings(value,listOf("industryKey"),setOf("industryKey"),historical=historical);val rows=value.getJSONArray("rows");require(rows.length()<=30);var count=0
                for(i in 0 until rows.length()) {
                    val row=rows.getJSONObject(i);require(fields(row)==setOf("id","name","description","percent","repeatsPerFloor","days","items"))
                    strings(row,listOf("id","name","description","days"),setOf("id","days"),historical=historical);bools(row,"repeatsPerFloor")
                    require(row.isNull("percent") || row.opt("percent") is String && units(row.getString("percent"),historical)<=128)
                    val items=row.getJSONArray("items");require(items.length()<=100);count+=items.length()
                    for(j in 0 until items.length()) {
                        val item=items.getJSONObject(j);require(fields(item)==setOf("id","kind","title","days","guideText","guideVideoUrl"))
                        strings(item,listOf("id","kind","title","days","guideText","guideVideoUrl"),setOf("id","kind","days"),historical=historical)
                    }
                }
                require(count<=400)
            }
            "draft_branding" -> {require(fields(value)==setOf("apply"));bools(value,"apply")}
            else -> error("Unknown company settings section")
        }
        require(textTree(value) {Charsets.UTF_8.newEncoder().canEncode(it)}) {"The settings form contains an incomplete Unicode character. Its earlier saved copy remains retained."}
        require(ProjectStageFieldCommands.jsonbSize(value)<=600000) {"This settings form exceeds the retained form limit. Earlier values remain saved."}
    }
    private fun ascii(value:String)=value.trim(' ')
    private fun points(value:String,min:Int=0,max:Int)=value.codePointCount(0,value.length) in min..max
    private fun canonicalText(value:JSONObject,name:String,min:Int=0,max:Int) {require(points(value.getString(name),min,max))}
    private fun regex(value:JSONObject,name:String,pattern:String) {require(Regex(pattern).matches(value.getString(name)))}
    private fun days(value:String):Int {require(Regex("[0-9]{1,3}").matches(value));return value.toInt().also {require(it<=365)}}
    private fun jsNumber(raw:String):Double {
        val value=ProjectStageFieldCommands.trim(raw)
        if(value.isEmpty())return 0.0
        if(Regex("0[xX][0-9a-fA-F]+").matches(value))return BigInteger(value.substring(2),16).toDouble()
        if(Regex("0[bB][01]+").matches(value))return BigInteger(value.substring(2),2).toDouble()
        if(Regex("0[oO][0-7]+").matches(value))return BigInteger(value.substring(2),8).toDouble()
        require(Regex("[+-]?(?:(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?|Infinity)").matches(value))
        return value.toDouble()
    }
    private fun website(value:String):Boolean=runCatching {
        require(value.length<=255 && value.startsWith("https://"))
        // Parse authority separately so spaces in paths remain valid while
        // invalid hosts and ports are held before a durable dispatch claim.
        val normalized=value.replace("\t","").replace("\n","").replace("\r","").replace('\\','/')
        val authority=normalized.substring(8).trimStart('/').takeWhile {it!='/' && it!='?' && it!='#'}
        val server=authority.substringAfterLast('@');require(server.isNotEmpty())
        if(server.startsWith("[")) {
            val end=server.indexOf(']');require(end>0 && '%' !in server.substring(0,end))
            require(URI("https://$server").host!=null)
            val suffix=server.substring(end+1);require(suffix.isEmpty() || suffix.startsWith(":"))
            val port=suffix.removePrefix(":");require(port.isEmpty() || Regex("[0-9]+").matches(port) && port.toIntOrNull() in 0..65535)
        } else {
            require(server.count {it==':'}<=1)
            val host=android.net.Uri.decode(server.substringBefore(':'))
            require(host.isNotEmpty() && host.none {it.code<=32 || it in "#%/:<>?@[\\]^|"})
            val asciiHost=java.net.IDN.toASCII(host,java.net.IDN.ALLOW_UNASSIGNED)
            require(asciiHost.isNotEmpty())
            val parts=asciiHost.removeSuffix(".").split('.')
            val last=parts.last()
            val endsInNumber=Regex("[0-9]+").matches(last) || last.startsWith("0x",ignoreCase=true) && Regex("[0-9a-fA-F]*").matches(last.substring(2))
            if(endsInNumber) {
                require(parts.size in 1..4)
                val numbers=parts.map {part->
                    var digits=part;val radix=if(part.startsWith("0x",ignoreCase=true)){digits=part.substring(2);16} else if(part.startsWith("0") && part.length>1){digits=part.substring(1);8} else 10
                    require(digits.isEmpty() || digits.all {it.digitToIntOrNull(radix)!=null})
                    if(digits.isEmpty())BigInteger.ZERO else BigInteger(digits,radix)
                }
                require(numbers.dropLast(1).all {it<BigInteger.valueOf(256)} && numbers.last()<BigInteger.valueOf(256).pow(5-parts.size))
            }
            val port=if(':' in server)server.substringAfter(':') else ""
            require(port.isEmpty() || Regex("[0-9]+").matches(port) && port.toIntOrNull() in 0..65535)
        }
        true
    }.getOrDefault(false)
    fun image(field:String,value:String) {
        require(field in imageLimits && value.length<=imageLimits.getValue(field) && Regex("(?:|data:image/(?:png|jpeg);base64,[A-Za-z0-9+/=]+)").matches(value))
    }
    private fun jsonbCanonical(value:Any?):Int {
        if(value is JSONObject) {
            var size=2;val names=value.keys().asSequence().toList()
            for((index,key) in names.withIndex())size+=(if(index>0)2 else 0)+ProjectStageFieldCommands.jsonbSize(JSONArray().put(key))-2+2+jsonbCanonical(value.get(key))
            return size
        }
        if(value is JSONArray)return 2+(0 until value.length()).sumOf {jsonbCanonical(value.get(it))}+maxOf(0,value.length()-1)*2
        if(value is Double) {
            require(value.isFinite());val plain=java.math.BigDecimal.valueOf(value).stripTrailingZeros()
            val raw=if(value==0.0)"0" else if(kotlin.math.abs(value)>=1e-6 && kotlin.math.abs(value)<1e21)plain.toPlainString() else plain.toString().lowercase(Locale.ROOT)
            return raw.toByteArray().size
        }
        return ProjectStageFieldCommands.jsonbSize(value)
    }
    fun canonical(section:String,input:JSONObject,historical:Boolean=false):Any {
        raw(section,input,historical);require(textTree(input,ProjectStageQcSources::unicode)) {"Review invalid settings characters before queuing this original."}
        val v=JSONObject(input.toString())
        when(section) {
            "company" -> {
                company.forEach {v.put(it,ascii(v.getString(it)))}
                for(key in listOf("pan","cin","bankIfsc"))v.put(key,v.getString(key).uppercase(Locale.ROOT))
                for((key,max) in mapOf("tradeName" to 200,"businessType" to 80,"cin" to 25,"phone" to 40,"address" to 1000,"city" to 100,"state" to 100,"bankHolder" to 200,"bankName" to 120,"bankBranch" to 160))canonicalText(v,key,max=max)
                regex(v,"pan","(?:|[A-Z]{5}[0-9]{4}[A-Z])");regex(v,"pin","(?:|[0-9]{6})");regex(v,"bankAccount","(?:|[0-9]{6,34})");regex(v,"bankIfsc","(?:|[A-Z]{4}0[A-Z0-9]{6})")
                val email=v.getString("email");require(email.isEmpty() || email.length<=254 && Regex("(?!\\.)(?!.*\\.\\.)([A-Za-z0-9_'+\\-.]*)[A-Za-z0-9_+\\-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}").matches(email))
                val website=v.getString("website");require(website.isEmpty() || website(website))
                val selected=v.getJSONArray("categories");require((0 until selected.length()).all {selected.getString(it) in categories})
            }
            "branding" -> {
                regex(v,"prefix","[A-Z][A-Z0-9-]{0,15}");regex(v,"validityDays","[0-9]{1,3}");require(v.getString("validityDays").toInt() in 1..365)
                canonicalText(v,"defaultTerms",max=10000);canonicalText(v,"defaultCustomerNotes",max=10000);regex(v,"accent","#[0-9a-fA-F]{6}")
                imageLimits.keys.forEach {image(it,v.getString(it))}
                val quoted=JSONObject().put("accent",v.getString("accent")).put("logo_data_uri",v.getString("logoDataUri")).put("cover_image_data_uri",v.getString("coverImageDataUri"))
                    .put("detail_image_data_uri",v.getString("detailImageDataUri")).put("materials_image_data_uri",v.getString("materialsImageDataUri"))
                // These fields contain ASCII only; remove canonical separators to obtain JSON.stringify length.
                require(ProjectStageFieldCommands.jsonbSize(quoted)-(quoted.length()*2-1)<=190000)
            }
            "billing" -> {
                for(key in listOf("legalName","address","gstin","authorizedSignatory"))v.put(key,ascii(v.getString(key)))
                v.put("gstin",v.getString("gstin").uppercase(Locale.ROOT));canonicalText(v,"legalName",2,200);canonicalText(v,"address",5,1000);canonicalText(v,"authorizedSignatory",max=150)
                regex(v,"stateCode","[0-9]{2}");regex(v,"gstin","(?:|[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])")
                require((v.getString("gstin").isEmpty() || v.getString("gstin").startsWith(v.getString("stateCode"))) && ProjectStageFieldCommands.jsonbSize(v)<=3300)
            }
            "invoice_template" -> {
                require(CompanySettingsSources.uuid(v.getString("templateId")))
                if(v.getString("mode")=="preset")return JSONObject().put("templateId",v.getString("templateId")).put("style",JSONObject.NULL)
                require(v.getString("layout") in setOf("modern","classic","minimal"));regex(v,"accent","#[0-9a-fA-F]{6}")
                canonicalText(v,"subtitle",max=120);canonicalText(v,"footer",max=400);regex(v,"blankRows","[0-9]{1,2}");require(v.getString("blankRows").toInt() in 1..10)
                val style=JSONObject(v.toString());for(key in listOf("templateId","mode"))style.remove(key);style.put("blankRows",v.getString("blankRows").toInt())
                return JSONObject().put("templateId",v.getString("templateId")).put("style",style)
            }
            "workflow" -> {
                require(Regex("[a-z][a-z0-9-]{0,59}").matches(v.getString("industryKey")))
                val rows=v.getJSONArray("rows");require(rows.length() in 1..30);val ids=mutableSetOf<String>();val itemIds=mutableSetOf<String>()
                for(i in 0 until rows.length()) {
                    val row=rows.getJSONObject(i);require(Regex("[a-z][a-z0-9-]{0,59}").matches(row.getString("id")) && ids.add(row.getString("id")))
                    for((key,range) in mapOf("name" to 2..100,"description" to 0..300))row.put(key,ProjectStageFieldCommands.trim(row.getString(key)).also {require(it.codePointCount(0,it.length) in range)})
                    row.put("days",days(row.getString("days")))
                    if(row.isNull("percent"))row.remove("percent") else row.put("percent",jsNumber(row.getString("percent")).also {require(it.isFinite() && it>0 && it<=100)})
                    val items=row.getJSONArray("items");val titles=mutableSetOf<String>();var checked=false
                    for(j in 0 until items.length()) {
                        val item=items.getJSONObject(j);require(Regex("[A-Za-z0-9_-]{1,80}").matches(item.getString("id")) && itemIds.add(item.getString("id")) && item.getString("kind") in kinds)
                        for((key,range) in mapOf("title" to 2..180,"guideText" to 0..1800,"guideVideoUrl" to 0..1000))item.put(key,ProjectStageFieldCommands.trim(item.getString(key)).also {require(it.codePointCount(0,it.length) in range)})
                        item.put("days",days(item.getString("days")));require(titles.add(item.getString("kind")+":"+item.getString("title").lowercase(Locale.ROOT)))
                        require(item.getString("guideVideoUrl").isEmpty() || item.getString("guideVideoUrl").startsWith("https://",ignoreCase=true))
                        if(item.getString("kind") in setOf("check","test"))checked=true
                        if(item.getString("kind")=="qc")require(checked)
                    }
                }
                require(jsonbCanonical(rows)<=300000);return rows
            }
            "draft_branding" -> require(v.getBoolean("apply"))
        }
        return v
    }
}
