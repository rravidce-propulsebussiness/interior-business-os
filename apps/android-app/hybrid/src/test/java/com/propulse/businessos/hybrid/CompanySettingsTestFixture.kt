package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

private fun assertSameJson(expected:String,actual:String)=org.junit.Assert.assertEquals(expected,actual)

internal object SettingsFixture {
    const val owner=MarketplaceFixture.owner
    val org=owner.substringAfter(':')
    const val operation=MarketplaceFixture.operation
    const val claim=MarketplaceFixture.claim
    const val request=MarketplaceFixture.request
    const val now=MarketplaceFixture.now
    val menu=MarketplaceFixture.menu
    val queueKey=EditorRecovery.store(owner,menu)
    val moduleKey="$queueKey:quotation-options:module:settings"
    fun copy(value:JSONObject)=JSONObject(value.toString())
    fun target(section:String="company",version:Long=3,key:String=when(section){"workflow"->"workflow:construction";"draft_branding"->"draft_branding:$request";else->section})=
        CompanySettingsSources.Target(org,section,key,if(section in setOf("branding","draft_branding"))request else org,"Company $section 保留 😀",claim+":"+"a".repeat(32),version)
    fun values(section:String="company"):JSONObject=when(section) {
        "company"->JSONObject().also {value->for(key in listOf("tradeName","businessType","pan","cin","phone","email","website","address","city","state","pin","bankHolder","bankAccount","bankIfsc","bankName","bankBranch"))value.put(key,"")}.put("categories",JSONArray()).put("tradeName","  Original 保留 😀  ")
        "branding"->JSONObject().put("prefix","QTN").put("validityDays","030").put("defaultTerms","  Terms 保留 😀  ").put("defaultCustomerNotes","")
            .put("showQuantity",true).put("showUnitRate",true).put("showSpecifications",false).put("accent","#aBc123").also {value->CompanySettingsValues.imageLimits.keys.forEach {value.put(it,"")}}
        "billing"->JSONObject().put("legalName","  Acme  ").put("address","  Office address  ").put("stateCode","29").put("gstin","").put("authorizedSignatory","")
        "invoice_template"->JSONObject().put("templateId",request).put("mode","preset").put("layout","invalid retained layout").put("accent","invalid colour")
            .put("subtitle","").put("footer","").put("showUnit",true).put("showDiscount",false).put("blankRows","not a number")
        "workflow"->JSONObject().put("industryKey","construction").put("rows",JSONArray().put(JSONObject().put("id","foundation").put("name","  Foundation  ").put("description","  Raw description  ").put("percent",JSONObject.NULL)
            .put("repeatsPerFloor",false).put("days","007").put("items",JSONArray().put(item("check-1","check","  Site check  ")).put(item("qc-1","qc","  Quality review  ")))))
        "draft_branding"->JSONObject().put("apply",true)
        else->error("unknown fixture section")
    }
    fun item(id:String,kind:String,title:String)=JSONObject().put("id",id).put("kind",kind).put("title",title).put("days","0").put("guideText","").put("guideVideoUrl","")
    fun grant(target:CompanySettingsSources.Target?=target(),values:JSONObject?=target?.let {target->values(target.section).also {if(target.section=="workflow")it.put("industryKey",if(target.key=="workflow:__new__")"" else target.key.removePrefix("workflow:"))}})=CompanySettingsSources.Grant(target,true,values?.toString(),setOf(request))
    fun source(target:CompanySettingsSources.Target=target(),values:JSONObject=values(target.section).also {if(target.section=="workflow")it.put("industryKey",if(target.key=="workflow:__new__")"" else target.key.removePrefix("workflow:"))})=JSONObject().put("target",target.publicJson()).put("values",values).put("submit",target.version<=CompanySettingsSources.MAX_WRITE_VERSION).put("blockers",JSONArray())
    fun template()=JSONObject().put("id",request).put("name","Invoice template").put("config",JSONObject().put("layout","modern").put("accent","#abcdef").put("subtitle","").put("footer","").put("showUnit",true).put("showDiscount",false).put("blankRows",3).put("customFields",JSONArray()))
    fun module(sources:JSONArray=JSONArray().put(source()))=JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
        .put("options",JSONObject().put("module","settings").put("props",JSONObject().put("organizationId",org)
            .put("companySettingsAccess",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",true).put("readSections",JSONArray(listOf("company")+(0 until sources.length()).map {sources.getJSONObject(it).getJSONObject("target").getString("section")}.distinct().filter {it!="company"})))
            .put("companySettingsSources",sources).put("companySettingsTemplates",JSONArray().put(template()))
            .put("unrelated",JSONArray().put(JSONObject().put("secret","Never open unrelated settings rows")))) )
    fun header(module:JSONObject=module())=RecordStore.split(moduleKey,module).let {(envelope,_)->RecordStore.moduleHeader(envelope,false){error("Headers must not decrypt settings bodies")}}
    fun storage(target:CompanySettingsSources.Target=target())=CompanySettingsDrafts.key(owner,menu,target)
    fun empty(target:CompanySettingsSources.Target=target())=CompanySettingsDrafts.document(owner,menu,target,JSONObject())
    fun evidence(data:JSONObject,queue:JSONObject=JSONObject(),grant:CompanySettingsSources.Grant=grant())=CompanySettingsDrafts.evidence(data,queue,grant)
    fun token(data:JSONObject,queue:JSONObject=JSONObject(),grant:CompanySettingsSources.Grant=grant())=CompanySettingsDrafts.token(storage(grant.target?:CompanySettingsSources.target(data.getJSONObject("slot").getJSONObject("target"))),data,grant,evidence(data,queue,grant))
    fun raw(values:JSONObject=values(),target:CompanySettingsSources.Target=target()):JSONObject {
        val data=empty(target);val grant=grant(target)
        return CompanySettingsDrafts.save(storage(target),target,data,grant,evidence(data,grant=grant),token(data,grant=grant),values)
    }
    fun pending(data:JSONObject=raw(),operation:String=this.operation,files:JSONObject=JSONObject()):CompanySettingsDrafts.Submission {
        val target=CompanySettingsSources.target(data.getJSONObject("slot").getJSONObject("target"));val grant=grant(target);val queue=CompanySettingsDrafts.retain(JSONObject(),org,target.id)
        return CompanySettingsDrafts.submit(storage(target),target,data,grant,token(data,queue,grant),operation,queue,files)
    }
    fun receipt(data:JSONObject=raw(),operation:String=this.operation):JSONObject {
        val slot=data.getJSONObject("slot");val target=CompanySettingsSources.target(slot.getJSONObject("target"));val values=slot.getJSONObject("values")
        return CompanySettingsCommands.derive(target,values).put("ok",true).put("submissionId",operation).put("result",JSONObject().put("saved",true)
            .put("recordId",if(target.section=="invoice_template")values.getString("templateId") else target.recordId).put("version",target.version+1))
    }
    fun stamps(data:JSONObject,archive:Boolean=false):Map<String,String> {
        val target=CompanySettingsSources.target(data.getJSONObject("slot").getJSONObject("target"));val source=storage(target)
        val result=linkedMapOf(source to "b".repeat(64),queueKey to "c".repeat(64),moduleKey to "e".repeat(64))
        if(archive)result["$source:archive:${LocalWork.digest(source+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))}"]=""
        return result
    }
    fun same(expected:JSONObject,actual:JSONObject)=assertSameJson(EditorRecovery.fingerprint(expected),EditorRecovery.fingerprint(actual))
}
