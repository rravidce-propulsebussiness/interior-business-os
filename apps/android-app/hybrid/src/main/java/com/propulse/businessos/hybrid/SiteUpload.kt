package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONObject
import java.io.OutputStream
import java.util.UUID

/** Send authenticated editor chunks to the existing scoped editor endpoint.
 * No plaintext is written to disk or shared with external applications. */
internal class SiteUpload(private val file:JSONObject, private val part:(Int)->ByteArray) {
    private val boundary="BusinessOS-"+UUID.randomUUID()
    val type="multipart/form-data; boundary=$boundary"
    private val size=file.getInt("size")
    private val mime=file.optString("type").takeIf { it.matches(Regex("[a-zA-Z0-9.+-]{1,50}/[a-zA-Z0-9.+-]{1,90}")) } ?: "application/octet-stream"
    private val filename=file.getString("name").substringAfterLast('/').substringAfterLast('\\')
        .replace(Regex("[^A-Za-z0-9_. -]"),"_").takeLast(150).ifBlank { "attachment" }
    private val end="\r\n--$boundary--\r\n".toByteArray()

    init { require(size in 1..8*1024*1024) }

    private fun start(data:JSONObject):ByteArray {
        require(data.getString("kind")=="site" && data.toString().length<=256000)
        return ("--$boundary\r\nContent-Disposition: form-data; name=\"envelope\"\r\n\r\n$data\r\n"+
            "--$boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"$filename\"\r\n"+
            "Content-Type: $mime\r\n\r\n").toByteArray()
    }

    fun length(data:JSONObject)=start(data).size+size+end.size

    fun write(data:JSONObject,stream:OutputStream,current:()->Boolean) {
        check(current())
        stream.write(start(data))
        var remaining=size
        var i=0
        while(remaining>0){
            check(current())
            val bytes=part(i++)
            require(bytes.size==minOf(EditorFiles.CHUNK,remaining))
            stream.write(bytes)
            remaining-=bytes.size
        }
        check(current())
        stream.write(end)
    }

    companion object {
        fun from(c:Context,key:String,row:JSONObject):SiteUpload? {
            val file=row.optJSONObject("file")?:return null
            require(row.getString("kind")=="site")
            val id=file.optString("key",row.getString("key"))
            require(UUID.fromString(id).toString()==id)
            return SiteUpload(file){i ->requireNotNull(LocalWork.bytes(c,"$key:file:$id:$i"))}
        }
    }
}
