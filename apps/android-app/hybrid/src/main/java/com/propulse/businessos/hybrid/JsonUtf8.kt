package com.propulse.businessos.hybrid

import org.json.JSONObject

/** JSON preserves unfinished UTF-16 input by escaping lone code units before
 * UTF-8 encoding. Valid Unicode, including paired emoji, stays byte-for-byte
 * unchanged. Parsing the stored JSON restores the original raw string. */
internal object JsonUtf8 {
    fun wellFormed(text:String):String {
        val out=StringBuilder(text.length)
        var i=0
        while(i<text.length) {
            val current=text[i]
            if(Character.isHighSurrogate(current) && i+1<text.length && Character.isLowSurrogate(text[i+1])) {
                out.append(current).append(text[i+1]);i+=2;continue
            }
            if(Character.isSurrogate(current))out.append("\\u").append(current.code.toString(16).padStart(4,'0')) else out.append(current)
            i++
        }
        return out.toString()
    }
    fun text(value:JSONObject)=wellFormed(value.toString())
    fun bytes(value:JSONObject)=text(value).toByteArray(Charsets.UTF_8)
    fun quote(value:String)=wellFormed(JSONObject.quote(value))
}
