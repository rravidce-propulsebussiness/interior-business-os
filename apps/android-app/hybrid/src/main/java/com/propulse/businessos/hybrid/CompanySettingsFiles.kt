package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import android.util.Base64
import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

/** Original branding images have an encrypted lifetime independent of generic
 * uploads. Preparation binds an inline URI to a complete retained original;
 * neither clear, restart nor cancellation deletes the original bytes. */
internal object CompanySettingsFiles {
    const val CHUNK=EditorFiles.CHUNK
    const val MAX_BYTES=12000000
    private val hash=Regex("[a-f0-9]{64}")
    private val descriptorFields=setOf("key","name","mime","byteSize","sha256","bytes","complete","preparedHash")
    private val bindingFields=descriptorFields-setOf("bytes","complete")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun fields(value:JSONObject)=CompanySettingsValues.fields(value)
    private fun count(size:Int)=(size+CHUNK-1)/CHUNK
    fun digest(bytes:ByteArray)=MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {"%02x".format(it)}
    fun key(owner:String,menu:String,target:CompanySettingsSources.Target,field:String,upload:String):String {
        require(target.section=="branding" && field in CompanySettingsValues.imageLimits && CompanySettingsSources.uuid(upload))
        return CompanySettingsDrafts.key(owner,menu,target)+":image:$field:$upload"
    }
    fun partKey(key:String,part:Int):String {require(part in 0 until count(MAX_BYTES));return "$key:part:$part"}
    private fun identity(value:JSONObject) {
        require(CompanySettingsSources.uuid(value.optString("key")) && value.opt("name") is String && value.getString("name").length in 1..1024 && ProjectStageQcSources.unicode(value.getString("name")) &&
            value.optString("mime") in setOf("image/png","image/jpeg") && value.opt("byteSize") is Int && value.getInt("byteSize") in 1..MAX_BYTES && hash.matches(value.optString("sha256")))
        require(value.has("preparedHash") && (value.isNull("preparedHash") || hash.matches(value.optString("preparedHash"))))
    }
    fun bindings(slot:JSONObject):JSONObject {
        val all=slot.optJSONObject("attachments")?:JSONObject().also {require(!slot.has("attachments"))}
        val target=CompanySettingsSources.target(slot.getJSONObject("target"));require(all.length()<=4 && (target.section=="branding" || all.length()==0))
        for(field in fields(all)) {
            require(field in CompanySettingsValues.imageLimits);val binding=all.getJSONObject(field);require(fields(binding)==bindingFields);identity(binding)
            if(!binding.isNull("preparedHash"))require(binding.getString("preparedHash")==digest(slot.getJSONObject("values").getString(field).toByteArray(Charsets.UTF_8)))
        }
        return all
    }
    fun document(owner:String,menu:String,target:CompanySettingsSources.Target,field:String,selection:JSONObject,stored:JSONObject):JSONObject {
        require(fields(selection)==bindingFields && selection.isNull("preparedHash"));identity(selection);key(owner,menu,target,field,selection.getString("key"))
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu).put("target",target.json()).put("field",field)
            .put("selection",copy(selection)).put("bytes",0).put("complete",false).put("parts",JSONArray())
        validate(stored)
        require(stored.getString("owner")==owner && stored.getString("menu")==menu && CompanySettingsSources.target(stored.getJSONObject("target"))==target &&
            stored.getString("field")==field && EditorRecovery.fingerprint(stored.getJSONObject("selection"))==EditorRecovery.fingerprint(selection)) {"This import belongs to another original image. Earlier bytes remain retained."}
        return copy(stored)
    }
    fun validate(value:JSONObject) {
        require(fields(value)==setOf("format","owner","menu","target","field","selection","bytes","complete","parts") && value.opt("format")==1)
        val target=CompanySettingsSources.target(value.getJSONObject("target"));val selection=value.getJSONObject("selection")
        require(fields(selection)==bindingFields && selection.isNull("preparedHash"));identity(selection);key(value.getString("owner"),value.getString("menu"),target,value.getString("field"),selection.getString("key"))
        val size=selection.getInt("byteSize");val parts=value.getJSONArray("parts")
        require(value.opt("bytes") is Int && value.getInt("bytes") in 0..size && value.opt("complete") is Boolean && parts.length()<=count(size) &&
            value.getInt("bytes")==minOf(parts.length()*CHUNK,size) && (!value.getBoolean("complete") || value.getInt("bytes")==size))
        for(i in 0 until parts.length())require(parts.opt(i) is String && hash.matches(parts.getString(i)))
    }
    fun descriptor(manifest:JSONObject,binding:JSONObject=manifest.getJSONObject("selection")):JSONObject {
        validate(manifest);identity(binding)
        val unprepared=copy(binding).put("preparedHash",JSONObject.NULL)
        require(fields(binding)==bindingFields && EditorRecovery.fingerprint(unprepared)==EditorRecovery.fingerprint(manifest.getJSONObject("selection")))
        return copy(binding).put("bytes",manifest.getInt("bytes")).put("complete",manifest.getBoolean("complete"))
    }
    fun descriptorMatches(slot:JSONObject,field:String,value:JSONObject):Boolean=runCatching {
        val all=bindings(slot);val binding=all.getJSONObject(field)
        require(fields(value)==descriptorFields);identity(value);val size=value.getInt("byteSize")
        require(value.opt("bytes") is Int && value.getInt("bytes") in 0..size && value.opt("complete") is Boolean &&
            (value.getInt("bytes")==size || value.getInt("bytes")%CHUNK==0) && (!value.getBoolean("complete") || value.getInt("bytes")==size))
        val reduced=copy(value);reduced.remove("bytes");reduced.remove("complete")
        EditorRecovery.fingerprint(reduced)==EditorRecovery.fingerprint(binding)
    }.getOrDefault(false)
    fun ready(slot:JSONObject,files:JSONObject):Boolean=runCatching {
        val all=bindings(slot);require(fields(all)==fields(files))
        fields(all).all {field->val file=files.getJSONObject(field);descriptorMatches(slot,field,file) && file.getBoolean("complete") && !file.isNull("preparedHash") &&
            file.getString("preparedHash")==digest(slot.getJSONObject("values").getString(field).toByteArray(Charsets.UTF_8))}
    }.getOrDefault(false)
    private fun chunk(upload:String,part:Int,bytes:ByteArray)=JSONObject().put("format",1).put("upload",upload).put("part",part).put("sha256",digest(bytes)).put("data",Base64.encodeToString(bytes,Base64.NO_WRAP))
    fun bytes(manifest:JSONObject,part:Int,chunk:JSONObject):ByteArray {
        validate(manifest);val hashes=manifest.getJSONArray("parts");require(part in 0 until hashes.length());val selection=manifest.getJSONObject("selection")
        require(fields(chunk)==setOf("format","upload","part","sha256","data") && chunk.opt("format")==1 && chunk.optString("upload")==selection.getString("key") &&
            chunk.opt("part") is Int && chunk.getInt("part")==part && chunk.optString("sha256")==hashes.getString(part) && chunk.opt("data") is String)
        val raw=chunk.getString("data");require(raw.length<=((CHUNK+2)/3)*4);val decoded=Base64.decode(raw,Base64.NO_WRAP)
        require(decoded.size==minOf(CHUNK,selection.getInt("byteSize")-part*CHUNK) && Base64.encodeToString(decoded,Base64.NO_WRAP)==raw && digest(decoded)==hashes.getString(part));return decoded
    }
    data class Part(val manifest:JSONObject,val chunk:JSONObject,val already:Boolean=false)
    fun append(manifest:JSONObject,part:Int,bytes:ByteArray,stored:JSONObject?):Part {
        validate(manifest);val selection=manifest.getJSONObject("selection");val size=selection.getInt("byteSize");val hashes=manifest.getJSONArray("parts")
        require(part in 0 until count(size) && bytes.size==minOf(CHUNK,size-part*CHUNK))
        if(part<hashes.length()) {val prior=requireNotNull(stored);require(this.bytes(manifest,part,prior).contentEquals(bytes));return Part(manifest,prior,true)}
        require(!manifest.getBoolean("complete") && part==hashes.length() && (stored==null || stored.length()==0))
        val next=copy(manifest);next.getJSONArray("parts").put(digest(bytes));next.put("bytes",manifest.getInt("bytes")+bytes.size);validate(next)
        return Part(next,chunk(selection.getString("key"),part,bytes))
    }
    fun seal(manifest:JSONObject,load:(Int)->JSONObject):JSONObject {
        validate(manifest);require(manifest.getInt("bytes")==manifest.getJSONObject("selection").getInt("byteSize"))
        val digest=MessageDigest.getInstance("SHA-256");for(i in 0 until manifest.getJSONArray("parts").length())digest.update(bytes(manifest,i,load(i)))
        require(digest.digest().joinToString("") {"%02x".format(it)}==manifest.getJSONObject("selection").getString("sha256")) {"The complete image does not match the original. No settings change was queued."}
        return copy(manifest).put("complete",true)
    }
    data class File(val manifest:JSONObject,val storage:String,val expected:Map<String,String>)
    data class Snapshots(val descriptors:JSONObject,val expected:Map<String,String>,val files:Map<String,File> = emptyMap())
    fun read(c:Context,owner:String,menu:String,slot:JSONObject,verifyBytes:Boolean=false):Snapshots {
        val target=CompanySettingsSources.target(slot.getJSONObject("target"));val all=bindings(slot);val descriptors=JSONObject();val expected=linkedMapOf<String,String>();val files=linkedMapOf<String,File>()
        for(field in fields(all)) {
            val binding=all.getJSONObject(field);val storage=key(owner,menu,target,field,binding.getString("key"));val before=LocalWork.editorSnapshot(c,storage)
            require(before.stamp.isNotEmpty() && before.value.length()>0)
            val selection=copy(binding).put("preparedHash",JSONObject.NULL);val manifest=document(owner,menu,target,field,selection,before.value);expected[storage]=before.stamp
            if(verifyBytes) {
                require(manifest.getBoolean("complete"));seal(manifest) {part->val key=partKey(storage,part);val chunk=LocalWork.editorSnapshot(c,key);expected[key]=chunk.stamp;chunk.value}
            }
            descriptors.put(field,descriptor(manifest,binding));files[field]=File(manifest,storage,mapOf(storage to before.stamp))
        }
        if(slot.has("submission"))require(EditorRecovery.fingerprint(descriptors)==EditorRecovery.fingerprint(slot.getJSONObject("submission").getJSONObject("attachments")))
        return Snapshots(descriptors,expected,files)
    }
    fun begin(read:CompanySettingsDrafts.Read,target:CompanySettingsSources.Target,expected:String,values:JSONObject,field:String,manifest:JSONObject,files:JSONObject):JSONObject {
        require(field==manifest.getString("field") && CompanySettingsSources.target(manifest.getJSONObject("target"))==target);validate(manifest)
        val next=CompanySettingsDrafts.save(read.storage,target,read.data,read.proof.grant,CompanySettingsDrafts.evidence(read.data,read.queue,read.proof.grant),expected,values,files)
        val value=next.getJSONObject("slot");val all=value.optJSONObject("attachments")?:JSONObject().also {value.put("attachments",it)}
        val binding=copy(manifest.getJSONObject("selection"));val previous=all.optJSONObject(field)
        if(previous?.optString("key")==binding.getString("key"))binding.put("preparedHash",previous.opt("preparedHash")?:JSONObject.NULL)
        all.put(field,binding);bindings(value);return next
    }
    fun prepare(read:CompanySettingsDrafts.Read,target:CompanySettingsSources.Target,expected:String,field:String,upload:String?,values:JSONObject,files:JSONObject,clear:Boolean=false):JSONObject {
        val original=requireNotNull(CompanySettingsDrafts.slot(read.data));val shown=CompanySettingsDrafts.view(read.storage,read.data,read.proof.grant,CompanySettingsDrafts.evidence(read.data,read.queue,read.proof.grant),files)
        require(shown.getBoolean("canSave") && shown.getString("token")==expected && target==read.proof.grant.target && target==CompanySettingsSources.target(original.getJSONObject("target")) && target.section=="branding" && field in CompanySettingsValues.imageLimits)
        CompanySettingsValues.raw("branding",values);val before=original.getJSONObject("values")
        require(fields(values).all {it==field || EditorRecovery.fingerprint(values.get(it))==EditorRecovery.fingerprint(before.get(it))})
        val prior=bindings(original).optJSONObject(field)
        if(clear)require(values.getString(field).isEmpty() && upload==prior?.getString("key")) else {
            require(prior!=null && upload==prior.getString("key") && descriptorMatches(original,field,files.getJSONObject(field)) && files.getJSONObject(field).getBoolean("complete"))
            require(values.getString(field).isNotEmpty());CompanySettingsValues.image(field,values.getString(field))
        }
        val next=copy(read.data);val slot=next.getJSONObject("slot");slot.put("values",copy(values)).put("epoch",java.util.UUID.randomUUID().toString())
        val all=slot.optJSONObject("attachments")?:JSONObject().also {slot.put("attachments",it)}
        if(clear)all.remove(field) else all.getJSONObject(field).put("preparedHash",digest(values.getString(field).toByteArray(Charsets.UTF_8)))
        if(all.length()==0)slot.remove("attachments");bindings(slot);return next
    }
    private fun imports(value:JSONObject):JSONObject {
        require(value.length()<=256 && value.keys().asSequence().all {CompanySettingsSources.uuid(it) && hash.matches(value.optString(it))});return value
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu) && (page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true))
        val action=request.getString("action");val organization=request.getString("organizationId");val source=request.getString("key");val field=request.getString("field")
        val upload=if(request.isNull("upload"))null else request.getString("upload");require(source=="branding" && field in CompanySettingsValues.imageLimits && (action=="clear" && upload==null || upload!=null && CompanySettingsSources.uuid(upload)))
        val extra=when(action) {
            "begin"->setOf("target","token","name","mime","byteSize","sha256","values")
            "part"->setOf("part","data")
            "seal"->emptySet()
            "read"->setOf("part")+if(request.has("archive"))setOf("archive") else emptySet()
            "prepare","clear"->setOf("target","token","values")
            else->error("Unknown retained settings image action")
        }
        require(fields(request)==setOf("action","organizationId","key","field","upload")+extra)
        val read=CompanySettingsDrafts.read(c,owner,menu,organization,source)
        if(action=="read") {
            val extraStamps=linkedMapOf<String,String>();val slot=if(request.has("archive")) {
                val id=request.getString("archive");require(hash.matches(id));val key=CompanySettingsDrafts.archiveKey(read.storage,id);val archive=LocalWork.editorSnapshot(c,key);extraStamps[key]=archive.stamp
                CompanySettingsDrafts.archived(read.data,id,read.data.getJSONObject("archives").getJSONObject(id),archive.value)
            } else requireNotNull(CompanySettingsDrafts.slot(read.data))
            require(bindings(slot).getJSONObject(field).getString("key")==upload && request.opt("part") is Int)
            val files=read(c,owner,menu,slot);val file=files.files.getValue(field);val part=request.getInt("part");val key=partKey(file.storage,part);val chunk=LocalWork.editorSnapshot(c,key)
            val bytes=bytes(file.manifest,part,chunk.value);require(CompanySettingsDrafts.stable(c,owner,menu,read,extraStamps+files.expected+mapOf(key to chunk.stamp)))
            return JSONObject().put("supported",true).put("organizationId",organization).put("key",source).put("field",field).put("upload",upload).put("part",part).put("data",Base64.encodeToString(bytes,Base64.NO_WRAP))
        }
        val old=CompanySettingsDrafts.slot(read.data);require(old?.has("submission")!=true) {"A queued settings image is immutable. Check the original settings receipt."}
        val files=old?.let {read(c,owner,menu,it)}?:Snapshots(JSONObject(),emptyMap())
        val shown=CompanySettingsDrafts.view(read.storage,read.data,read.proof.grant,CompanySettingsDrafts.evidence(read.data,read.queue,read.proof.grant),files.descriptors)
        require(shown.getBoolean("canSave") && read.proof.grant.target?.section=="branding") {"Review current branding permission before changing retained images."}
        if(action=="begin") {
            val target=CompanySettingsSources.selected(organization,request.getJSONObject("target"));require(target.id==source)
            val selection=JSONObject().put("key",upload).put("name",request.get("name")).put("mime",request.get("mime")).put("byteSize",request.get("byteSize")).put("sha256",request.get("sha256")).put("preparedHash",JSONObject.NULL)
            val storage=key(owner,menu,target,field,requireNotNull(upload));val before=LocalWork.editorSnapshot(c,storage);val manifest=document(owner,menu,target,field,selection,before.value)
            val indexKey=read.storage+":images";val recorded=LocalWork.editorSnapshot(c,indexKey);val imports=imports(recorded.value)
            val identity=LocalWork.digest(EditorRecovery.fingerprint(target.json())+"\u0000"+field+"\u0000"+EditorRecovery.fingerprint(selection))
            if(imports.has(upload))require(imports.getString(upload)==identity && before.value.length()>0) else require(imports.length()<256 && before.value.length()==0)
            val next=begin(read,target,request.getString("token"),request.getJSONObject("values"),field,manifest,files.descriptors);val queue=CompanySettingsDrafts.retain(read.queue,organization,source)
            val writes=linkedMapOf(read.storage to next);if(before.value.length()==0)writes[storage]=manifest;if(!imports.has(upload))writes[indexKey]=copy(imports).put(upload,identity);if(queue!==read.queue)writes[read.queueKey]=queue
            CompanySettingsDrafts.space(c,*writes.values.toTypedArray())
            require(LocalWork.editorTransaction(c,read.stamps+files.expected+mapOf(storage to before.stamp,indexKey to recorded.stamp),writes) {CompanySettingsDrafts.permitted(c,owner,menu,read)}) {"The image selection or section grant changed before import began. Earlier originals remain retained."}
            return CompanySettingsDrafts.answer(c,owner,menu,read,next,queue)
        }
        if(action in setOf("prepare","clear")) {
            val target=CompanySettingsSources.selected(organization,request.getJSONObject("target"));require(target.id==source)
            val verified=if(action=="prepare")read(c,owner,menu,requireNotNull(old),false) else files
            val extraStamps=linkedMapOf<String,String>();extraStamps.putAll(verified.expected)
            if(action=="prepare") {
                val file=verified.files.getValue(field);require(file.manifest.getBoolean("complete"))
                seal(file.manifest) {part->val key=partKey(file.storage,part);val chunk=LocalWork.editorSnapshot(c,key);extraStamps[key]=chunk.stamp;chunk.value}
            }
            val next=prepare(read,target,request.getString("token"),field,upload,request.getJSONObject("values"),verified.descriptors,action=="clear")
            CompanySettingsDrafts.space(c,next)
            require(LocalWork.editorTransaction(c,read.stamps+extraStamps,mapOf(read.storage to next)) {CompanySettingsDrafts.permitted(c,owner,menu,read)}) {"The retained original changed before image preparation was saved."}
            return CompanySettingsDrafts.answer(c,owner,menu,read,next)
        }
        val original=requireNotNull(old);require(bindings(original).getJSONObject(field).getString("key")==upload)
        val file=files.files.getValue(field)
        if(action=="part") {
            require(request.opt("part") is Int && request.opt("data") is String);val part=request.getInt("part");val raw=request.getString("data");require(raw.length<=((CHUNK+2)/3)*4)
            val bytes=Base64.decode(raw,Base64.NO_WRAP);require(Base64.encodeToString(bytes,Base64.NO_WRAP)==raw);val key=partKey(file.storage,part);val chunk=LocalWork.editorSnapshot(c,key);val next=append(file.manifest,part,bytes,chunk.value)
            val stamps=read.stamps+files.expected+mapOf(key to chunk.stamp)
            if(next.already)require(CompanySettingsDrafts.stable(c,owner,menu,read,files.expected+mapOf(key to chunk.stamp))) else {
                CompanySettingsDrafts.space(c,next.manifest,next.chunk)
                require(LocalWork.editorTransaction(c,stamps,mapOf(file.storage to next.manifest,key to next.chunk)) {CompanySettingsDrafts.permitted(c,owner,menu,read)}) {"The settings image changed before the chunk was committed. Earlier bytes remain retained."}
            }
            return JSONObject().put("supported",true).put("organizationId",organization).put("key",source).put("field",field).put("upload",upload).put("part",part).put("bytes",next.manifest.getInt("bytes")).put("complete",next.manifest.getBoolean("complete"))
        }
        require(action=="seal");val stamps=linkedMapOf<String,String>();stamps.putAll(files.expected)
        val next=seal(file.manifest) {part->val key=partKey(file.storage,part);val chunk=LocalWork.editorSnapshot(c,key);stamps[key]=chunk.stamp;chunk.value}
        CompanySettingsDrafts.space(c,next)
        require(LocalWork.editorTransaction(c,read.stamps+stamps,mapOf(file.storage to next)) {CompanySettingsDrafts.permitted(c,owner,menu,read)}) {"The image selection changed before verification completed. Original bytes remain retained."}
        return CompanySettingsDrafts.answer(c,owner,menu,read)
    }
}
