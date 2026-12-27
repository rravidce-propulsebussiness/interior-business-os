package com.propulse.businessos.hybrid

import org.json.JSONObject
import org.json.JSONArray

internal object ModuleChanges {
    private val revision = Regex("[0-9a-f]{64}")

    fun inventory(prior:JSONObject):JSONObject {
        val known = JSONArray()
        val batches = prior.optJSONArray("batches") ?: JSONArray()
        for (i in 0 until batches.length()) {
            val order = batches.getJSONObject(i).getJSONArray("order")
            for (j in 0 until order.length()) {
                if (known.length() >= 12000) break
                known.put(order.getString(j))
            }
        }
        return JSONObject().put("versions",known)
    }

    // An equal block is an ordered sequence of 64 scoped revision hashes.
    // Mixed blocks preserve original indices for the existing deletion checks.
    fun compact(full:JSONObject,probe:JSONObject?):JSONObject {
        val hashes=probe?.optJSONArray("blocks")?:return full
        val target=probe.getString("version")
        require(revision.matches(target) && hashes.length()<=188)
        val versions=full.getJSONArray("versions")
        val blocks=JSONArray()
        var saved=0
        for(i in 0 until versions.length() step 64){
            val keys=(i until minOf(i+64,versions.length())).map { versions.getString(it) }
            val digest=LocalWork.digest(keys.joinToString(""))
            if(keys.size>1 && digest==hashes.optString(i/64)){
                saved+=keys.size-1
                blocks.put(digest)
            } else blocks.put(JSONArray(keys))
        }
        return if(saved<4)full else JSONObject().put("target",target).put("blocks",blocks)
    }

    private fun rows(source:JSONObject, group:JSONObject):JSONArray {
        val path=group.getJSONArray("path")
        require(path.length() in 2..6 && path.getString(0)=="props")
        var parent=source.getJSONObject("options")
        for (i in 0 until path.length()-1) parent=parent.getJSONObject(path.getString(i))
        return parent.getJSONArray(path.getString(path.length()-1))
    }

    fun apply(prior:JSONObject, next:JSONObject):JSONObject {
        val groups=next.optJSONArray("batches") ?: return next
        val old=prior.optJSONArray("batches") ?: JSONArray()
        val changes=next.getJSONObject("changes")
        data class Known(val version:String,val row:JSONObject,val path:List<String>)
        val known=mutableListOf<Known>()
        val oldPaths=mutableSetOf<List<String>>()
        if (old.length()>0) {
            require(prior.getString("mobileScope")==next.getString("mobileScope"))
            require(prior.getJSONObject("options").getString("module")==next.getJSONObject("options").getString("module"))
        }
        for (i in 0 until old.length()) {
            val group=old.getJSONObject(i)
            val sourcePath=group.getJSONArray("path").let {path->(0 until path.length()).map(path::getString)}
            require(oldPaths.add(sourcePath))
            val source=rows(prior,group)
            val order=group.getJSONArray("order")
            require(order.length()==source.length())
            for (j in 0 until order.length()) {
                if (known.size>=12000) break
                known.add(Known(order.getString(j),source.getJSONObject(j),sourcePath))
            }
        }
        val discarded=known.indices.toMutableSet()
        val paths=mutableSetOf<List<String>>()
        for (i in 0 until groups.length()) {
            val batch=groups.getJSONObject(i)
            val path=batch.getJSONArray("path").let {value->(0 until value.length()).map(value::getString)}
            require(paths.add(path))
            val output=rows(next,batch)
            require(output.length()==0)
            val order=batch.getJSONArray("order")
            for (j in 0 until order.length()) {
                when(val entry=order.get(j)) {
                    is Int -> {
                        require(entry in known.indices && known[entry].path==path) {"Workspace revision belongs to another record collection"}
                        discarded.remove(entry)
                        val saved=known[entry]
                        order.put(j,saved.version)
                        output.put(saved.row)
                    }
                    is String -> {
                        require(revision.matches(entry))
                        output.put(changes.getJSONObject(entry))
                    }
                    else -> error("Invalid workspace revision")
                }
            }
        }
        val removed=next.getJSONArray("removed")
        require(removed.length()==discarded.size)
        for(i in 0 until removed.length()) require(discarded.remove(removed.getInt(i)))
        next.remove("changes")
        next.remove("removed")
        return next
    }
}
