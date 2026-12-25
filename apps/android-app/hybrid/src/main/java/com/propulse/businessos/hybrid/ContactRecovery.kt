package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** Contact restore replaces only the editable contact slot. Both previous
 * copies are archived transactionally; no row, claim or send is generated. */
internal object ContactRecovery {
    private val hash=Regex("[0-9a-f]{64}")
    private fun archiveKey(owner:String,id:String)="editor:$owner:contact-copy:$id"
    private fun archiveId(owner:String,menu:String,value:Any)=LocalWork.digest(owner+"\u0000contact-copy\u0000"+menu+
        "\u0000"+EditorRecovery.fingerprint(value))
    private fun receipt(owner:String,menu:String,request:JSONObject)=LocalWork.digest(owner+"\u0000contact-restore\u0000"+menu+
        "\u0000"+request.getString("source")+"\u0000"+request.getString("key")+"\u0000"+request.getString("fingerprint")+
        "\u0000"+request.getString("expectedContactToken"))
    private fun allowed(c:Context,owner:String,menu:String,draft:JSONObject)=
        EditorRecovery.current(c,owner,menu) && ContactDrafts.allowed(c,owner,menu,draft,true)
    private fun summary(source:String,draft:JSONObject)=JSONObject().put("source",source).put("kind","contact")
        .put("key",draft.getString("key")).put("fingerprint",EditorRecovery.fingerprint(draft)).put("state","draft")
        .put("label",draft.getJSONObject("data").optString("clientName").ifBlank {"Quotation contact draft"})

    fun archived(owner:String,menu:String,fingerprint:String,value:JSONObject):Any {
        require(value.getInt("format")==1 && value.getString("owner")==owner && value.getString("source")==menu &&
            value.getString("fingerprint")==fingerprint) { "An archived contact copy changed. Original data is retained." }
        val parser=JSONTokener(value.getString("raw"))
        val raw=parser.nextValue()
        require(parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(raw)==fingerprint) {
            "An archived contact copy is incomplete. Original data is retained."
        }
        return raw
    }

    fun expect(expected:MutableMap<String,String>,key:String,stamp:String) {
        val reviewed=expected[key]
        require(reviewed==null || reviewed==stamp) { "A contact copy changed after review. Reopen it before restoring." }
        expected[key]=stamp
    }

    private data class Source(val menu:String,val draft:JSONObject,val storage:String,val snapshot:WorkspaceDb.EditorSnapshot,val live:Boolean)
    private fun source(c:Context,owner:String,menu:String,locator:String,book:JSONObject):Source {
        val parts=locator.split(':')
        require(parts.size==2 && hash.matches(parts[1]))
        return when(parts[0]) {
            "menu" -> {
                require(parts[1]!=menu && parts[1] in EditorRecovery.menus(c,owner))
                val key=EditorRecovery.store(owner,parts[1])
                val saved=LocalWork.editorSnapshot(c,key)
                Source(parts[1],saved.value.getJSONObject("contactDraft"),key,saved,true)
            }
            "archive" -> {
                val entry=book.getJSONObject("entries").getJSONObject(parts[1])
                require(entry.getString("kind")=="contact-copy" && hash.matches(entry.getString("source")))
                val key=archiveKey(owner,parts[1])
                val saved=LocalWork.editorSnapshot(c,key)
                val draft=archived(owner,entry.getString("source"),entry.getString("fingerprint"),saved.value) as JSONObject
                Source(entry.getString("source"),draft,key,saved,false)
            }
            else -> error("Unknown contact source")
        }
    }

    fun available(c:Context,owner:String,menu:String):Boolean=runCatching {
        if(EditorRecovery.available(c,owner,menu))return true
        val book=EditorRecovery.ledger(owner,LocalWork.read(c,EditorRecovery.ledgerKey(owner)))
        book.getJSONObject("entries").keys().asSequence().any {book.getJSONObject("entries").getJSONObject(it).optString("kind")=="contact-copy"}
    }.getOrDefault(false)

