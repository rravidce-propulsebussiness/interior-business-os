package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONObject
import android.database.sqlite.SQLiteFullException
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
internal class WorkspaceDb(c: Context, path: File = File(c.noBackupFilesDir, "business.sqlite"),
                           private val availableBytes:()->Long = { path.parentFile?.usableSpace ?: 0L }) :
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

    private fun bucket(id: String) = if (id == "queue" || id.startsWith("reply-receipt:")) 1 else 0

    private fun load(db: SQLiteDatabase, id: String): ByteArray? {
        db.rawQuery("SELECT part,payload FROM documents WHERE bucket=? AND token=? ORDER BY part",
            arrayOf(bucket(id).toString(), LocalWork.digest(id))).use { rows ->
            if (!rows.moveToFirst()) return null
            // A committed deletion must outlive a crash before retiring the
            // legacy AtomicFile. The reserved part distinguishes this marker
            // from truncated ciphertext, which must still fail closed.
            if (rows.getInt(0) == -1) {
                check(rows.getBlob(1).isEmpty() && !rows.moveToNext())
                return byteArrayOf()
            }
            val out = ByteArrayOutputStream()
            var part = 0
            do {
                check(rows.getInt(0) == part++)
                val payload = rows.getBlob(1)
                check(payload.isNotEmpty())
                out.write(payload)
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
            } else {
                db.compileStatement("INSERT INTO documents VALUES (?,?,-1,?)").use { statement ->
                    statement.bindLong(1,bucket(id).toLong())
                    statement.bindString(2,key)
                    statement.bindBlob(3,byteArrayOf())
                    statement.execute()
                }
            }
            items(db)
            if (data != null) check(data.contentEquals(load(db,id)))
            else check(load(db,id)?.isEmpty()==true)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    data class EditorSnapshot(val value:JSONObject,val stamp:String)

    // Recovery reads may inspect a legacy generation without retiring its
    // original file. The ciphertext stamp also covers equal-version writers.
    private fun editorBytes(db:SQLiteDatabase,id:String,legacy:AtomicFile):ByteArray? =
        load(db,id) ?: LocalWork.readFile(legacy) { check(it.isNotEmpty());it }

    @Synchronized fun editorSnapshot(id:String,legacy:AtomicFile,open:(String,ByteArray)->ByteArray):EditorSnapshot {
        require(id.startsWith("editor:"))
        val bytes=editorBytes(readableDatabase,id,legacy)?:return EditorSnapshot(JSONObject(),"")
        if(bytes.isEmpty())return EditorSnapshot(JSONObject(),LocalWork.digest(bytes))
        val value=RecordStore.join(JSONObject(String(open(id,bytes),Charsets.UTF_8)),0,Int.MAX_VALUE,{ revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),LocalWork.digest(id),revision)).use {
                check(it.moveToFirst()) { "Offline record missing" }
                open("$id:item:$revision",it.getBlob(0))
            }
        })
        return EditorSnapshot(value,LocalWork.digest(bytes))
    }

    @Synchronized fun projectSchedule(id:String,legacy:AtomicFile,sourceId:String,body:Boolean,
                                      open:(String,ByteArray)->ByteArray):EditorSnapshot {
        require(id.startsWith("editor:") && ProjectWorkspaces.id(id.substringAfterLast(":module:"))!=null)
        val bytes=editorBytes(readableDatabase,id,legacy)?:return EditorSnapshot(JSONObject(),"")
        if(bytes.isEmpty())return EditorSnapshot(JSONObject(),LocalWork.digest(bytes))
        val value=RecordStore.projectSchedule(JSONObject(String(open(id,bytes),Charsets.UTF_8)),sourceId,body) {revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),LocalWork.digest(id),revision)).use {
                check(it.moveToFirst()) {"Offline planning source missing"}
                open("$id:item:$revision",it.getBlob(0))
            }
        }
        return EditorSnapshot(value,LocalWork.digest(bytes))
    }

    @Synchronized fun companySettings(id:String,legacy:AtomicFile,sourceId:String,body:Boolean,
                                      open:(String,ByteArray)->ByteArray):EditorSnapshot {
        require(id.startsWith("editor:") && id.substringAfterLast(":module:")=="settings")
        val bytes=editorBytes(readableDatabase,id,legacy)?:return EditorSnapshot(JSONObject(),"")
        if(bytes.isEmpty())return EditorSnapshot(JSONObject(),LocalWork.digest(bytes))
        val value=RecordStore.companySettings(JSONObject(String(open(id,bytes),Charsets.UTF_8)),sourceId,body) {revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),LocalWork.digest(id),revision)).use {
                check(it.moveToFirst()) {"Offline settings source missing"}
                open("$id:item:$revision",it.getBlob(0))
            }
        }
        return EditorSnapshot(value,LocalWork.digest(bytes))
    }
    @Synchronized fun operationRequest(id:String,legacy:AtomicFile,sourceId:String?,body:Boolean,
                                      open:(String,ByteArray)->ByteArray):EditorSnapshot {
        require(id.startsWith("editor:") && OperationRequestWorkspaces.id(id.substringAfterLast(":module:"))!=null)
        val bytes=editorBytes(readableDatabase,id,legacy)?:return EditorSnapshot(JSONObject(),"")
        if(bytes.isEmpty())return EditorSnapshot(JSONObject(),LocalWork.digest(bytes))
        val value=RecordStore.operationRequest(JSONObject(String(open(id,bytes),Charsets.UTF_8)),sourceId,body) {revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),LocalWork.digest(id),revision)).use {
                check(it.moveToFirst()) {"Offline material request source missing"}
                open("$id:item:$revision",it.getBlob(0))
            }
        }
        return EditorSnapshot(value,LocalWork.digest(bytes))
    }
    @Synchronized fun operationWorkOrder(id:String,legacy:AtomicFile,sourceId:String?,body:Boolean,
                                      open:(String,ByteArray)->ByteArray):EditorSnapshot {
        require(id.startsWith("editor:") && OperationWorkOrderWorkspaces.id(id.substringAfterLast(":module:"))!=null)
        val bytes=editorBytes(readableDatabase,id,legacy)?:return EditorSnapshot(JSONObject(),"")
        if(bytes.isEmpty())return EditorSnapshot(JSONObject(),LocalWork.digest(bytes))
        val value=RecordStore.operationWorkOrder(JSONObject(String(open(id,bytes),Charsets.UTF_8)),sourceId,body) {revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),LocalWork.digest(id),revision)).use {
                check(it.moveToFirst()) {"Offline material request source missing"}
                open("$id:item:$revision",it.getBlob(0))
            }
        }
        return EditorSnapshot(value,LocalWork.digest(bytes))
    }

    @Synchronized fun operationInspection(id:String,legacy:AtomicFile,sourceId:String,values:JSONObject?,
                                      open:(String,ByteArray)->ByteArray):EditorSnapshot {
        require(id.startsWith("editor:") && OperationInspectionWorkspaces.id(id.substringAfterLast(":module:"))!=null)
        val bytes=editorBytes(readableDatabase,id,legacy)?:return EditorSnapshot(JSONObject(),"")
        if(bytes.isEmpty())return EditorSnapshot(JSONObject(),LocalWork.digest(bytes))
        val value=RecordStore.operationInspection(JSONObject(String(open(id,bytes),Charsets.UTF_8)),sourceId,values) {revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),LocalWork.digest(id),revision)).use {
                check(it.moveToFirst()) {"Offline inspection source missing"}
                open("$id:item:$revision",it.getBlob(0))
            }
        }
        return EditorSnapshot(value,LocalWork.digest(bytes))
    }
    @Synchronized fun operationSnag(id:String,legacy:AtomicFile,sourceId:String,values:JSONObject?,
                                      open:(String,ByteArray)->ByteArray):EditorSnapshot {
        require(id.startsWith("editor:") && OperationSnagWorkspaces.id(id.substringAfterLast(":module:"))!=null)
        val bytes=editorBytes(readableDatabase,id,legacy)?:return EditorSnapshot(JSONObject(),"")
        if(bytes.isEmpty())return EditorSnapshot(JSONObject(),LocalWork.digest(bytes))
        val value=RecordStore.operationSnag(JSONObject(String(open(id,bytes),Charsets.UTF_8)),sourceId,values) {revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),LocalWork.digest(id),revision)).use {
                check(it.moveToFirst()) {"Offline snag source missing"}
                open("$id:item:$revision",it.getBlob(0))
            }
        }
        return EditorSnapshot(value,LocalWork.digest(bytes))
    }
    @Synchronized fun operationStock(id:String,legacy:AtomicFile,sourceId:String,values:JSONObject?,
                                    open:(String,ByteArray)->ByteArray):EditorSnapshot {
        require(OperationStockIndex.applies(id))
        val bytes=editorBytes(readableDatabase,id,legacy)?:return EditorSnapshot(JSONObject(),"")
        if(bytes.isEmpty())return EditorSnapshot(JSONObject(),LocalWork.digest(bytes))
        val value=RecordStore.operationStock(JSONObject(String(open(id,bytes),Charsets.UTF_8)),sourceId,values) {revision->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),LocalWork.digest(id),revision)).use {
                check(it.moveToFirst()) {"Offline stock source missing"}
                open("$id:item:$revision",it.getBlob(0))
            }
        }
        return EditorSnapshot(value,LocalWork.digest(bytes))
    }
    @Synchronized fun operationStructure(id:String,legacy:AtomicFile,sourceId:String?,body:Boolean,
                                      open:(String,ByteArray)->ByteArray):EditorSnapshot {
        require(id.startsWith("editor:") && OperationStructureWorkspaces.id(id.substringAfterLast(":module:"))!=null)
        val bytes=editorBytes(readableDatabase,id,legacy)?:return EditorSnapshot(JSONObject(),"")
        if(bytes.isEmpty())return EditorSnapshot(JSONObject(),LocalWork.digest(bytes))
        val value=RecordStore.operationStructure(JSONObject(String(open(id,bytes),Charsets.UTF_8)),sourceId,body) {revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),LocalWork.digest(id),revision)).use {
                check(it.moveToFirst()) {"Offline structure source missing"}
                open("$id:item:$revision",it.getBlob(0))
            }
        }
        return EditorSnapshot(value,LocalWork.digest(bytes))
    }
    @Synchronized fun operationPlan(id:String,legacy:AtomicFile,sourceId:String?,body:Boolean,
                                      open:(String,ByteArray)->ByteArray):EditorSnapshot {
        require(id.startsWith("editor:") && OperationPlanWorkspaces.id(id.substringAfterLast(":module:"))!=null)
        val bytes=editorBytes(readableDatabase,id,legacy)?:return EditorSnapshot(JSONObject(),"")
        if(bytes.isEmpty())return EditorSnapshot(JSONObject(),LocalWork.digest(bytes))
        val value=RecordStore.operationPlan(JSONObject(String(open(id,bytes),Charsets.UTF_8)),sourceId,body) {revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),LocalWork.digest(id),revision)).use {
                check(it.moveToFirst()) {"Offline plan source missing"}
                open("$id:item:$revision",it.getBlob(0))
            }
        }
        return EditorSnapshot(value,LocalWork.digest(bytes))
    }
    @Synchronized fun operationHandover(id:String,legacy:AtomicFile,sourceId:String?,body:Boolean,
                                      open:(String,ByteArray)->ByteArray):EditorSnapshot {
        require(id.startsWith("editor:") && OperationHandoverWorkspaces.id(id.substringAfterLast(":module:"))!=null)
        val bytes=editorBytes(readableDatabase,id,legacy)?:return EditorSnapshot(JSONObject(),"")
        if(bytes.isEmpty())return EditorSnapshot(JSONObject(),LocalWork.digest(bytes))
        val value=RecordStore.operationHandover(JSONObject(String(open(id,bytes),Charsets.UTF_8)),sourceId,body) {revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),LocalWork.digest(id),revision)).use {
                check(it.moveToFirst()) {"Offline handover source missing"}
                open("$id:item:$revision",it.getBlob(0))
            }
        }
        return EditorSnapshot(value,LocalWork.digest(bytes))
    }

    // Receipt inspection binds current read authorization to the same
    // ciphertext snapshot without opening any unrelated business rows.
    @Synchronized fun moduleSnapshot(id:String,legacy:AtomicFile,open:(String,ByteArray)->ByteArray):EditorSnapshot {
        require(id.startsWith("editor:") && id.contains(":module:"))
        val bytes=editorBytes(readableDatabase,id,legacy)?:return EditorSnapshot(JSONObject(),"")
        if(bytes.isEmpty())return EditorSnapshot(JSONObject(),LocalWork.digest(bytes))
        val value=RecordStore.moduleHeader(JSONObject(String(open(id,bytes),Charsets.UTF_8)),false) {
            error("A current indexed module header is required")
        }
        return EditorSnapshot(value,LocalWork.digest(bytes))
    }

    // Queue, source retirement, immutable archive, uploads and owner ledger
    // become visible together. Attachment bytes are verified before this call.
    @Synchronized fun editorTransaction(expected:Map<String,String>,values:Map<String,JSONObject>,
                                         legacy:(String)->AtomicFile,current:()->Boolean,
                                         seal:(String,ByteArray)->ByteArray):Boolean {
        require(values.isNotEmpty() && values.keys.all { it.startsWith("editor:") && it in expected })
        val parts=values.keys.first().split(':')
        require(parts.size>=4 && NativeCallUiPolicy.validConnection(parts[1]) && NativeCallUiPolicy.validConnection(parts[2]))
        val owner=parts.take(3).joinToString(":")+":"
        require(expected.keys.all {it.startsWith(owner)})
        val db=writableDatabase
        db.beginTransaction()
        try {
            if(!current())return false
            for((id,stamp) in expected) {
                require(id.startsWith("editor:"))
                if(editorBytes(db,id,legacy(id))?.let(LocalWork::digest).orEmpty()!=stamp)return false
            }
            for((id,value) in values) {
                val (envelope,rows)=RecordStore.split(id,value)
                val bytes=seal(id,JsonUtf8.bytes(envelope))
                val key=LocalWork.digest(id)
                db.delete("documents","bucket=? AND token=?",arrayOf(bucket(id).toString(),key))
                db.compileStatement("INSERT INTO documents VALUES (?,?,?,?)").use { statement ->
                    statement.bindLong(1,bucket(id).toLong())
                    statement.bindString(2,key)
                    for(offset in bytes.indices step 256*1024) {
                        statement.bindLong(3,(offset/(256*1024)).toLong())
                        statement.bindBlob(4,bytes.copyOfRange(offset,minOf(offset+256*1024,bytes.size)))
                        statement.execute()
                    }
                }
                RecordStore.replace(db,bucket(id),id,rows,seal)
                check(bytes.contentEquals(load(db,id)))
            }
            check(current()) { "Workspace access changed" }
            db.setTransactionSuccessful()
            return true
        } finally { db.endTransaction() }
    }

    @Synchronized fun read(id: String, legacy: AtomicFile, decrypt: (ByteArray) -> ByteArray): ByteArray? {
        load(readableDatabase, id)?.let { return if(it.isEmpty())null else decrypt(it) }
        if (!legacy.baseFile.exists() && !File(legacy.baseFile.path + ".bak").exists()) return null
        val encrypted = legacy.readFully()
        val plain = decrypt(encrypted)
        // This is an authenticated legacy read, not a new mutation. Leave
        // room for the rollback journal and pending edits. Retry migration
        // on a later read. Never fall back after a SQLite read/auth failure.
        if(availableBytes()<2L*encrypted.size+8L*1024*1024)return plain
        try {
            replace(id, encrypted)
        } catch(_:SQLiteFullException) {
            return plain
        }
        check(encrypted.contentEquals(load(readableDatabase, id)))
        legacy.delete()
        return plain
    }

    @Synchronized fun write(id: String, legacy: AtomicFile, data: ByteArray) {
        replace(id, data)
        // Only read() may retire an authenticated legacy import.
    }

    @Synchronized fun forget(id: String, legacy: AtomicFile) {
        // Commit the tombstone first. A failed transaction leaves both copies
        // intact; a crash or failed file removal cannot reimport retired data.
        replace(id, null)
        legacy.delete()
    }

    // Reuse the queue bucket and indexed document key. No schema downgrade
    // or full receipt scan is needed when reopening the outbox.
    @Synchronized fun acceptedReply(row:JSONObject,open:(String,ByteArray)->ByteArray):Boolean {
        val key=PhoneOutbox.receiptKey(row)
        val bytes=load(readableDatabase,key) ?: return false
        require(open(key,bytes).contentEquals(PhoneOutbox.fingerprint(row))) { "Reply operation changed" }
        return true
    }

    // Called only on queueIO with the latest queue after a positive server response.
    // A failure rolls back both the queue removal and the receipt. The persisted
    // check marker then requires review instead of allowing an automatic resend.
    @Synchronized fun acknowledgeReply(rows:org.json.JSONArray,index:Int,sent:JSONObject,
                                        seal:(String,ByteArray)->ByteArray) {
        val entry=rows.getJSONObject(index)
        val key=PhoneOutbox.receiptKey(entry)
        require(entry.optBoolean("check") && key==PhoneOutbox.receiptKey(sent) &&
            PhoneOutbox.fingerprint(entry).contentEquals(PhoneOutbox.fingerprint(sent)))
        val receipt=seal(key,PhoneOutbox.fingerprint(entry))
        require(receipt.isNotEmpty())
        val remaining=org.json.JSONArray()
        for(i in 0 until rows.length())if(i!=index)remaining.put(rows.getJSONObject(i))
        val (envelope,records)=RecordStore.split("queue",JSONObject().put("rows",remaining))
        replace("queue",seal("queue",JsonUtf8.bytes(envelope))) { db ->
            RecordStore.replace(db,bucket("queue"),"queue",records,seal)
            db.compileStatement("INSERT INTO documents(bucket,token,part,payload) VALUES (?,?,0,?)").use {
                it.bindLong(1,bucket(key).toLong())
                it.bindString(2,LocalWork.digest(key))
                it.bindBlob(3,receipt)
                it.execute()
            }
            check(receipt.contentEquals(load(db,key)))
        }
    }

    @Synchronized fun saveJson(id: String, legacy: AtomicFile, value: JSONObject,
                               seal: (String,ByteArray) -> ByteArray) {
        val (envelope, rows) = RecordStore.split(id,value)
        val bytes = seal(id,JsonUtf8.bytes(envelope))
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
        if(!ModuleFeed.same(expected,actual))return false
        val parent=LocalWork.digest(id)
        val plan=ModuleRecords.apply(id,envelope,next) { revision ->
            readableDatabase.rawQuery("SELECT payload FROM item_versions WHERE family=? AND parent=? AND revision=?",
                arrayOf(bucket(id).toString(),parent,revision)).use {
                check(it.moveToFirst()) { "Offline record missing" }
                open("$id:item:$revision",it.getBlob(0))
            }
        }?:return null
        RecordStore.data(plan.envelope).put("verified",issued).put("leaseMs",duration)
        val sealed=seal(id,JsonUtf8.bytes(plan.envelope))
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
                            open:(String,ByteArray)->ByteArray,seal:(String,ByteArray)->ByteArray,
                            response:JSONObject?=null,current:()->Boolean={true}):Boolean {
        require(id.startsWith("editor:") && id.contains(":module:"))
        if(!current())return false
        val raw=read(id,legacy){open(id,it)} ?: return false
        val envelope=JSONObject(String(raw,Charsets.UTF_8))
        val actual=RecordStore.moduleHeader(envelope,false){error("Unexpected row read")}
        if(!ModuleFeed.same(expected,actual))return false
        val data=RecordStore.data(envelope).put("verified",issued).put("leaseMs",duration)
        if(response!=null)ModuleFeed.acceptCheckpoint(data,response)
        val sealed=seal(id,JsonUtf8.bytes(envelope))
        if(!current())return false
        replace(id,sealed) { check(current()) {"Workspace access changed"} /* Retain all indexed rows. */ }
        return true
    }

    /** Bootstrap, explicit reset and legacy inline fallback use the same CAS
     * boundary as record deltas; the checkpoint never commits independently. */
    @Synchronized fun saveModule(id:String,legacy:AtomicFile,expected:JSONObject,value:JSONObject,issued:Long,duration:Long,current:()->Boolean,
                                 open:(String,ByteArray)->ByteArray,seal:(String,ByteArray)->ByteArray):Boolean {
        require(id.startsWith("editor:") && id.contains(":module:"))
        if(!current())return false
        val actual=header(id,legacy,false,open)
        if(!ModuleFeed.same(expected,actual))return false
        val next=JSONObject(value.toString()).put("verified",issued).put("leaseMs",duration)
        val (envelope,rows)=RecordStore.split(id,next)
        val sealed=seal(id,JsonUtf8.bytes(envelope))
        if(!current())return false
        replace(id,sealed) {db->
            check(current()) {"Workspace access changed"}
            RecordStore.replace(db,bucket(id),id,rows,seal)
            check(current()) {"Workspace access changed"}
        }
        return true
    }

    /** Only the exact previously stored projection may be retired by a late
     * feed response. The SQLite tombstone precedes legacy-file removal. */
    @Synchronized fun retireModule(id:String,legacy:AtomicFile,expected:JSONObject,current:()->Boolean,
                                   open:(String,ByteArray)->ByteArray):Boolean {
        require(id.startsWith("editor:") && id.contains(":module:"))
        if(!current() || !ModuleFeed.same(expected,header(id,legacy,false,open)))return false
        replace(id,null) {db->
            check(current()) {"Workspace access changed"}
            db.delete("item_versions","family=? AND parent=?",arrayOf(bucket(id).toString(),LocalWork.digest(id)))
            check(current()) {"Workspace access changed"}
        }
        legacy.delete()
        return true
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
