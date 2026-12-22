package com.propulse.businessos.hybrid

import android.database.sqlite.SQLiteDatabase
import org.json.JSONArray
import org.json.JSONObject

/** The encrypted document authenticates row order and the content addresses.
 * A row copied across workspaces or inserted under a different version fails GCM.
 * Neither business keys nor user-visible properties are stored in plaintext. */
internal object RecordStore {
    private const val MARK = "business-records-v2"
    private const val MAX_ROW = 256 * 1024

    fun create(db: SQLiteDatabase) {
        db.execSQL("""CREATE TABLE item_versions(
            family INTEGER NOT NULL, parent TEXT NOT NULL, revision TEXT NOT NULL,
            payload BLOB NOT NULL, PRIMARY KEY(family,parent,revision)
        ) WITHOUT ROWID""")
    }

    fun split(id: String, value: JSONObject): Pair<JSONObject,Map<String,ByteArray>> {
        val doc = JSONObject(value.toString())
        val groups = JSONArray()
        val bodies = linkedMapOf<String,ByteArray>()
        fun visit(node: JSONObject, path: List<String>) {
            if (path.size > 5) return
            for (field in node.keys().asSequence().toList()) {
                val next = path + field
                node.optJSONObject(field)?.let { visit(it,next) }
                val list = node.optJSONArray(field) ?: continue
                if (list.length() == 0 || list.optJSONObject(0) == null) continue
                val values = (0 until list.length()).map { list.optJSONObject(it)?.toString() }
                if (values.any { it == null || it.toByteArray().size > MAX_ROW }) continue
                val order = JSONArray()
                for (raw in values) {
                    val row = requireNotNull(raw)
                    val revision = LocalWork.digest(id + "\u0000" + row)
                    bodies[revision] = row.toByteArray()
                    order.put(revision)
                }
                groups.put(JSONObject().put("path",JSONArray(next)).put("order",order))
                node.remove(field)
            }
        }
        visit(doc, emptyList())
        return JSONObject().put("format",MARK).put("data",doc).put("groups",groups) to bodies
    }

    fun join(envelope: JSONObject, offset: Int, limit: Int, load: (String) -> ByteArray): JSONObject {
        require(offset >= 0 && limit > 0)
        if (envelope.optString("format") != MARK) {
            if (limit != Int.MAX_VALUE || offset != 0) envelope.optJSONArray("rows")?.let { list ->
                val end = (list.length()-offset).coerceAtLeast(0)
                envelope.put("rows",JSONArray((maxOf(0,end-limit) until end).map { list.get(it) }))
            }
            return envelope
        }
        val doc = envelope.getJSONObject("data")
        val groups = envelope.getJSONArray("groups")
        for (i in 0 until groups.length()) {
            val group = groups.getJSONObject(i)
            val path = group.getJSONArray("path")
            var parent = doc
            for (j in 0 until path.length()-1) parent = parent.getJSONObject(path.getString(j))
            val name = path.getString(path.length()-1)
            val order = group.getJSONArray("order")
            val page = name == "rows" && path.length() == 1
            val end = if (page) maxOf(0,order.length()-offset) else order.length()
            val start = if (page) maxOf(0,end-limit) else 0
            val values = JSONArray()
            for (index in start until end) {
                val bytes = load(order.getString(index))
                values.put(JSONObject(String(bytes,Charsets.UTF_8)))
            }
            parent.put(name,values)
        }
        return doc
    }

    fun replace(db: SQLiteDatabase, family: Int, id: String, rows: Map<String,ByteArray>,
                seal: (String,ByteArray) -> ByteArray) {
        val key = LocalWork.digest(id)
        val args = arrayOf(family.toString(),key)
        val known = mutableSetOf<String>()
        db.rawQuery("SELECT revision FROM item_versions WHERE family=? AND parent=?",args).use {
            while (it.moveToNext()) known.add(it.getString(0))
        }
        db.compileStatement("INSERT INTO item_versions VALUES (?,?,?,?)").use { stmt ->
            for ((revision,body) in rows) {
                if (known.remove(revision)) continue
                stmt.bindLong(1,family.toLong())
                stmt.bindString(2,key)
                stmt.bindString(3,revision)
                stmt.bindBlob(4,seal("$id:item:$revision",body))
                stmt.executeInsert()
            }
        }
        for (obsolete in known)
            db.delete("item_versions","family=? AND parent=? AND revision=?",args + obsolete)
    }
}