    fun page(c:Context,owner:String,menu:String,cursor:String):JSONObject {
        require(EditorRecovery.current(c,owner,menu))
        val book=EditorRecovery.ledger(owner,LocalWork.read(c,EditorRecovery.ledgerKey(owner)))
        val entries=book.getJSONObject("entries")
        val locators=EditorRecovery.menus(c,owner).filter {it!=menu}.map {"menu:$it"}+
            entries.keys().asSequence().filter {entries.getJSONObject(it).optString("kind")=="contact-copy"}.sorted().map {"archive:$it"}.toList()
        var position=cursor.ifEmpty {"0"}.toInt()
        require(position in 0..locators.size)
        val result=JSONArray()
        val target=LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value
        val active=target.optJSONObject("contactDraft")?.let(EditorRecovery::fingerprint)
        repeat(minOf(4,locators.size-position)) {
            val locator=locators[position++]
            val value=runCatching {source(c,owner,menu,locator,book)}.getOrNull()
            if(value!=null && EditorRecovery.fingerprint(value.draft)!=active && allowed(c,owner,menu,value.draft))
                result.put(summary(locator,value.draft))
        }
        require(EditorRecovery.current(c,owner,menu))
        return JSONObject().put("items",result).put("next",if(position<locators.size)position.toString() else JSONObject.NULL)
    }

    private fun reviewed(c:Context,owner:String,menu:String,request:JSONObject,book:JSONObject):Source {
        val from=source(c,owner,menu,request.getString("source"),book)
        require(from.draft.getString("key")==request.getString("key") &&
            EditorRecovery.fingerprint(from.draft)==request.getString("fingerprint") && allowed(c,owner,menu,from.draft)) {
            "This contact copy changed or needs current access. Reopen it before restoring."
        }
        return from
    }

    fun inspect(c:Context,owner:String,menu:String,request:JSONObject):JSONObject {
        val book=EditorRecovery.ledger(owner,LocalWork.read(c,EditorRecovery.ledgerKey(owner)))
        val from=reviewed(c,owner,menu,request,book)
        val target=LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value
        val projection=ContactDrafts.projection(c,owner,menu,target)
        require(allowed(c,owner,menu,from.draft))
        return JSONObject().put("draft",JSONObject(from.draft.toString())).put("currentExists",ContactDrafts.exists(target))
            .put("currentDraft",projection.opt("contactDraft")).put("contactToken",projection.getString("contactToken"))
    }

    data class Plan(val source:JSONObject?,val target:JSONObject,val ledger:JSONObject,val archives:Map<String,JSONObject>,val token:String)
    fun plan(owner:String,sourceMenu:String,targetMenu:String,source:JSONObject?,draft:JSONObject,target:JSONObject,
             ledger:JSONObject,expected:String,replace:Boolean,receipt:String,locator:String):Plan {
        require(hash.matches(sourceMenu) && hash.matches(targetMenu) && ContactDrafts.valid(draft))
        require(expected==ContactDrafts.token(EditorRecovery.store(owner,targetMenu),target)) { "The current contact draft changed. Review both copies again." }
        require(!ContactDrafts.collides(target,draft.getString("key")) && (source==null || !ContactDrafts.collides(source,draft.getString("key")))) {
            "This contact copy already has a quotation operation. Both copies remain saved for review."
        }
        val from=source?.let {JSONObject(it.toString())}
        if(from!=null)require(sourceMenu!=targetMenu && from.optJSONObject("contactDraft")?.let(EditorRecovery::fingerprint)==EditorRecovery.fingerprint(draft))
        val to=JSONObject(target.toString())
        val book=EditorRecovery.ledger(owner,JSONObject(ledger.toString()))
        val entries=book.getJSONObject("entries")
        val archives=linkedMapOf<String,JSONObject>()
        fun retain(menu:String,value:Any) {
            val id=archiveId(owner,menu,value)
            val fp=EditorRecovery.fingerprint(value)
            val raw=if(value is String)JSONObject.quote(value) else value.toString()
            val entry=entries.optJSONObject(id)
            require(entry==null || entry.optString("kind")=="contact-copy" && entry.optString("source")==menu && entry.optString("fingerprint")==fp)
            entries.put(id,JSONObject().put("kind","contact-copy").put("source",menu).put("fingerprint",fp)
                .put("key",(value as? JSONObject)?.optString("key").orEmpty()).put("bytes",raw.toByteArray().size))
            archives[archiveKey(owner,id)]=JSONObject().put("format",1).put("owner",owner).put("source",menu).put("raw",raw).put("fingerprint",fp)
        }
        val prior=to.opt("contactDraft")
        if(ContactDrafts.exists(to) && EditorRecovery.fingerprint(prior)!=EditorRecovery.fingerprint(draft)) {
            require(replace) { "Another contact draft is saved. Confirm preserving it before opening the earlier copy." }
            retain(targetMenu,requireNotNull(prior))
        }
        retain(sourceMenu,draft)
        from?.apply {remove("contactDraft");remove("contactRecovered");ContactDrafts.rotate(this)}
        ContactDrafts.rotate(to.put("contactDraft",JSONObject(draft.toString())).put("contactRecovered",true))
        val token=ContactDrafts.token(EditorRecovery.store(owner,targetMenu),to)
        entries.put(receipt,JSONObject().put("kind","contact-restore").put("source",locator).put("target",targetMenu)
            .put("fingerprint",EditorRecovery.fingerprint(draft)).put("key",draft.getString("key")).put("token",token)
            .put("archive",archiveId(owner,sourceMenu,draft)))
        require(entries.length()<=1000 && book.toString().toByteArray().size<=2*1024*1024) { "The recovery archive is full. Existing copies are retained." }
        return Plan(from,to,book,archives,token)
    }

