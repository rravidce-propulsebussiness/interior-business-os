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
    private val filename=sanitizeFilename(file.getString("name"))
    private val end="\r\n--$boundary--\r\n".toByteArray()

    init { require(size in 1..8*1024*1024) }

    private fun start(data:JSONObject):ByteArray {
        val kind=data.getString("kind")
        require(kind in setOf("site","project-stage-qc","project-curing") && data.toString().length<=256000)
        if(kind=="project-curing")require(data.getJSONObject("input").opt("operation")=="curing" &&
            NativeCallUiPolicy.validConnection(data.optString("submissionId")))
        if(kind=="project-stage-qc") {
            val input=data.getJSONObject("input");require(ProjectStageQcCommands.valid(input))
            val photo=input.getJSONObject("values").getJSONObject("photo")
            require(photo.getString("kind")=="upload" && photo.getString("filename")==filename && photo.getString("mime")==mime && photo.getInt("byteSize")==size)
        }
        return ("--$boundary\r\nContent-Disposition: form-data; name=\"envelope\"\r\n\r\n$data\r\n"+
            "--$boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"$filename\"\r\n"+
            "Content-Type: $mime\r\n\r\n").toByteArray()
    }

    fun length(data:JSONObject)=start(data).size+size+end.size

    fun write(data:JSONObject,stream:OutputStream,current:()->Boolean) {
        check(current())
        val digest=if(file.has("sha256"))java.security.MessageDigest.getInstance("SHA-256") else null
        stream.write(start(data))
        var remaining=size
        var i=0
        while(remaining>0){
            check(current())
            val bytes=part(i++)
            require(bytes.size==minOf(EditorFiles.CHUNK,remaining))
            check(current())
            digest?.update(bytes)
            if(remaining==bytes.size && digest!=null)
                require(digest.digest().joinToString(""){"%02x".format(it)}==file.getString("sha256"))
            stream.write(bytes)
            remaining-=bytes.size
        }
        check(current())
        stream.write(end)
    }

    companion object {
        /** JavaScript's non-Unicode character class replaces UTF-16 units.
         * Iterate Char here so a supplementary character has the same exact
         * multipart name as the retained shared upload descriptor. */
        fun sanitizeFilename(value:String):String {
            val base=value.substringAfterLast('/').substringAfterLast('\\')
            val safe=buildString {for(c in base)append(if(c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || c in "_. -")c else '_')}
            return safe.takeLast(150).ifBlank {"attachment"}
        }
        fun from(c:Context,key:String,row:JSONObject):SiteUpload? {
            val file=row.optJSONObject("file")?:return null
            require(row.getString("kind")=="site")
            val id=file.optString("key",row.getString("key"))
            require(UUID.fromString(id).toString()==id)
            return SiteUpload(file){i ->requireNotNull(LocalWork.bytes(c,"$key:file:$id:$i"))}
        }
    }
}
