package com.propulse.businessos.hybrid

import android.content.Context
import android.util.Base64
import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

/** QC evidence has an independent encrypted lifetime. Generic editor upload
 * collection cannot retire a selected, submitted or archived QC photograph. */
internal object ProjectStageQcFiles {
    const val CHUNK=EditorFiles.CHUNK
    private val hash=Regex("[a-f0-9]{64}")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    private fun count(size:Int)=(size+CHUNK-1)/CHUNK
    fun digest(bytes:ByteArray)=MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {"%02x".format(it)}
    fun key(owner:String,menu:String,target:ProjectStageQcSources.Target,upload:String):String {
        require(owner.length==73 && ProjectStageQcSources.uuid(owner.substringBefore(':')) && ProjectStageQcSources.uuid(owner.substringAfter(':')) && hash.matches(menu) && ProjectStageQcSources.uuid(upload))
        ProjectStageQcSources.target(target.json())
        return "editor:$owner:$menu:project-stage-qc:${target.projectId}:${target.stageId}:${target.index}:photo:$upload"
    }
    fun partKey(key:String,part:Int):String {require(part in 0 until count(ProjectStageQcSources.MAX_PHOTO_BYTES));return "$key:part:$part"}
    fun document(owner:String,menu:String,target:ProjectStageQcSources.Target,upload:String,name:String,photo:JSONObject,stored:JSONObject):JSONObject {
        key(owner,menu,target,upload)
        require(name.length in 1..1024 && ProjectStageQcSources.unicode(name));ProjectStageQcSources.evidence(photo)
        require(photo.getString("kind")=="upload" && photo.getString("filename")==ProjectStageQcSources.uploadFilename(name))
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu).put("projectId",target.projectId)
            .put("sourceId",target.id).put("stageId",target.stageId).put("index",target.index).put("target",target.json()).put("upload",upload).put("name",name)
            .put("photo",copy(photo)).put("bytes",0).put("complete",false).put("parts",JSONArray())
        validate(stored)
        require(stored.getString("owner")==owner && stored.getString("menu")==menu && ProjectStageQcSources.target(stored.getJSONObject("target"))==target &&
            stored.getString("upload")==upload && stored.getString("name")==name && EditorRecovery.fingerprint(stored.getJSONObject("photo"))==EditorRecovery.fingerprint(photo)) {
            "This photo import belongs to a different original. Its saved bytes remain retained."
        }
        return copy(stored)
    }
    fun validate(value:JSONObject) {
        require(fields(value)==setOf("format","owner","menu","projectId","sourceId","stageId","index","target","upload","name","photo","bytes","complete","parts") && value.opt("format")==1)
        val target=ProjectStageQcSources.target(value.getJSONObject("target"));key(value.getString("owner"),value.getString("menu"),target,value.getString("upload"))
        require(value.getString("projectId")==target.projectId && value.getString("sourceId")==target.id && value.getString("stageId")==target.stageId &&
            ProjectStageQcSources.index(value.opt("index")) && value.getInt("index")==target.index)
        val name=value.getString("name");require(name.length in 1..1024 && ProjectStageQcSources.unicode(name))
        val photo=ProjectStageQcSources.evidence(value.getJSONObject("photo"));require(photo.getString("kind")=="upload" && photo.getString("filename")==ProjectStageQcSources.uploadFilename(name))
        val size=photo.getInt("byteSize");val parts=value.getJSONArray("parts")
        require(ProjectStageQcSources.version(value.opt("bytes"),size.toLong()) && value.opt("complete") is Boolean && parts.length()<=count(size))
        val bytes=value.getInt("bytes");require(bytes==minOf(parts.length()*CHUNK,size) && (!value.getBoolean("complete") || bytes==size))
        for(i in 0 until parts.length())require(parts.opt(i) is String && hash.matches(parts.getString(i)))
    }
    fun binding(manifest:JSONObject):JSONObject {
        validate(manifest);return JSONObject().put("key",manifest.getString("upload")).put("name",manifest.getString("name"))
    }
    fun descriptor(manifest:JSONObject):JSONObject {
        validate(manifest)
        return binding(manifest).put("photo",copy(manifest.getJSONObject("photo"))).put("bytes",manifest.getInt("bytes")).put("complete",manifest.getBoolean("complete"))
    }
    fun descriptorMatches(slot:JSONObject,value:JSONObject):Boolean=runCatching {
        require(fields(value)==setOf("key","name","photo","bytes","complete") && ProjectStageQcSources.uuid(value.optString("key")) &&
            value.opt("name") is String && value.getString("name").length in 1..1024 && ProjectStageQcSources.unicode(value.getString("name")))
        val photo=ProjectStageQcSources.evidence(value.getJSONObject("photo"));require(photo.getString("kind")=="upload" && photo.getString("filename")==ProjectStageQcSources.uploadFilename(value.getString("name")))
        val size=photo.getInt("byteSize");require(ProjectStageQcSources.version(value.opt("bytes"),size.toLong()) && value.opt("complete") is Boolean &&
            (value.getInt("bytes")==size || value.getInt("bytes")%CHUNK==0) && (!value.getBoolean("complete") || value.getInt("bytes")==size))
        val binding=slot.getJSONObject("attachment")
        fields(binding)==setOf("key","name") && binding.getString("key")==value.getString("key") && binding.getString("name")==value.getString("name") &&
            EditorRecovery.fingerprint(slot.getJSONObject("values").getJSONObject("photo"))==EditorRecovery.fingerprint(photo)
    }.getOrDefault(false)
    fun bound(manifest:JSONObject,target:ProjectStageQcSources.Target,slot:JSONObject):Boolean=runCatching {
        validate(manifest);val binding=slot.getJSONObject("attachment");val photo=slot.getJSONObject("values").getJSONObject("photo")
        fields(binding)==setOf("key","name") && binding.getString("key")==manifest.getString("upload") && binding.getString("name")==manifest.getString("name") &&
            ProjectStageQcSources.target(manifest.getJSONObject("target"))==target && ProjectStageQcSources.target(slot.getJSONObject("target"))==target &&
            EditorRecovery.fingerprint(photo)==EditorRecovery.fingerprint(manifest.getJSONObject("photo"))
    }.getOrDefault(false)
    private fun chunk(upload:String,part:Int,bytes:ByteArray)=JSONObject().put("format",1).put("upload",upload).put("part",part).put("sha256",digest(bytes))
        .put("data",Base64.encodeToString(bytes,Base64.NO_WRAP))
    fun bytes(manifest:JSONObject,part:Int,chunk:JSONObject):ByteArray {
        validate(manifest);val hashes=manifest.getJSONArray("parts");require(part in 0 until hashes.length())
        require(fields(chunk)==setOf("format","upload","part","sha256","data") && chunk.opt("format")==1 && chunk.optString("upload")==manifest.getString("upload") &&
            ProjectStageQcSources.version(chunk.opt("part"),42) && chunk.getInt("part")==part && chunk.optString("sha256")==hashes.getString(part) && chunk.opt("data") is String)
        val raw=chunk.getString("data");require(raw.length<=((CHUNK+2)/3)*4)
        val decoded=Base64.decode(raw,Base64.NO_WRAP)
        require(decoded.size==minOf(CHUNK,manifest.getJSONObject("photo").getInt("byteSize")-part*CHUNK) && Base64.encodeToString(decoded,Base64.NO_WRAP)==raw && digest(decoded)==hashes.getString(part))
        return decoded
    }
    data class Part(val manifest:JSONObject,val chunk:JSONObject,val already:Boolean=false)
    fun append(manifest:JSONObject,part:Int,bytes:ByteArray,stored:JSONObject?):Part {
        validate(manifest);val size=manifest.getJSONObject("photo").getInt("byteSize");val hashes=manifest.getJSONArray("parts")
        require(part in 0 until count(size) && bytes.size==minOf(CHUNK,size-part*CHUNK))
        if(part<hashes.length()) {
            val prior=requireNotNull(stored);require(this.bytes(manifest,part,prior).contentEquals(bytes));return Part(manifest,prior,true)
        }
        require(!manifest.getBoolean("complete") && part==hashes.length() && manifest.getInt("bytes")==part*CHUNK && (stored==null || stored.length()==0)) {
            "Photo import changed. The original committed chunks remain retained."
        }
        val next=copy(manifest);next.getJSONArray("parts").put(digest(bytes));next.put("bytes",manifest.getInt("bytes")+bytes.size);validate(next)
        return Part(next,chunk(manifest.getString("upload"),part,bytes))
    }
    fun seal(manifest:JSONObject,load:(Int)->JSONObject):JSONObject {
        validate(manifest);val size=manifest.getJSONObject("photo").getInt("byteSize");require(manifest.getInt("bytes")==size && manifest.getJSONArray("parts").length()==count(size))
        val digest=MessageDigest.getInstance("SHA-256")
        for(i in 0 until count(size))digest.update(bytes(manifest,i,load(i)))
        val actual=digest.digest().joinToString("") {"%02x".format(it)}
        require(actual==manifest.getJSONObject("photo").getString("sha256")) {"The complete photo did not match the selected original. No QC command was queued."}
        return copy(manifest).put("complete",true)
    }
    data class Snapshot(val manifest:JSONObject,val key:String,val stamp:String,val expected:Map<String,String>) {
        val descriptor get()=ProjectStageQcFiles.descriptor(manifest)
    }
    fun read(c:Context,owner:String,menu:String,slot:JSONObject,verifyBytes:Boolean=false):Snapshot? {
        val value=slot.getJSONObject("values");val selected=value.optJSONObject("photo")
        if(selected?.optString("kind")!="upload") {require(!slot.has("attachment"));return null}
        val target=ProjectStageQcSources.target(slot.getJSONObject("target"));val binding=slot.getJSONObject("attachment")
        val key=key(owner,menu,target,binding.getString("key"));val saved=LocalWork.editorSnapshot(c,key)
        val manifest=document(owner,menu,target,binding.getString("key"),binding.getString("name"),selected,saved.value)
        require(saved.stamp.isNotEmpty() && bound(manifest,target,slot))
        if(slot.has("submission"))require(EditorRecovery.fingerprint(descriptor(manifest))==EditorRecovery.fingerprint(slot.getJSONObject("submission").getJSONObject("attachment")))
        val expected=linkedMapOf(key to saved.stamp)
        if(verifyBytes) {
            require(manifest.getBoolean("complete"))
            seal(manifest) {i->val part=partKey(key,i);val before=LocalWork.editorSnapshot(c,part);expected[part]=before.stamp;before.value}
        }
        return Snapshot(manifest,key,saved.stamp,expected)
    }
    fun upload(c:Context,owner:String,menu:String,slot:JSONObject):SiteUpload {
        val snapshot=requireNotNull(read(c,owner,menu,slot,true));val file=snapshot.manifest.getJSONObject("photo")
        return SiteUpload(JSONObject().put("name",file.getString("filename")).put("type",file.getString("mime")).put("size",file.getInt("byteSize"))) {part->
            require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner) && LocalWork.editorSnapshot(c,snapshot.key).stamp==snapshot.stamp)
            bytes(snapshot.manifest,part,LocalWork.editorSnapshot(c,partKey(snapshot.key,part)).value)
        }
    }
    private fun imports(value:JSONObject):JSONObject {
        require(value.length()<=256 && value.keys().asSequence().all {ProjectStageQcSources.uuid(it) && hash.matches(value.optString(it))})
        return value
    }
    fun handle(c:Context,owner:String,menu:String,page:android.net.Uri,request:JSONObject):JSONObject {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu) && (page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true))
        val action=request.getString("action");val project=request.getString("projectId");val stage=request.getString("stageId");require(ProjectStageQcSources.index(request.opt("index")))
        val index=request.getInt("index");val upload=request.getString("upload");require(ProjectStageQcSources.uuid(upload))
        val extra=when(action) {
            "begin" -> setOf("target","token","name","values")
            "part" -> setOf("part","data")
            "seal" -> emptySet()
            "read" -> setOf("part")+if(request.has("archive"))setOf("archive") else emptySet()
            else -> error("Unknown QC photo action")
        }
        require(fields(request)==setOf("action","projectId","stageId","index","upload")+extra)
        val read=ProjectStageQcDrafts.read(c,owner,menu,project,stage,index)
        if(action=="read") {
            val extraStamps=linkedMapOf<String,String>()
            val slot=if(request.has("archive")) {
                val id=request.getString("archive");require(hash.matches(id));val archiveKey=ProjectStageQcDrafts.archiveKey(read.storage,id)
                val archive=LocalWork.editorSnapshot(c,archiveKey);extraStamps[archiveKey]=archive.stamp
                ProjectStageQcDrafts.archived(read.data,id,read.data.getJSONObject("archives").getJSONObject(id),archive.value)
            } else requireNotNull(ProjectStageQcDrafts.slot(read.data))
            require(slot.getJSONObject("attachment").getString("key")==upload && ProjectStageQcSources.version(request.opt("part"),42))
            val file=requireNotNull(read(c,owner,menu,slot));extraStamps.putAll(file.expected);val part=request.getInt("part")
            val partKey=partKey(file.key,part);val chunk=LocalWork.editorSnapshot(c,partKey);extraStamps[partKey]=chunk.stamp
            val bytes=bytes(file.manifest,part,chunk.value)
            require(ProjectStageQcDrafts.stable(c,owner,menu,read,extraStamps))
            return JSONObject().put("supported",true).put("projectId",project).put("stageId",stage).put("index",index).put("upload",upload)
                .put("part",part).put("data",Base64.encodeToString(bytes,Base64.NO_WRAP))
        }
        val old=ProjectStageQcDrafts.slot(read.data);require(old?.has("submission")!=true) {"A queued QC photograph is immutable. Check its original receipt."}
        val prior=old?.let {read(c,owner,menu,it)};val view=ProjectStageQcDrafts.answer(read,file=prior?.descriptor)
        require(view.getBoolean("canUpload")) {"The current field check or photo upload permission changed. Existing photographs remain retained."}
        if(action=="begin") {
            val target=ProjectStageQcSources.selected(project,request.getJSONObject("target"));require(target.stageId==stage && target.index==index)
            val values=request.getJSONObject("values");ProjectStageQcCommands.validateValues(values);val selected=values.getJSONObject("photo")
            val key=key(owner,menu,target,upload);val before=LocalWork.editorSnapshot(c,key)
            val manifest=document(owner,menu,target,upload,request.getString("name"),selected,before.value)
            val indexKey=read.storage+":photos";val recorded=LocalWork.editorSnapshot(c,indexKey);val imports=imports(recorded.value)
            val identity=LocalWork.digest(EditorRecovery.fingerprint(target.json())+"\u0000"+manifest.getString("name")+"\u0000"+EditorRecovery.fingerprint(selected))
            if(imports.has(upload))require(imports.getString(upload)==identity && before.value.length()>0)
            else require(imports.length()<256 && before.value.length()==0) {"Earlier photo imports are full or changed. No retained photograph was replaced."}
            val next=ProjectStageQcDrafts.beginAttachment(read.storage,target,read.data,read.proof.grant,ProjectStageQcDrafts.evidence(read.data,read.queue,read.proof.grant),
                request.getString("token"),values,manifest,prior?.descriptor)
            val saved=ProjectStageQcDrafts.retain(read.queue,project,stage,index)
            val writes=linkedMapOf(read.storage to next)
            if(before.value.length()==0)writes[key]=manifest
            if(!imports.has(upload))writes[indexKey]=copy(imports).put(upload,identity)
            if(saved!==read.queue)writes[read.queueKey]=saved
            ProjectStageQcDrafts.space(c,*writes.values.toTypedArray())
            require(LocalWork.editorTransaction(c,read.stamps+(prior?.expected?:emptyMap())+mapOf(key to before.stamp,indexKey to recorded.stamp),writes) {
                ProjectStageQcDrafts.permitted(c,owner,menu,read)
            }) {"The photo or QC draft changed before import began. Earlier bytes remain saved."}
            return ProjectStageQcDrafts.answer(read,next,saved,descriptor(manifest))
        }
        val original=requireNotNull(old);val file=requireNotNull(prior);require(original.getJSONObject("attachment").getString("key")==upload)
        if(action=="part") {
            require(ProjectStageQcSources.version(request.opt("part"),42) && request.opt("data") is String)
            val part=request.getInt("part");val raw=request.getString("data");require(raw.length<=((CHUNK+2)/3)*4)
            val bytes=Base64.decode(raw,Base64.NO_WRAP);require(Base64.encodeToString(bytes,Base64.NO_WRAP)==raw)
            val key=partKey(file.key,part);val chunk=LocalWork.editorSnapshot(c,key);val next=append(file.manifest,part,bytes,chunk.value)
            val stamps=read.stamps+file.expected+mapOf(key to chunk.stamp)
            if(next.already)require(ProjectStageQcDrafts.stable(c,owner,menu,read,file.expected+mapOf(key to chunk.stamp)))
            else {
                ProjectStageQcDrafts.space(c,next.manifest,next.chunk)
                require(LocalWork.editorTransaction(c,stamps,mapOf(file.key to next.manifest,key to next.chunk)) {ProjectStageQcDrafts.permitted(c,owner,menu,read)}) {
                    "The selected photo changed before this chunk was committed. Earlier chunks remain retained."
                }
            }
            return JSONObject().put("supported",true).put("projectId",project).put("stageId",stage).put("index",index).put("upload",upload).put("part",part)
                .put("bytes",next.manifest.getInt("bytes")).put("complete",next.manifest.getBoolean("complete"))
        }
        require(action=="seal");val expected=linkedMapOf<String,String>();expected.putAll(file.expected)
        val next=seal(file.manifest) {part->val key=partKey(file.key,part);val chunk=LocalWork.editorSnapshot(c,key);expected[key]=chunk.stamp;chunk.value}
        ProjectStageQcDrafts.space(c,next)
        require(LocalWork.editorTransaction(c,read.stamps+expected,mapOf(file.key to next)) {ProjectStageQcDrafts.permitted(c,owner,menu,read)}) {
            "The selected photo changed before verification completed. No finding was queued."
        }
        return ProjectStageQcDrafts.answer(read,file=descriptor(next))
    }
}