    fun confirmed(owner:String,entry:JSONObject,menu:String,target:JSONObject):Boolean {
        require(entry.getString("kind")=="contact-restore" && entry.getString("target")==menu &&
            entry.getString("token")==ContactDrafts.token(EditorRecovery.store(owner,menu),target) &&
            entry.getString("fingerprint")==EditorRecovery.fingerprint(target.optJSONObject("contactDraft"))) {
            "The restored contact draft changed. Reopen the current draft before choosing another copy."
        }
        return true
    }

    fun restore(c:Context,owner:String,menu:String,request:JSONObject):JSONObject {
        require(EditorRecovery.current(c,owner,menu) && hash.matches(request.getString("expectedContactToken")))
        val key=EditorRecovery.store(owner,menu);val ledgerKey=EditorRecovery.ledgerKey(owner)
        val target=LocalWork.editorSnapshot(c,key);val saved=LocalWork.editorSnapshot(c,ledgerKey)
        val book=EditorRecovery.ledger(owner,saved.value)
        val id=receipt(owner,menu,request)
        book.getJSONObject("entries").optJSONObject(id)?.let {entry ->
            confirmed(owner,entry,menu,target.value)
            require(allowed(c,owner,menu,target.value.getJSONObject("contactDraft")))
            return JSONObject().put("restored",true).put("already",true).put("contactToken",entry.getString("token")).put("reopen",QuotationRuntime.PATH)
        }
        val from=reviewed(c,owner,menu,request,book)
        val plan=plan(owner,from.menu,menu,if(from.live)from.snapshot.value else null,from.draft,target.value,book,
            request.getString("expectedContactToken"),request.opt("replaceCurrent")==true,id,request.getString("source"))
        val expected=linkedMapOf(key to target.stamp,ledgerKey to saved.stamp,from.storage to from.snapshot.stamp)
        val writes=linkedMapOf(key to plan.target,ledgerKey to plan.ledger)
        if(from.live)writes[from.storage]=requireNotNull(plan.source)
        for((archive,value) in plan.archives) {
            val before=LocalWork.editorSnapshot(c,archive)
            expect(expected,archive,before.stamp)
            if(before.value.length()==0)writes[archive]=value
            else archived(owner,value.getString("source"),value.getString("fingerprint"),before.value)
        }
        require(c.noBackupFilesDir.usableSpace>32L*1024*1024+plan.archives.values.sumOf {it.toString().toByteArray().size.toLong()}) {
            "More phone storage is needed. Both contact drafts are retained."
        }
        require(LocalWork.editorTransaction(c,expected,writes) {allowed(c,owner,menu,from.draft)}) {
            "A contact draft changed before recovery committed. Both copies remain saved; review them again."
        }
        return JSONObject().put("restored",true).put("contactToken",plan.token).put("reopen",QuotationRuntime.PATH)
    }
}
