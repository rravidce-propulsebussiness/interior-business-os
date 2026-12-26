package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** The small authenticated header carries section grants and source identities.
 * A write additionally opens and verifies only the selected typed source body. */
internal object CompanySettingsSources {
    const val MAX_WRITE_VERSION=2147483646L
    const val MAX_SOURCES=320
    const val ROW_BYTES=640*1024
    val sections=setOf("company","branding","billing","invoice_template","workflow","draft_branding")
    private val hash=Regex("[a-f0-9]{64}")
    private fun fields(value:JSONObject)=CompanySettingsValues.fields(value)
    fun uuid(value:String)=ProjectStageQcSources.uuid(value)
    fun context(value:String)=ProjectStageLifecycleSources.context(value)
    fun version(value:Any?)=(value is Int || value is Long) && (value as Number).toLong() in 1..2147483647L
    fun section(key:String):String?=when {
        key in sections-setOf("workflow","draft_branding") -> key
        (key=="workflow:__new__" || Regex("workflow:[a-z][a-z0-9-]{0,59}").matches(key)) -> "workflow"
        key.startsWith("draft_branding:") && uuid(key.removePrefix("draft_branding:")) -> "draft_branding"
        else -> null
    }
    data class Target(val organizationId:String,val section:String,val key:String,val recordId:String,val title:String,val context:String,val version:Long) {
        val id get()=key
        fun publicJson()=JSONObject().put("section",section).put("key",key).put("recordId",recordId).put("title",title).put("context",context).put("version",version)
        fun json()=publicJson().put("organizationId",organizationId)
    }
    fun target(value:JSONObject):Target {
        require(fields(value)==setOf("organizationId","section","key","recordId","title","context","version") && uuid(value.optString("organizationId")) &&
            uuid(value.optString("recordId")) && version(value.opt("version")) && context(value.optString("context")) && value.opt("key") is String)
        val key=value.getString("key");val section=requireNotNull(section(key));require(value.getString("section")==section && key.length<=80)
        val title=value.opt("title");require(title is String && title.length in 1..400 && title.codePointCount(0,title.length)<=200 && ProjectStageQcSources.unicode(title))
        val org=value.getString("organizationId");val record=value.getString("recordId")
        require(if(section=="draft_branding")key=="draft_branding:$record" else section=="branding" || record==org)
        return Target(org,section,key,record,title,value.getString("context"),value.getLong("version"))
    }
    fun selected(org:String,value:JSONObject):Target {
        require(fields(value)==setOf("section","key","recordId","title","context","version") && version(value.opt("version")))
        return target(JSONObject(value.toString()).put("organizationId",org))
    }
    private fun structuralTarget(value:JSONObject):Target {
        val section=value.optString("section");val org=if(section in setOf("branding","draft_branding"))"00000000-0000-4000-8000-000000000000" else value.optString("recordId")
        return selected(org,value)
    }
    fun metadata(value:JSONObject,indexed:Boolean=false):JSONObject {
        require(fields(value)==if(indexed)setOf("target","submit","blockers","valuesHash") else setOf("target","values","submit","blockers"))
        val target=structuralTarget(value.getJSONObject("target"));require(value.opt("submit") is Boolean)
        val blockers=value.getJSONArray("blockers");require(blockers.length()<=20 && (0 until blockers.length()).all {blockers.opt(it) is String && blockers.getString(it).length in 1..1000 && ProjectStageQcSources.unicode(blockers.getString(it))})
        if(indexed)require(hash.matches(value.optString("valuesHash"))) else {
            CompanySettingsValues.raw(target.section,value.getJSONObject("values"),historical=true)
            if(target.section=="workflow")require(value.getJSONObject("values").getString("industryKey")==if(target.key=="workflow:__new__")"" else target.key.removePrefix("workflow:"))
        }
        require(!value.getBoolean("submit") || blockers.length()==0 && target.version<=MAX_WRITE_VERSION)
        return JSONObject().put("target",target.publicJson()).put("submit",value.getBoolean("submit"))
            .put("blockers",JSONArray(blockers.toString()))
            .put("valuesHash",if(indexed)value.getString("valuesHash") else EditorRecovery.fingerprint(value.getJSONObject("values")))
    }
    fun inventory(rows:JSONArray,indexed:Boolean=false):JSONArray {
        require(rows.length()<=MAX_SOURCES);val seen=mutableSetOf<String>();val counts=mutableMapOf<String,Int>();val result=JSONArray()
        for(i in 0 until rows.length()) {
            val entry=metadata(rows.getJSONObject(i),indexed);val target=entry.getJSONObject("target");val section=target.getString("section")
            require(seen.add(target.getString("key")));counts[section]=(counts[section]?:0)+1
            require(counts.getValue(section)<=when(section){"workflow"->65;"draft_branding"->250;else->1});result.put(entry)
        }
        require(seen.count {it.startsWith("workflow:") && it!="workflow:__new__"}<=64)
        return result
    }
    fun template(value:JSONObject,indexed:Boolean=false):JSONObject {
        require(fields(value)==if(indexed)setOf("id") else setOf("id","name","config"));require(uuid(value.optString("id")))
        if(!indexed) {
            fun text(key:String,obj:JSONObject,min:Int=0,max:Int) {val v=obj.opt(key);require(v is String && ProjectStageQcSources.unicode(v) && v.codePointCount(0,v.length) in min..max)}
            text("name",value,1,200);val config=value.getJSONObject("config")
            require(fields(config)==setOf("layout","accent","subtitle","footer","showUnit","showDiscount","blankRows","customFields") &&
                config.optString("layout") in setOf("modern","classic","minimal") && Regex("#[a-fA-F0-9]{6}").matches(config.optString("accent")) &&
                config.opt("showUnit") is Boolean && config.opt("showDiscount") is Boolean && config.opt("blankRows") is Int && config.getInt("blankRows") in 1..10)
            text("subtitle",config,max=120);text("footer",config,max=400);val custom=config.getJSONArray("customFields");require(custom.length()<=10)
            for(i in 0 until custom.length()) {val row=custom.getJSONObject(i);require(fields(row)==setOf("label","value"));text("label",row,max=80);text("value",row,max=300)}
        }
        return JSONObject().put("id",value.getString("id"))
    }
    fun templates(rows:JSONArray,indexed:Boolean=false):JSONArray {
        require(rows.length()<=250);val seen=mutableSetOf<String>();val result=JSONArray()
        for(i in 0 until rows.length()) {val entry=template(rows.getJSONObject(i),indexed);require(seen.add(entry.getString("id")));result.put(entry)}
        return result
    }
    fun readable(header:JSONObject,owner:String,org:String,key:String,now:Long):Boolean=runCatching {
        require(owner.length==73 && uuid(owner.substringBefore(':')) && uuid(org) && owner.substringAfter(':')==org && section(key)!=null)
        val access=header.getJSONObject("companySettingsAccess");val list=access.getJSONArray("readSections")
        require(fields(access)==setOf("schemaVersion","complete","submit","readSections") && access.opt("schemaVersion")==1 && access.opt("complete")==true && access.opt("submit") is Boolean && list.length()<=6)
        val read=(0 until list.length()).map {list.getString(it)};require(read.distinct().size==read.size && read.all {it in sections})
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        header.optString("module")=="settings" && header.optString("companySettingsOrganizationId")==org && header.optString("mobileScope")==owner && hash.matches(header.optString("version")) &&
            duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now) && section(key) in read
    }.getOrDefault(false)
    data class Grant(val target:Target?,val submit:Boolean,val rawSeed:String?=null,val templateIds:Set<String> = emptySet()) {
        val writable get()=submit && target!=null && target.version<=MAX_WRITE_VERSION && rawSeed!=null
        fun seed():JSONObject?=rawSeed?.let(::JSONObject)
        fun valuesHash():String?=seed()?.let(EditorRecovery::fingerprint)
        fun accepts(values:JSONObject)=writable && (target!!.section!="invoice_template" || values.optString("templateId") in templateIds)
    }
    fun grant(header:JSONObject,owner:String,org:String,key:String,now:Long,body:JSONObject?):Grant?=runCatching {
        require(readable(header,owner,org,key,now));val entries=inventory(header.getJSONArray("companySettingsMembers"),true)
        val readSections=header.getJSONObject("companySettingsAccess").getJSONArray("readSections")
        if((0 until readSections.length()).any {readSections.getString(it)=="workflow"}) {
            val keys=(0 until entries.length()).map {entries.getJSONObject(it).getJSONObject("target").getString("key")}.toSet()
            require(keys.containsAll(setOf("workflow:construction","workflow:interior","workflow:__new__")))
        }
        val source=(0 until entries.length()).map {entries.getJSONObject(it)}.singleOrNull {it.getJSONObject("target").getString("key")==key}
        val ids=templates(header.getJSONArray("companySettingsTemplates"),true).let {all->(0 until all.length()).map {all.getJSONObject(it).getString("id")}.toSet()}
        if(source==null) {require(body==null);return@runCatching Grant(null,false,null,ids)}
        val target=selected(org,source.getJSONObject("target"));val values=body?.let {
            require(EditorRecovery.fingerprint(metadata(it))==EditorRecovery.fingerprint(source));it.getJSONObject("values").toString()
        }
        Grant(target,header.getJSONObject("companySettingsAccess").getBoolean("submit") && source.getBoolean("submit"),values,ids)
    }.getOrNull()
    data class ReadSnapshot(val expected:Map<String,String>,val header:JSONObject,val session:String="")
    fun readSection(c:Context,owner:String,menu:String,org:String,key:String):ReadSnapshot {
        require(EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c);val storage="editor:$owner:$menu:quotation-options:module:settings";val read=LocalWork.moduleSnapshot(c,storage)
        require(readable(read.value,owner,org,key,System.currentTimeMillis()) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session) {"Current read access to this settings section is required. Its original remains encrypted on this phone."}
        return ReadSnapshot(mapOf(storage to read.stamp),read.value,session)
    }
    data class Snapshot(val grant:Grant,val expected:Map<String,String>,val session:String="")
    fun read(c:Context,owner:String,menu:String,org:String,key:String):Snapshot {
        val access=readSection(c,owner,menu,org,key);val storage=access.expected.keys.single();val selected=LocalWork.companySettings(c,storage,key,true)
        require(selected.stamp==access.expected.getValue(storage) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==access.session)
        return Snapshot(grant(selected.value,owner,org,key,System.currentTimeMillis(),selected.value.optJSONObject("companySettingsSource"))?:Grant(null,false),access.expected,access.session)
    }
    fun routePage(page:Uri):Boolean {
        if(page.encodedPath!="/dashboard/settings")return false
        val query=page.encodedQuery;val fragment=page.encodedFragment
        if(query==null)return fragment==null
        if(query !in setOf("tab=company","tab=branding","tab=invoice","tab=payments","tab=documents","tab=preferences","tab=team"))return false
        return fragment==null || query=="tab=branding" && fragment in setOf("brand-identity","quotation-template-settings") || query=="tab=payments" && fragment=="company-payment-stages"
    }
    fun route(page:Uri,org:String,action:String,source:String?=null):Boolean {
        if(!uuid(org) || action !in setOf("read","save","submit","start","startFresh","history","checkReceipt"))return false
        if(action in setOf("read","save","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        if(!routePage(page))return false
        val tab=when(source?.let(::section)) {"company"->"company";"branding","draft_branding"->"branding";"billing","invoice_template"->"invoice";"workflow"->"payments";else->return false}
        return page.encodedQuery=="tab=$tab" || tab=="company" && page.encodedQuery==null
    }
}
