package com.propulse.businessos.hybrid

import android.content.Context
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
    SQLiteOpenHelper(c.applicationContext, path.absolutePath, null, 1, { error("Workspace database corrupt") }) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""CREATE TABLE documents (
            bucket INTEGER NOT NULL, token TEXT NOT NULL, part INTEGER NOT NULL,
            payload BLOB NOT NULL, PRIMARY KEY(bucket, token, part)
        ) WITHOUT ROWID""")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        error("Missing workspace migration $oldVersion to $newVersion")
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

    private fun replace(id: String, data: ByteArray?) {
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
        legacy.delete()
    }

    @Synchronized fun forget(id: String, legacy: AtomicFile) {
        legacy.delete()
        replace(id, null)
    }

    @Synchronized fun clear(queue: Boolean) {
        writableDatabase.delete("documents", "bucket=?", arrayOf(if (queue) "1" else "0"))
    }

    companion object {
        private var instance: WorkspaceDb? = null
        @Synchronized fun open(c: Context) = instance ?: WorkspaceDb(c).also { instance = it }

        // Evictable website assets and large binary attachments retain separate file lifetimes.
        fun handles(id: String) = id == "snapshot" || id == "queue" || id == "edits" ||
            id.startsWith("history:") || (id.startsWith("editor:") && !id.contains(":file:"))
    }
}
