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
        val known=mutableListOf<Pair<String,JSONObject>>()
        if (old.length()>0) {
            require(prior.getString("mobileScope")==next.getString("mobileScope"))
            require(prior.getJSONObject("options").getString("module")==next.getJSONObject("options").getString("module"))
        }
        for (i in 0 until old.length()) {
            val group=old.getJSONObject(i)
            val source=rows(prior,group)
            val order=group.getJSONArray("order")
            require(order.length()==source.length())
            for (j in 0 until order.length()) {
                if (known.size>=12000) break
                known.add(order.getString(j) to source.getJSONObject(j))
            }
        }
        val discarded=known.indices.toMutableSet()
        for (i in 0 until groups.length()) {
            val batch=groups.getJSONObject(i)
            val output=rows(next,batch)
            require(output.length()==0)
            val order=batch.getJSONArray("order")
            for (j in 0 until order.length()) {
                when(val entry=order.get(j)) {
                    is Int -> {
                        discarded.remove(entry)
                        val (version,row)=known[entry]
                        order.put(j,version)
                        output.put(row)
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
