package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Applies the authorized transfer ordering to encrypted row references.
 * Unchanged business records retain their encrypted bodies. An older incomplete
 * milestone index is rebuilt once from its retained body; complete indexes do
 * not require those reads. Legacy inline collections retain the full reader. */
internal object ModuleRecords {
    private const val FORMAT="business-records-v2"
    private val revision=Regex("[0-9a-f]{64}")
    data class Plan(val envelope:JSONObject,val writes:Map<String,ByteArray>,val retained:Set<String>)
    private data class Known(val version:String,val local:String,val path:List<String>,val index:JSONObject?)

    private fun path(value:JSONArray):List<String> {
        require(value.length() in 2..6 && value.getString(0)=="props")
        return (0 until value.length()).map { value.getString(it) }
    }

    private fun parent(root:JSONObject,path:List<String>):JSONObject {
        var result=root
        for(key in path.dropLast(1))result=result.getJSONObject(key)
        return result
    }

    fun apply(id:String,prior:JSONObject,next:JSONObject,load:(String)->ByteArray):Plan? {
        // Inspection transport deltas reconstruct their bounded complete context
        // before splitting physical rows and selected-fragment bodies.
        if(OperationStockIndex.applies(id) || OperationStockBalances.id(id.substringAfterLast(":module:"))!=null)return null
        if(OperationInspectionIndex.applies(id))return null
        if(OperationSnagIndex.applies(id))return null
        if(prior.optString("format")!=FORMAT || next.optJSONArray("batches")==null)return null
        val old=RecordStore.moduleHeader(prior,true,load)
        require(old.getString("mobileScope")==next.getString("mobileScope"))
        val module=next.getJSONObject("options").getString("module")
        require(old.getString("module")==module && id.endsWith(":module:$module"))
        val groups=prior.getJSONArray("groups")
        val indexed=mutableMapOf<List<String>,JSONObject>()
        for(i in 0 until groups.length()) {
            val group=groups.getJSONObject(i)
            val raw=group.getJSONArray("path")
            val key=(0 until raw.length()).map { raw.getString(it) }
            require(indexed.put(key,group)==null)
        }
        val known=mutableListOf<Known>()
        val oldBatches=old.optJSONArray("batches")?:return null
        for(i in 0 until oldBatches.length()) {
            val batch=oldBatches.getJSONObject(i)
            val key=path(batch.getJSONArray("path"))
            val versions=batch.getJSONArray("order")
            if(versions.length()==0)continue
            val group=indexed[listOf("options")+key]?:return null
            val order=group.getJSONArray("order")
            val index=group.optJSONArray("directory")
            require(order.length()==versions.length() && (index==null || index.length()==order.length()))
            for(j in 0 until versions.length()) {
                if(known.size==12000)break
                val version=versions.getString(j)
                val local=order.getString(j)
                require(revision.matches(version) && revision.matches(local))
                known.add(Known(version,local,key,index?.getJSONObject(j)))
            }
        }

        val result=JSONObject(next.toString())
        val changes=result.getJSONObject("changes")
        val batches=result.getJSONArray("batches")
        val added=linkedMapOf<String,ByteArray>()
        val retained=linkedSetOf<String>()
        val removed=known.indices.toMutableSet()
        val replacements=mutableListOf<JSONObject>()
        val paths=mutableSetOf<List<String>>()
        for(i in 0 until batches.length()) {
            val batch=batches.getJSONObject(i)
            val key=path(batch.getJSONArray("path"))
            require(paths.add(key))
            val fullPath=listOf("options")+key
            require(parent(result,fullPath).getJSONArray(key.last()).length()==0)
            val order=batch.getJSONArray("order")
            val localOrder=JSONArray()
            val directory=DirectoryQuery.index(module,fullPath,JSONArray())
            for(j in 0 until order.length()) {
                val local:String
                val entry=order.get(j)
                when(entry) {
                    is Int -> {
                        require(entry in known.indices)
                        val saved=known[entry]
                        require(saved.path==key)
                        local=saved.local
                        order.put(j,saved.version)
                        removed.remove(entry)
                        if(directory!=null) {
                            val reusable=saved.index?.takeIf {
                                when {
                                    module in OperationWorkspaces.entities && fullPath==listOf("options","props","records") -> runCatching {OperationWorkspaces.index(it,module)}.isSuccess
                                    ProjectWorkspaces.id(module)!=null && fullPath==listOf("options","props","scheduleSources") -> runCatching {
                                        require(ProjectScheduleSources.metadata(it).getString("id")==it.getString("id"))
                                    }.isSuccess
                                    ProjectWorkspaces.id(module)!=null && fullPath==listOf("options","props","lifecycleSources") -> runCatching {
                                        ProjectStageLifecycleSources.metadata(it)
                                    }.isSuccess
                                    module==OperationStockWorkspaces.DIRECTORY && fullPath==listOf("options","props","scopes") -> runCatching {OperationStockWorkspaces.scopeInventory(JSONArray().put(it))}.isSuccess
                                    module==OperationInspectionWorkspaces.DIRECTORY && fullPath==listOf("options","props","projects") -> runCatching {OperationInspectionWorkspaces.projectInventory(JSONArray().put(it))}.isSuccess
                                    module==OperationSnagWorkspaces.DIRECTORY && fullPath==listOf("options","props","projects") -> runCatching {OperationSnagWorkspaces.projectInventory(JSONArray().put(it))}.isSuccess
                                    OperationStructureWorkspaces.directoryEntity(module)!=null && fullPath==listOf("options","props","projects") -> runCatching {OperationStructureWorkspaces.projectInventory(JSONArray().put(it))}.isSuccess
                                    OperationStructureWorkspaces.id(module)!=null && fullPath in listOf(listOf("options","props","creations"),listOf("options","props","sources")) -> runCatching {OperationStructureSources.metadata(it,true)}.isSuccess
                                    OperationStructureWorkspaces.id(module)!=null && fullPath.size==4 && fullPath.take(3)==listOf("options","props","choices") && fullPath.last() in OperationStructureSources.categories -> runCatching {OperationStructureSources.choiceInventory(fullPath.last(),JSONArray().put(it))}.isSuccess
                                    module==OperationPlanWorkspaces.DIRECTORY && fullPath==listOf("options","props","projects") -> runCatching {OperationPlanWorkspaces.projectInventory(JSONArray().put(it))}.isSuccess
                                    module==OperationHandoverWorkspaces.DIRECTORY && fullPath==listOf("options","props","projects") -> runCatching {OperationHandoverWorkspaces.projectInventory(JSONArray().put(it))}.isSuccess
                                    OperationPlanWorkspaces.id(module)!=null && fullPath==listOf("options","props","managers") -> runCatching {OperationPlanSources.managerMetadata(it,true)}.isSuccess
                                    OperationHandoverWorkspaces.id(module)!=null && fullPath==listOf("options","props","templates") -> runCatching {OperationHandoverSources.templateMetadata(it,true)}.isSuccess
                                    OperationPlanWorkspaces.id(module)!=null && fullPath in listOf(listOf("options","props","creations"),listOf("options","props","sources")) -> runCatching {OperationPlanSources.metadata(it,true)}.isSuccess
                                    OperationHandoverWorkspaces.id(module)!=null && fullPath in listOf(listOf("options","props","creations"),listOf("options","props","sources")) -> runCatching {OperationHandoverSources.metadata(it,true)}.isSuccess
                                    module==OperationRequestWorkspaces.DIRECTORY && fullPath==listOf("options","props","projects") -> runCatching {OperationRequestWorkspaces.projectInventory(JSONArray().put(it))}.isSuccess
                                    module==OperationWorkOrderWorkspaces.DIRECTORY && fullPath==listOf("options","props","projects") -> runCatching {OperationWorkOrderWorkspaces.projectInventory(JSONArray().put(it))}.isSuccess
                                    OperationRequestWorkspaces.id(module)!=null && fullPath==listOf("options","props","sources") -> runCatching {OperationRequestSources.metadata(it,true)}.isSuccess
                                    OperationWorkOrderWorkspaces.id(module)!=null && fullPath==listOf("options","props","sources") -> runCatching {OperationWorkOrderSources.metadata(it,true)}.isSuccess
                                    OperationRequestWorkspaces.id(module)!=null && fullPath.size==4 && fullPath.take(3)==listOf("options","props","choices") && fullPath.last() in setOf("stores","sites","materials") -> runCatching {OperationRequestSources.choiceInventory(fullPath.last(),JSONArray().put(it))}.isSuccess
                                    OperationWorkOrderWorkspaces.id(module)!=null && fullPath.size==4 && fullPath.take(3)==listOf("options","props","choices") && fullPath.last() in setOf("plans","vendors","areas") -> runCatching {OperationWorkOrderSources.choiceInventory(fullPath.last(),JSONArray().put(it))}.isSuccess
                                    module=="settings" && fullPath==listOf("options","props","companySettingsSources") -> runCatching {CompanySettingsSources.metadata(it,true)}.isSuccess
                                    module=="settings" && fullPath==listOf("options","props","companySettingsTemplates") -> runCatching {CompanySettingsSources.template(it,true)}.isSuccess
                                    ProjectWorkspaces.id(module)!=null && fullPath==listOf("options","props","stageQcSources") -> runCatching {
                                        ProjectStageQcSources.metadata(it)
                                    }.isSuccess
                                    ProjectWorkspaces.id(module)!=null && fullPath==listOf("options","props","materialOrderPermissionMembers") -> runCatching {
                                        ProjectProcurementSources.memberInventory(JSONArray().put(it))
                                    }.isSuccess
                                    ProjectWorkspaces.id(module)!=null && fullPath==listOf("options","props","materialCashSources") -> runCatching {
                                        ProjectProcurementSources.source(ProjectProcurementSources.CASH,it)
                                    }.isSuccess
                                    ProjectWorkspaces.id(module)!=null && fullPath==listOf("options","props","materialTransitionSources") -> runCatching {
                                        ProjectMaterialTransitionSources.metadata(it)
                                    }.isSuccess
                                    ProjectWorkspaces.id(module)!=null && fullPath==listOf("options","props","stageFieldSources") -> runCatching {
                                        ProjectStageFieldSources.metadata(it)
                                    }.isSuccess
                                    ProjectWorkspaces.id(module)!=null && fullPath==listOf("options","props","stageFieldPhotos") -> runCatching {
                                        ProjectStageFieldSources.photo(it)
                                    }.isSuccess
                                    ProjectWorkspaces.id(module)!=null && fullPath==listOf("options","props","stageQcPhotos") -> runCatching {
                                        ProjectStageQcSources.photo(it)
                                    }.isSuccess
                                    ProjectWorkspaces.id(module)!=null && fullPath==listOf("options","props","marketplaceRequestSources") -> runCatching {
                                        ProjectMarketplaceRequestSources.metadata(it)
                                    }.isSuccess
                                    ProjectWorkspaces.id(module)!=null && fullPath==listOf("options","props","marketplaceRequestOffers") -> runCatching {
                                        ProjectMarketplaceRequestSources.offer(it)
                                    }.isSuccess
                                    else -> true
                                }
                            }
                            val position=reusable?:run {
                                val row=JSONObject(String(load(local),Charsets.UTF_8))
                                requireNotNull(DirectoryQuery.index(module,fullPath,JSONArray().put(row))).getJSONObject(0)
                            }
                            directory.put(position)
                        }
                    }
                    is String -> {
                        require(revision.matches(entry))
                        val row=changes.getJSONObject(entry)
                        val raw=row.toString()
                        val body=raw.toByteArray()
                        // Older indexed storage deliberately keeps oversized rows
                        // inline. Preserve that representation through fallback.
                        if(body.size>RecordStore.rowLimit(id,fullPath))return null
                        local=LocalWork.digest(id+"\u0000"+raw)
                        added[local]=body
                        if(directory!=null)directory.put(requireNotNull(
                            DirectoryQuery.index(module,fullPath,JSONArray().put(row))).getJSONObject(0))
                    }
                    else -> error("Invalid workspace revision")
                }
                retained.add(local)
                localOrder.put(local)
            }
            if(localOrder.length()>0) {
                val group=JSONObject().put("path",JSONArray(fullPath)).put("order",localOrder)
                if(directory!=null)group.put("directory",directory)
                replacements.add(group)
            }
        }
        val retired=result.getJSONArray("removed")
        require(retired.length()==removed.size)
        for(i in 0 until retired.length())require(removed.remove(retired.getInt(i)))
        result.remove("changes")
        result.remove("removed")
        val (envelope,writes)=RecordStore.split(id,result)
        added.putAll(writes)
        retained.addAll(writes.keys)
        for(group in replacements) {
            val raw=group.getJSONArray("path")
            val key=(0 until raw.length()).map { raw.getString(it) }
            parent(RecordStore.data(envelope),key).remove(key.last())
            envelope.getJSONArray("groups").put(group)
        }
        return Plan(envelope,added,retained)
    }
}
