package com.propulse.businessos.hybrid

import android.Manifest
import android.content.ContentProviderOperation
import android.content.Context
import android.content.pm.PackageManager
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.ContactsContract.CommonDataKinds.StructuredName
import android.provider.ContactsContract.Data
import android.provider.ContactsContract.RawContacts
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** No photos, notes, emails, device IDs or other account fields leave the phone. */
internal object PhoneBook {
    const val REQUEST = 7521
    val permissions = arrayOf(Manifest.permission.READ_CONTACTS,Manifest.permission.WRITE_CONTACTS)
    private val worker = Executors.newSingleThreadExecutor()
    private val running = AtomicBoolean(false)
    private fun prefs(c:Context) = c.getSharedPreferences("phone_book",Context.MODE_PRIVATE)
    private fun key(owner:String) = LocalWork.digest("contacts:$owner")
    fun granted(c:Context) = permissions.all { c.checkSelfPermission(it)==PackageManager.PERMISSION_GRANTED }
    fun enabled(c:Context,owner:String) = owner.length==73 && prefs(c).getBoolean(key(owner),false)
    fun status(c:Context,owner:String) = if (!enabled(c,owner)) "Off" else if (!granted(c)) "Permission needed"
        else prefs(c).getString(key(owner)+"status","Waiting to sync").orEmpty()
    fun set(c:Context,owner:String,on:Boolean) {
        if (owner.length!=73 || owner!=ChatFiles.scope(c)) return
        prefs(c).edit().putBoolean(key(owner),on).remove(key(owner)+"hash").remove(key(owner)+"status").apply()
        if (on) refresh(c)
    }
    fun number(value:String):String? {
        val raw=value.trim()
        if (raw.contains(Regex("[^0-9+ ().-]"))) return null
        val digits=raw.filter { it in '0'..'9' }
        val full=when {
            raw.startsWith("+") -> digits
            digits.startsWith("00") -> digits.drop(2)
            digits.matches(Regex("0?[6-9][0-9]{9}")) -> "91"+digits.takeLast(10)
            else -> digits
        }
        return full.takeIf { it.matches(Regex("[1-9][0-9]{7,14}")) }
    }
    fun refresh(context:Context) {
        val app=context.applicationContext
        val owner=ChatFiles.scope(app)
        fun active() = enabled(app,owner) && PhoneSync.enabled(app,owner) && owner==ChatFiles.scope(app) && granted(app)
        if (!active() || !running.compareAndSet(false,true)) return
        worker.execute {
            val tag=key(owner)
            try {
                val resolver=app.contentResolver
                val rows=sortedMapOf<String,String>()
                val cursor=resolver.query(Phone.CONTENT_URI, arrayOf(Phone.NUMBER,Phone.DISPLAY_NAME,Phone.NORMALIZED_NUMBER),null,null,null)
                    ?: error("Contacts unavailable")
                cursor.use {
                    while (it.moveToNext()) {
                        val phone=number(it.getString(2).orEmpty()) ?: number(it.getString(0).orEmpty()) ?: continue
                        val name=it.getString(1).orEmpty().trim().take(120).ifBlank { "+$phone" }
                        rows[phone]=name
                    }
                }
                val api=NativeCallApi(app,"")
                val fingerprint=LocalWork.digest(rows.entries.joinToString("\n") { it.key + ":" + it.value })
                if (prefs(app).getString(tag+"hash","")!=fingerprint) {
                    for (batch in rows.entries.chunked(200)) {
                        if (!active()) return@execute
                        val items=JSONArray()
                        for ((phone,name) in batch) items.put(JSONObject().put("phone",phone).put("name",name))
                        check(api.contacts(JSONObject().put("items",items),owner).optBoolean("saved"))
                    }
                    if (active()) prefs(app).edit().putString(tag+"hash",fingerprint).apply()
                }
                var added=0
                var offset=0
                while (active()) {
                    val response=api.contacts(JSONObject().put("offset",offset),owner)
                    val customers=response.getJSONArray("customers")
                    for (i in 0 until customers.length()) {
                        val item=customers.getJSONObject(i)
                        val phone=number("+"+item.getString("phone")) ?: continue
                        val name=item.optString("name").trim().take(120)
                        if (rows.containsKey(phone) || name.isBlank() || number(name)==phone) continue
                        if (!active()) return@execute
                        val ops=arrayListOf(
                            ContentProviderOperation.newInsert(RawContacts.CONTENT_URI)
                                .withValue(RawContacts.ACCOUNT_TYPE,null).withValue(RawContacts.ACCOUNT_NAME,null).build(),
                            ContentProviderOperation.newInsert(Data.CONTENT_URI)
                                .withValueBackReference(Data.RAW_CONTACT_ID,0)
                                .withValue(Data.MIMETYPE,StructuredName.CONTENT_ITEM_TYPE)
                                .withValue(StructuredName.DISPLAY_NAME,name).build(),
                            ContentProviderOperation.newInsert(Data.CONTENT_URI)
                                .withValueBackReference(Data.RAW_CONTACT_ID,0)
                                .withValue(Data.MIMETYPE,Phone.CONTENT_ITEM_TYPE)
                                .withValue(Phone.TYPE,Phone.TYPE_MOBILE).withValue(Phone.NUMBER,"+$phone").build()
                        )
                        resolver.applyBatch(ContactsContract.AUTHORITY,ops)
                        rows[phone]=name
                        added++
                    }
                    if (!response.optBoolean("more")) break
                    offset+=200
                }
                if (active()) prefs(app).edit().putString(tag+"status","${rows.size} numbers · $added added to phone").apply()
            } catch (_:Exception) {
                if (active()) prefs(app).edit().putString(tag+"status","Sync interrupted. Will retry.").apply()
            } finally { running.set(false) }
        }
    }
}
