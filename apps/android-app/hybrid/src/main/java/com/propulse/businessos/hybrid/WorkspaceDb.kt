package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONObject
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.util.AtomicFile
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * v1 imports the existing Keystore envelopes without changing their AAD.
 * Only opaque SHA-256 keys and bounded ciphertext chunks reach SQLite.
 * Chunking keeps multi-megabyte histories below Android CursorWindow limits.
 */
internal class WorkspaceDb(c: Context, path: File = File(c.noBackupFilesDir, "business.sqlite")) :
    SQLiteOpenHelper(c.applicationContext, path.absolutePath, null, 2, { error("Workspace database corrupt") }) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""CREATE TABLE documents (
            bucket INTEGER NOT NULL, token TEXT NOT NULL, part INTEGER NOT NULL,
            payload BLOB NOT NULL, PRIMARY KEY(bucket, token, part)
        ) WITHOUT ROWID""")
        RecordStore.create(db)
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        check(oldVersion == 1 && newVersion == 2)
        RecordStore.create(db)
    }

    private fun bucket(id: String) = if (id == "queue") 1 else 0

    private fun load(db: SQLiteDatabase, id: String): ByteArray? {
        db.rawQuery("SELECT part,payload FROM documents WHERE bucket=? AND token=? ORDER BY part",
            arrayOf(bucket(id).toString(), LocalWork.digest(id))).use { rows ->
            if (!rows.moveToFirst()) return null
            val out = ByteArrayOutputStream()
            var part = 0
            do {
                check(rows.getInt(0) == part++)
                out.write(rows.getBlob(1))
            } while (rows.moveToNext())
            return out.toByteArray()
        }
    }

    private fun replace(id: String, data: ByteArray?, items: (SQLiteDatabase) -> Unit = { db ->
        db.delete("item_versions","family=? AND parent=?",arrayOf(bucket(id).toString(),LocalWork.digest(id)))
    }) {
        val db = writableDatabase
        val key = LocalWork.digest(id)
        db.beginTransaction()
        try {
            db.delete("documents", "bucket=? AND token=?", arrayOf(bucket(id).toString(), key))
            if (data != null) {
                require(data.isNotEmpty())
                db.compileStatement("INSERT INTO documents VALUES (?,?,?,?)").use { statement ->
                    statement.bindLong(1, bucket(id).toLong())
                    statement.bindString(2, key)
                    val chunk = 256 * 1024
                    for (offset in data.indices step chunk) {
                        statement.bindLong(3, (offset / chunk).toLong())
                        statement.bindBlob(4, data.copyOfRange(offset, minOf(offset + chunk, data.size)))
                        statement.execute()
                    }
                }
            }
            items(db)
            if (data != null) check(data.contentEquals(load(db,id)))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized fun read(id: String, legacy: AtomicFile, decrypt: (ByteArray) -> ByteArray): ByteArray? {
        load(readableDatabase, id)?.let { return decrypt(it) }
        if (!legacy.baseFile.exists() && !File(legacy.baseFile.path + ".bak").exists()) return null
        val encrypted = legacy.readFully()
        val plain = decrypt(encrypted)
        replace(id, encrypted)
        check(encrypted.contentEquals(load(readableDatabase, id)))
        legacy.delete()
        return plain
    }

    @Synchronized fun write(id: String, legacy: AtomicFile, data: ByteArray) {
        replace(id, data)
        // Only read() may retire an authenticated legacy import.
    }

    @Synchronized fun forget(id: String, legacy: AtomicFile) {
        legacy.delete()
        replace(id, null)
    }

    @Synchronized fun saveJson(id: String, legacy: AtomicFile, value: JSONObject,
                               seal: (String,ByteArray) -> ByteArray) {
        val (envelope, rows) = RecordStore.split(id,value)
        val bytes = seal(id,envelope.toString().toByteArray())
        replace(id,bytes) { db -> RecordStore.replace(db,bucket(id),id,rows,seal) }
    }

    @Synchronized fun readJson(id: String, legacy: AtomicFile, offset: Int, limit: Int,
                               open: (String,ByteArray) -> ByteArray): JSONObject {
        return decode(id,legacy,open) { envelope,load -> RecordStore.join(envelope,offset,limit,load) }
    }

    @Synchronized fun directory(id:String,legacy:AtomicFile,query:DirectoryQuery,open:(String,ByteArray)->ByteArray):JSONObject {
        require(id.startsWith("editor:") && id.contains(":module:"))
        return decode(id,legacy,open) { envelope,load -> RecordStore.join(envelope,0,Int.MAX_VALUE,load,query) }
    }

    @Synchronized fun header(id:String,legacy:AtomicFile,inventory:Boolean,
                             open:(String,ByteArray)->ByteArray):JSONObject {
        require(id.startsWith("editor:") && id.contains(":module:"))
        return decode(id,legacy,open) { envelope,load -> RecordStore.moduleHeader(envelope,inventory,load) }
    }

    @Synchronized fun workspaceGrant(legacy:AtomicFile,open:(String,ByteArray)->ByteArray):JSONObject =
        decode("snapshot",legacy,open) { envelope,load -> RecordStore.workspaceGrant(envelope,load) }

    // null asks the legacy reader to migrate an inline snapshot; false means a
    // newer local writer or changed authorization won and must not be replaced.
    @Synchronized fun applyModule(id:String,legacy:AtomicFile,expected:JSONObject,next:JSONObject,
                                  issued:Long,duration:Long,current:()->Boolean,
                                  open:(String,ByteArray)->ByteArray,seal:(String,ByteArray)->ByteArray):Boolean? {
        require(id.startsWith("editor:") && id.contains(":module:"))
        if(!current())return false
        val raw=read(id,legacy){open(id,it)}?:return null
        val envelope=JSONObject(String(raw,Charsets.UTF_8))
        val actual=RecordStore.moduleHeader(envelope,false){error("Unexpected row read")}
        for(key in listOf("version","mobileScope","module","verified")) {
            if(actual.opt(key)!=expected.opt(key))return false
        }
        val parent=LocalWork.digest(id)
        val plan=ModuleRecords.apply(id,envelope,next) { revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),parent,revision)).use {
                check(it.moveToFirst()) { "Offline record missing" }
                open("$id:item:$revision",it.getBlob(0))
            }
        }?:return null
        RecordStore.data(plan.envelope).put("verified",issued).put("leaseMs",duration)
        val sealed=seal(id,plan.envelope.toString().toByteArray())
        if(!current())return false
        replace(id,sealed) { db ->
            check(current()) { "Workspace access changed" }
            RecordStore.replace(db,bucket(id),id,plan.writes,seal,plan.retained)
            check(current()) { "Workspace access changed" }
        }
        return true
    }

    // Renew only the authenticated envelope. Never replace the indexed rows
    // with a partial projection, even when another refresh wins the race.
    @Synchronized fun renew(id:String,legacy:AtomicFile,expected:JSONObject,issued:Long,duration:Long,
                            open:(String,ByteArray)->ByteArray,seal:(String,ByteArray)->ByteArray) {
        require(id.startsWith("editor:") && id.contains(":module:"))
        val raw=read(id,legacy){open(id,it)} ?: return
        val envelope=JSONObject(String(raw,Charsets.UTF_8))
        val actual=RecordStore.moduleHeader(envelope,false){error("Unexpected row read")}
        for(key in listOf("version","mobileScope","module","verified")) {
            if(actual.get(key)!=expected.get(key))return
        }
        RecordStore.data(envelope).put("verified",issued).put("leaseMs",duration)
        replace(id,seal(id,envelope.toString().toByteArray())) { /* Retain all row versions. */ }
    }

    @Synchronized fun history(id:String,legacy:AtomicFile,before:String?,number:String?,
                              open:(String,ByteArray)->ByteArray):JSONObject {
        require(id.startsWith("history:") && id.endsWith(":")== (number!=null))
        return decode(id,legacy,open) { envelope,load -> RecordStore.history(envelope,before,number,40,load) }
    }

    private fun decode(id:String,legacy:AtomicFile,open:(String,ByteArray)->ByteArray,
                       select:(JSONObject,(String)->ByteArray)->JSONObject):JSONObject {
        val raw = read(id,legacy) { open(id,it) } ?: return JSONObject()
        val parent = LocalWork.digest(id)
        val family = bucket(id).toString()
        return select(JSONObject(String(raw,Charsets.UTF_8))) { revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(family,parent,revision)).use {
                check(it.moveToFirst()) { "Offline record missing" }
                open("$id:item:$revision",it.getBlob(0))
            }
        }
    }

    @Synchronized fun clear(queue: Boolean) {
        val db = writableDatabase
        val args = arrayOf(if (queue) "1" else "0")
        db.beginTransaction()
        try {
            db.delete("item_versions", "family=?", args)
            db.delete("documents", "bucket=?", args)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    companion object {
        private var instance: WorkspaceDb? = null
        @Synchronized fun open(c: Context) = instance ?: WorkspaceDb(c).also { instance = it }

        // Evictable website assets and large binary attachments retain separate file lifetimes.
        fun handles(id: String) = id == "snapshot" || id == "queue" || id == "edits" ||
            id.startsWith("history:") || (id.startsWith("editor:") && !id.contains(":file:"))
    }
}
