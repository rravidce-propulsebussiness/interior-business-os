package com.propulse.businessos.hybrid

import android.content.Context
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject

/** Called only on LocalWork.io, after EditorStore verifies the owner.
 * Keep large attachments out of the JSON index and the evictable media cache. */
internal object EditorFiles {
    const val CHUNK=192*1024
    private const val MAX=16*1024*1024
    private val uuid=Regex("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")
    private fun parts(size:Int)=(size+CHUNK-1)/CHUNK
    private fun remove(c:Context,key:String,id:String,count:Int){
        for(i in 0 until count)LocalWork.forget(c,"$key:file:$id:$i")
    }
    private fun ids(rows:JSONArray?)=buildSet {
        if(rows!=null)for(i in 0 until rows.length()){
            val row=rows.getJSONObject(i)
            if(row.has("file"))add(row.getJSONObject("file").optString("key",row.getString("key")))
        }
    }
    fun handle(c:Context,key:String,stored:JSONObject,r:JSONObject,result:JSONObject,authorized:()->Boolean){
        require(authorized())
        val id=r.getString("part")
        val i=r.getInt("index")
        require(uuid.matches(id) && i in 0 until parts(MAX))
        val name="$key:file:$id:$i"
        val attached=id in ids(stored.optJSONArray("rows"))
        if(!r.has("data")){
            require(attached)
            val data=requireNotNull(LocalWork.bytes(c,name))
            require(authorized())
            result.put("data",Base64.encodeToString(data,Base64.NO_WRAP))
            return
        }
        require(!attached)
        val index=LocalWork.read(c,"$key:uploads")
        val data=Base64.decode(r.getString("data"),Base64.NO_WRAP)
        require(data.size in 1..CHUNK)
        val prior=index.optJSONObject(id)
        val size=prior?.optInt("size")?:0
        // A lost bridge reply can replay the same immutable chunk. Never
        // accept different bytes for a committed offset.
        if(size>i*CHUNK){
            require(data.size==minOf(CHUNK,size-i*CHUNK))
            require(LocalWork.bytes(c,name)?.contentEquals(data)==true)
            require(authorized())
            result.put("written",true).put("stagedBytes",size)
            return
        }
        require(size==i*CHUNK && size+data.size<=MAX)
        require(index.length()<256 || prior!=null)
        val total=index.keys().asSequence().sumOf { index.getJSONObject(it).getInt("size") }
        require(total+data.size<=256*1024*1024 && c.noBackupFilesDir.usableSpace>32*1024*1024)
        index.put(id,JSONObject().put("size",size+data.size).put("time",System.currentTimeMillis()))
        require(authorized())
        LocalWork.saveBytes(c,name,data)
        require(LocalWork.bytes(c,name)?.contentEquals(data)==true)
        require(authorized())
        LocalWork.save(c,"$key:uploads",index)
        result.put("written",true)
    }
    fun verify(size:Int,expected:String,read:(Int)->ByteArray) {
        require(size in 1..MAX && expected.matches(Regex("[0-9a-f]{64}")))
        val digest=java.security.MessageDigest.getInstance("SHA-256")
        for(i in 0 until parts(size)){
            val bytes=read(i)
            require(bytes.size==minOf(CHUNK,size-i*CHUNK))
            digest.update(bytes)
        }
        require(digest.digest().joinToString(""){"%02x".format(it)}==expected) {
            "Attachment verification failed. The saved bytes were retained."
        }
    }

    fun validate(c:Context,key:String,rows:JSONArray,prior:JSONArray=JSONArray(),allowed:(JSONObject)->Boolean={false}){
        val existing=ids(prior)
        val visible=mutableSetOf<String>()
        val known=mutableMapOf<String,String>()
        for(i in 0 until prior.length()){
            val row=prior.getJSONObject(i)
            val file=row.optJSONObject("file")?:continue
            if(allowed(row)){
                visible.add(file.optString("key",row.getString("key")))
                known[row.getString("key")]=file.toString()
            }
        }
        val index=LocalWork.read(c,"$key:uploads")
        for(i in 0 until rows.length()){
            val row=rows.getJSONObject(i)
            val file=row.optJSONObject("file")?:continue
            val id=file.optString("key",row.getString("key"))
            val size=file.getInt("size")
            require(uuid.matches(id) && size in 1..MAX && index.getJSONObject(id).getInt("size")==size)
            require(id !in existing || id in visible)
            if(file.has("sha256") && known[row.getString("key")]!=file.toString()){
                verify(size,file.getString("sha256")) { part ->
                    requireNotNull(LocalWork.bytes(c,"$key:file:$id:$part"))
                }
            } else require((0 until parts(size)).all{LocalWork.exists(c,"$key:file:$id:$it")})
        }
    }
    fun collect(c:Context,key:String,old:JSONArray?,rows:JSONArray){
        val index=LocalWork.read(c,"$key:uploads")
        if(collect(index,old,rows){id,count->remove(c,key,id,count)})LocalWork.save(c,"$key:uploads",index)
    }
    fun collect(index:JSONObject,old:JSONArray?,rows:JSONArray,remove:(String,Int)->Unit):Boolean {
        val retained=ids(rows)
        val removed=ids(old)-retained
        var changed=false
        for(id in index.keys().asSequence().toList()){
            val meta=index.getJSONObject(id)
            // An unreferenced upload may have been interrupted before its row
            // commit. Age is not evidence of a cloud copy or user dismissal.
            // Only an acknowledged sync or an explicit row removal retires it.
            if(id in removed){
                remove(id,parts(meta.getInt("size")))
                index.remove(id)
                changed=true
            }
        }
        return changed
    }
}
