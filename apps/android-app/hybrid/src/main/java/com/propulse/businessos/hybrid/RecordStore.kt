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

    fun rowLimit(id:String,path:List<String>):Int {
        if(id.startsWith("editor:")) {
            val module=id.substringAfterLast(":module:")
            if(module=="settings" && path==listOf("options","props","companySettingsSources"))return CompanySettingsSources.ROW_BYTES
            if(OperationStructureWorkspaces.id(module)!=null && path.size>=3 && path.take(2)==listOf("options","props"))return OperationStructureSources.MAX_CONTEXT_BYTES.toInt()
            if(OperationPlanWorkspaces.id(module)!=null && path.size==3 && path.take(2)==listOf("options","props") && path.last() in setOf("creations","sources","managers"))return OperationPlanSources.ROW_BYTES
            if(OperationHandoverWorkspaces.id(module)!=null && path.size==3 && path.take(2)==listOf("options","props") && path.last() in setOf("creations","sources","templates"))return OperationHandoverSources.ROW_BYTES
        }
        return MAX_ROW
    }

    fun create(db: SQLiteDatabase) {
        db.execSQL("""CREATE TABLE item_versions(
            family INTEGER NOT NULL, parent TEXT NOT NULL, revision TEXT NOT NULL,
            payload BLOB NOT NULL, PRIMARY KEY(family,parent,revision)
        ) WITHOUT ROWID""")
    }

    fun split(id: String, value: JSONObject): Pair<JSONObject,Map<String,ByteArray>> {
        if(OperationStockIndex.applies(id))return OperationStockIndex.split(id,value)
        if(OperationInspectionIndex.applies(id))return OperationInspectionIndex.split(id,value)
        if(OperationSnagIndex.applies(id))return OperationSnagIndex.split(id,value)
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
                val values = (0 until list.length()).map { list.optJSONObject(it)?.let(JsonUtf8::text) }
                if (values.any { it == null || it.toByteArray().size > rowLimit(id,next) }) continue
                val order = JSONArray()
                for (raw in values) {
                    val row = requireNotNull(raw)
                    val revision = LocalWork.digest(id + "\u0000" + row)
                    bodies[revision] = row.toByteArray()
                    order.put(revision)
                }
                val group=JSONObject().put("path",JSONArray(next)).put("order",order)
                // Keep identifiers in the authenticated, encrypted manifest only.
                // Old manifests without an index remain readable until rewritten.
                if(id.startsWith("history:") && next==listOf("rows")) {
                    val fieldName=if(id.endsWith(":")) "wa_id" else "id"
                    val positions=JSONObject()
                    for(i in 0 until list.length()) {
                        val key=list.getJSONObject(i).optString(fieldName)
                        if(key.isNotEmpty()) positions.put(key,i)
                    }
                    group.put("positions",positions)
                }
                if(id.startsWith("editor:") && id.contains(":module:")) {
                    val module=id.substringAfterLast(":module:")
                    DirectoryQuery.index(module,next,list)?.let { group.put("directory",it) }
                }
                groups.put(group)
                node.remove(field)
            }
        }
        visit(doc, emptyList())
        return JSONObject().put("format",MARK).put("data",doc).put("groups",groups) to bodies
    }

    fun data(envelope:JSONObject):JSONObject =
        if(envelope.optString("format")==MARK) envelope.getJSONObject("data") else envelope

    // Authorization checks need the small workspace menu, never its business
    // record collections. Preserve support for authenticated legacy snapshots.
    fun workspaceGrant(envelope:JSONObject,load:(String)->ByteArray):JSONObject {
        val source=data(envelope)
        val result=JSONObject()
        for(key in listOf("scope","session","time","menu"))result.put(key,source.opt(key))
        if(source===envelope)return result
        val groups=envelope.getJSONArray("groups")
        for(i in 0 until groups.length()) {
            val group=groups.getJSONObject(i)
            val path=group.getJSONArray("path")
            if(path.length()!=1 || path.getString(0)!="menu")continue
            val order=group.getJSONArray("order")
            result.put("menu",JSONArray((0 until order.length()).map {
                JSONObject(String(load(order.getString(it)),Charsets.UTF_8))
            }))
        }
        return result
    }

    // Only materialize the revision inventory, never the business rows.
    fun moduleHeader(envelope:JSONObject,inventory:Boolean,load:(String)->ByteArray):JSONObject {
        val data=data(envelope)
        val header=JSONObject()
        for (key in listOf("mobileScope","version","verified","leaseMs")) header.put(key,data.opt(key))
        ModuleFeed.checkpoint(data)?.let {header.put("checkpoint",it)}
        header.put("module",data.optJSONObject("options")?.opt("module"))
        if(header.optString("module")=="finance")
            header.put("billingIndex",data.optJSONObject("options")?.optJSONObject("props")?.optJSONObject("billingIndex"))
        if(header.optString("module")=="operations")
            header.put("creationAccess",data.optJSONObject("options")?.optJSONObject("props")?.optJSONObject("creationAccess"))
        if(header.optString("module")==OperationRequestWorkspaces.DIRECTORY) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("requestProjectOrganizationId",props?.opt("organizationId")).put("requestProjectAccess",props?.optJSONObject("access"))
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                val path=it.getJSONArray("path");(0 until path.length()).map(path::getString)==listOf("options","props","projects")
            }
            val rows=if(group!=null)group.optJSONArray("directory") else props?.optJSONArray("projects")
            if(rows!=null)runCatching {require(group==null || group.getJSONArray("order").length()==rows.length());OperationRequestWorkspaces.projectInventory(rows)}
                .getOrNull()?.let {header.put("requestProjectMembers",it)}
        }
        if(header.optString("module")==OperationWorkOrderWorkspaces.DIRECTORY) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("workOrderProjectOrganizationId",props?.opt("organizationId")).put("workOrderProjectAccess",props?.optJSONObject("access"))
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                val path=it.getJSONArray("path");(0 until path.length()).map(path::getString)==listOf("options","props","projects")
            }
            val rows=if(group!=null)group.optJSONArray("directory") else props?.optJSONArray("projects")
            if(rows!=null)runCatching {require(group==null || group.getJSONArray("order").length()==rows.length());OperationWorkOrderWorkspaces.projectInventory(rows)}
                .getOrNull()?.let {header.put("workOrderProjectMembers",it)}
        }
        if(header.optString("module")==OperationStockWorkspaces.DIRECTORY) {
            val props=data.getJSONObject("options").getJSONObject("props")
            header.put("stockScopeOrganizationId",props.get("organizationId")).put("stockScopeActorId",props.get("actorId")).put("stockScopeAccess",props.getJSONObject("access"))
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {val path=it.getJSONArray("path");(0 until path.length()).map(path::getString)==listOf("options","props","scopes")}
            val rows=if(group!=null)group.getJSONArray("directory") else props.getJSONArray("scopes")
            require(group==null || group.getJSONArray("order").length()==rows.length())
            header.put("stockScopeMembers",OperationStockWorkspaces.scopeInventory(rows))
        }
        OperationStockBalances.id(header.optString("module"))?.let {page->
            val props=data.getJSONObject("options").getJSONObject("props")
            header.put("stockBalanceOrganizationId",props.get("organizationId")).put("stockBalanceActorId",props.get("actorId"))
                .put("stockBalanceProjectId",props.get("projectId")).put("stockBalanceAccess",props.getJSONObject("access"))
                .put("stockBalancePage",props.getJSONObject("result").get("page"))
            require(page.page==header.getInt("stockBalancePage") && OperationStockSources.exact(props.get("projectId"),page.projectId?:JSONObject.NULL))
        }
        if(header.optString("module")==OperationInspectionWorkspaces.DIRECTORY) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("inspectionProjectOrganizationId",props?.opt("organizationId")).put("inspectionProjectAccess",props?.optJSONObject("access"))
            val groups=envelope.optJSONArray("groups")?:JSONArray();val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {val p=it.getJSONArray("path");(0 until p.length()).map(p::getString)==listOf("options","props","projects")}
            val rows=if(group!=null)group.optJSONArray("directory") else props?.optJSONArray("projects")
            rows?.let {require(group==null || group.getJSONArray("order").length()==it.length());header.put("inspectionProjectMembers",OperationInspectionWorkspaces.projectInventory(it))}
        }
        if(OperationInspectionWorkspaces.id(header.optString("module"))!=null)OperationInspectionIndex.header(envelope,header)
        if(header.optString("module")==OperationSnagWorkspaces.DIRECTORY) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("snagProjectOrganizationId",props?.opt("organizationId")).put("snagProjectAccess",props?.optJSONObject("access"))
            val groups=envelope.optJSONArray("groups")?:JSONArray();val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {val p=it.getJSONArray("path");(0 until p.length()).map(p::getString)==listOf("options","props","projects")}
            val rows=if(group!=null)group.optJSONArray("directory") else props?.optJSONArray("projects")
            rows?.let {require(group==null || group.getJSONArray("order").length()==it.length());header.put("snagProjectMembers",OperationSnagWorkspaces.projectInventory(it))}
        }
        if(header.optString("module")==OperationAdminSources.RECOVERY){val props=data.getJSONObject("options").getJSONObject("props");header.put("operationAdminRecovery",props)}
        if(OperationAdminSources.module(header.optString("module"))!=null) {
            val props=data.getJSONObject("options").getJSONObject("props")
            header.put("operationAdminAccess",props.getJSONObject("access")).put("operationAdminOrganizationId",props.getString("organizationId")).put("operationAdminActorId",props.getString("actorId"))
        }
        if(OperationSnagWorkspaces.id(header.optString("module"))!=null)OperationSnagIndex.header(envelope,header)
        if(OperationStockSources.moduleIdentity(header.optString("module"))!=null)OperationStockIndex.header(envelope,header)
        if(OperationStructureWorkspaces.directoryEntity(header.optString("module"))!=null) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("structureProjectOrganizationId",props?.opt("organizationId")).put("structureProjectEntity",props?.opt("entity")).put("structureProjectAccess",props?.optJSONObject("access"))
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {val path=it.getJSONArray("path");(0 until path.length()).map(path::getString)==listOf("options","props","projects")}
            val rows=if(group!=null)group.optJSONArray("directory") else props?.optJSONArray("projects")
            if(rows!=null)runCatching {require(group==null || group.getJSONArray("order").length()==rows.length());OperationStructureWorkspaces.projectInventory(rows)}.getOrNull()?.let {header.put("structureProjectMembers",it)}
        }
        if(header.optString("module")==OperationPlanWorkspaces.DIRECTORY) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("planProjectOrganizationId",props?.opt("organizationId")).put("planProjectAccess",props?.optJSONObject("access"))
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                val path=it.getJSONArray("path");(0 until path.length()).map(path::getString)==listOf("options","props","projects")
            }
            val rows=if(group!=null)group.optJSONArray("directory") else props?.optJSONArray("projects")
            if(rows!=null)runCatching {require(group==null || group.getJSONArray("order").length()==rows.length());OperationPlanWorkspaces.projectInventory(rows)}
                .getOrNull()?.let {header.put("planProjectMembers",it)}
        }
        if(header.optString("module")==OperationHandoverWorkspaces.DIRECTORY) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("handoverProjectOrganizationId",props?.opt("organizationId")).put("handoverProjectAccess",props?.optJSONObject("access"))
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                val path=it.getJSONArray("path");(0 until path.length()).map(path::getString)==listOf("options","props","projects")
            }
            val rows=if(group!=null)group.optJSONArray("directory") else props?.optJSONArray("projects")
            if(rows!=null)runCatching {require(group==null || group.getJSONArray("order").length()==rows.length());OperationHandoverWorkspaces.projectInventory(rows)}
                .getOrNull()?.let {header.put("handoverProjectMembers",it)}
        }
        if(header.optString("module")=="settings") {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("notificationOwner",props?.optJSONObject("notificationSettings")?.optString("owner"))
            header.put("workflowEdit",props?.optJSONObject("workflowSettings")?.opt("canEdit")==true)
            header.put("companySettingsAccess",props?.optJSONObject("companySettingsAccess")).put("companySettingsOrganizationId",props?.opt("organizationId"))
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            for((field,member) in listOf("companySettingsSources" to "companySettingsMembers","companySettingsTemplates" to "companySettingsTemplates")) {
                val path=listOf("options","props",field)
                val indexed=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                    val keys=it.getJSONArray("path");(0 until keys.length()).map(keys::getString)==path
                }
                val rows=if(indexed!=null)indexed.optJSONArray("directory") else props?.optJSONArray(field)
                if(rows!=null)runCatching {
                    require(indexed==null || indexed.getJSONArray("order").length()==rows.length())
                    if(field=="companySettingsSources")CompanySettingsSources.inventory(rows,indexed!=null) else CompanySettingsSources.templates(rows,indexed!=null)
                }.getOrNull()?.let {header.put(member,it)}
            }
        }
        if(OperationStructureWorkspaces.id(header.optString("module"))!=null) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("operationStructureAccess",props?.optJSONObject("access")).put("operationStructureOrganizationId",props?.opt("organizationId"))
                .put("operationStructureProjectId",props?.opt("projectId")).put("operationStructureEntity",props?.opt("entity")).put("operationStructureReason",props?.opt("reason")?:JSONObject.NULL)
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            fun indexed(path:List<String>,inline:JSONArray?,creation:Boolean?=null):JSONArray? {
                val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {val keys=it.getJSONArray("path");(0 until keys.length()).map(keys::getString)==path}
                val rows=if(group!=null)group.optJSONArray("directory") else inline
                return rows?.let {runCatching {
                    require(group==null || group.getJSONArray("order").length()==it.length())
                    if(creation!=null)OperationStructureSources.inventory(it,creation,group!=null) else OperationStructureSources.choiceInventory(path.last(),it)
                }.getOrNull()}
            }
            for((field,member) in listOf("creations" to "operationStructureCreations","sources" to "operationStructureMembers"))indexed(listOf("options","props",field),props?.optJSONArray(field),field=="creations")?.let {header.put(member,it)}
            val choices=JSONObject();val inline=props?.optJSONObject("choices")
            for(kind in OperationStructureSources.categories) {
                val rows=indexed(listOf("options","props","choices",kind),inline?.optJSONArray(kind))
                if(rows!=null)choices.put(kind,rows) else if(inline?.has(kind)==true && inline.isNull(kind))choices.put(kind,JSONObject.NULL)
            }
            header.put("operationStructureChoices",choices)
        }
        if(OperationPlanWorkspaces.id(header.optString("module"))!=null) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("operationPlanAccess",props?.optJSONObject("access")).put("operationPlanOrganizationId",props?.opt("organizationId"))
                .put("operationPlanProjectId",props?.opt("projectId")).put("operationPlanReadiness",props?.opt("readiness")?:JSONObject.NULL)
                .put("operationPlanReason",props?.opt("reason")?:JSONObject.NULL)
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            for((field,member) in listOf("creations" to "operationPlanCreations","sources" to "operationPlanMembers","managers" to "operationPlanManagers")) {
                val path=listOf("options","props",field)
                val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                    val keys=it.getJSONArray("path");(0 until keys.length()).map(keys::getString)==path
                }
                val rows=if(group!=null)group.optJSONArray("directory") else props?.optJSONArray(field)
                rows?.let {runCatching {
                    require(group==null || group.getJSONArray("order").length()==it.length())
                    if(field=="managers")OperationPlanSources.managerInventory(it,group!=null) else OperationPlanSources.inventory(it,field=="creations",group!=null)
                }.getOrNull()?.let {header.put(member,it)}}
            }
        }
        if(OperationHandoverWorkspaces.id(header.optString("module"))!=null) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("operationHandoverAccess",props?.optJSONObject("access")).put("operationHandoverOrganizationId",props?.opt("organizationId"))
                .put("operationHandoverProjectId",props?.opt("projectId")).put("operationHandoverReadiness",props?.opt("readiness")?:JSONObject.NULL)
                .put("operationHandoverReason",props?.opt("reason")?:JSONObject.NULL)
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            for((field,member) in listOf("creations" to "operationHandoverCreations","sources" to "operationHandoverMembers","templates" to "operationHandoverTemplates")) {
                val path=listOf("options","props",field)
                val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                    val keys=it.getJSONArray("path");(0 until keys.length()).map(keys::getString)==path
                }
                val rows=if(group!=null)group.optJSONArray("directory") else props?.optJSONArray(field)
                rows?.let {runCatching {
                    require(group==null || group.getJSONArray("order").length()==it.length())
                    if(field=="templates")OperationHandoverSources.templateInventory(it,group!=null) else OperationHandoverSources.inventory(it,field=="creations",group!=null)
                }.getOrNull()?.let {header.put(member,it)}}
            }
        }
        if(OperationRequestWorkspaces.id(header.optString("module"))!=null) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("operationRequestAccess",props?.optJSONObject("access")).put("operationRequestOrganizationId",props?.opt("organizationId"))
                .put("operationRequestProjectId",props?.opt("projectId")).put("operationRequestCreation",props?.opt("creation")?:JSONObject.NULL)
                .put("operationRequestReason",props?.opt("reason")?:JSONObject.NULL)
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            fun indexed(path:List<String>,inline:JSONArray?,source:Boolean=false):JSONArray? {
                val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                    val keys=it.getJSONArray("path");(0 until keys.length()).map(keys::getString)==path
                }
                val rows=if(group!=null)group.optJSONArray("directory") else inline
                return rows?.let {runCatching {
                    require(group==null || group.getJSONArray("order").length()==it.length())
                    if(source)OperationRequestSources.inventory(it,group!=null) else OperationRequestSources.choiceInventory(path.last(),it)
                }.getOrNull()}
            }
            indexed(listOf("options","props","sources"),props?.optJSONArray("sources"),true)?.let {header.put("operationRequestMembers",it)}
            val choices=JSONObject()
            for(kind in listOf("stores","sites","materials"))indexed(listOf("options","props","choices",kind),props?.optJSONObject("choices")?.optJSONArray(kind))?.let {choices.put(kind,it)}
            header.put("operationRequestChoices",choices)
        }
        if(OperationWorkOrderWorkspaces.id(header.optString("module"))!=null) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("operationWorkOrderAccess",props?.optJSONObject("access")).put("operationWorkOrderOrganizationId",props?.opt("organizationId"))
                .put("operationWorkOrderActorId",props?.opt("actorId")).put("operationWorkOrderProjectId",props?.opt("projectId")).put("operationWorkOrderCreation",props?.opt("creation")?:JSONObject.NULL)
                .put("operationWorkOrderReason",props?.opt("reason")?:JSONObject.NULL)
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            fun indexed(path:List<String>,inline:JSONArray?,source:Boolean=false):JSONArray? {
                val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                    val keys=it.getJSONArray("path");(0 until keys.length()).map(keys::getString)==path
                }
                val rows=if(group!=null)group.optJSONArray("directory") else inline
                return rows?.let {runCatching {
                    require(group==null || group.getJSONArray("order").length()==it.length())
                    if(source)OperationWorkOrderSources.inventory(it,group!=null) else OperationWorkOrderSources.choiceInventory(path.last(),it)
                }.getOrNull()}
            }
            indexed(listOf("options","props","sources"),props?.optJSONArray("sources"),true)?.let {header.put("operationWorkOrderMembers",it)}
            val choices=JSONObject()
            for(kind in listOf("plans","vendors","areas"))indexed(listOf("options","props","choices",kind),props?.optJSONObject("choices")?.optJSONArray(kind))?.let {choices.put(kind,it)}
            header.put("operationWorkOrderChoices",choices)
        }
        if(ProjectWorkspaces.id(header.optString("module"))!=null) {
            header.put("projectAccess",data.optJSONObject("options")?.optJSONObject("props")?.optJSONObject("access"))
            for(field in listOf("dailyReportTarget","dailyReportPolicy","dailyReportProjectTitle","materialTransitionPolicy","materialOrderPermissionSource","materialCashPolicy"))header.put(field,data.optJSONObject("options")?.optJSONObject("props")?.opt(field)?:JSONObject.NULL)
            val sourcePath=listOf("options","props","scheduleSources")
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                val path=it.getJSONArray("path");(0 until path.length()).map(path::getString)==sourcePath
            }
            val entries=if(group!=null)group.optJSONArray("directory") else data.optJSONObject("options")?.optJSONObject("props")?.optJSONArray("scheduleSources")
            if(entries!=null)runCatching {
                require(group==null || group.getJSONArray("order").length()==entries.length())
                ProjectScheduleSources.inventory(entries,group!=null)
            }.getOrNull()?.let {header.put("scheduleMembers",it)}
            val lifecyclePath=listOf("options","props","lifecycleSources")
            val lifecycleGroup=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                val path=it.getJSONArray("path");(0 until path.length()).map(path::getString)==lifecyclePath
            }
            val lifecycle=if(lifecycleGroup!=null)lifecycleGroup.optJSONArray("directory")
                else data.optJSONObject("options")?.optJSONObject("props")?.optJSONArray("lifecycleSources")
            if(lifecycle!=null)runCatching {
                require(lifecycleGroup==null || lifecycleGroup.getJSONArray("order").length()==lifecycle.length())
                ProjectStageLifecycleSources.inventory(lifecycle)
            }.getOrNull()?.let {header.put("lifecycleMembers",it)}
            for((field,member) in listOf("materialOrderPermissionMembers" to "materialOrderPermissionMembers","materialCashSources" to "materialCashMembers","materialTransitionSources" to "materialTransitionMembers","marketplaceRequestSources" to "marketplaceRequestMembers","marketplaceRequestOffers" to "marketplaceRequestOffers",
                "stageQcSources" to "stageQcMembers","stageQcPhotos" to "stageQcPhotos","stageFieldSources" to "stageFieldMembers","stageFieldPhotos" to "stageFieldPhotos")) {
                val path=listOf("options","props",field)
                val indexed=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                    val keys=it.getJSONArray("path");(0 until keys.length()).map(keys::getString)==path
                }
                val rows=if(indexed!=null)indexed.optJSONArray("directory") else data.optJSONObject("options")?.optJSONObject("props")?.optJSONArray(field)
                if(rows!=null)runCatching {
                    require(indexed==null || indexed.getJSONArray("order").length()==rows.length())
                    when(field) {
                        "materialOrderPermissionMembers" -> ProjectProcurementSources.memberInventory(rows)
                        "materialCashSources" -> ProjectProcurementSources.cashInventory(rows)
                        "materialTransitionSources" -> ProjectMaterialTransitionSources.inventory(rows)
                        "marketplaceRequestSources" -> ProjectMarketplaceRequestSources.inventory(rows)
                        "marketplaceRequestOffers" -> ProjectMarketplaceRequestSources.offerInventory(rows)
                        "stageQcSources" -> ProjectStageQcSources.inventory(rows)
                        "stageFieldSources" -> ProjectStageFieldSources.inventory(rows)
                        else -> ProjectStageQcSources.photoInventory(rows)
                    }
                }.getOrNull()?.let {header.put(member,it)}
            }
        }
        if(LeadWorkspaces.id(header.optString("module"))!=null)
            header.put("leadAccess",data.optJSONObject("options")?.optJSONObject("props")?.optJSONObject("access"))
        if(QuotationWorkspaces.id(header.optString("module"))!=null)
            header.put("quotationAccess",data.optJSONObject("options")?.optJSONObject("props")?.optJSONObject("access"))
        if(OperationWorkspaces.id(header.optString("module"))!=null)
            header.put("operationAccess",data.optJSONObject("options")?.optJSONObject("props")?.optJSONObject("access"))
        if(header.optString("module") in OperationWorkspaces.entities) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("directoryComplete",props?.opt("directoryComplete")==true).put("actions",props?.optJSONObject("actions"))
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            val directory=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                val path=it.getJSONArray("path")
                path.length()==3 && path.getString(0)=="options" && path.getString(1)=="props" && path.getString(2)=="records"
            }?.optJSONArray("directory")?:props?.optJSONArray("records")
            if(directory!=null)runCatching {OperationWorkspaces.inventory(directory,header.getString("module"))}.getOrNull()?.let {header.put("operationMembers",it)}
        }
        if(header.optString("module")=="quotations") {
            header.put("directoryComplete",data.optJSONObject("options")?.optJSONObject("props")?.optBoolean("directoryComplete")==true)
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            val directory=(0 until groups.length()).map { groups.getJSONObject(it) }.singleOrNull {
                val path=it.getJSONArray("path")
                path.length()==3 && path.getString(0)=="options" && path.getString(1)=="props" && path.getString(2)=="records"
            }?.optJSONArray("directory")
            val rows=directory?:data.optJSONObject("options")?.optJSONObject("props")?.optJSONArray("records")
            if(rows!=null)runCatching { QuotationWorkspaces.inventory(rows,directory!=null) }.getOrNull()?.let {
                header.put("directoryRevisionIds",it)
            }
        }
        if(header.optString("module") in setOf("leads","projects","cutlist")) {
            val props=data.optJSONObject("options")?.optJSONObject("props")
            header.put("directoryComplete",props?.optBoolean("directoryComplete")==true)
            val cutlist=header.getString("module")=="cutlist"
            if(cutlist)header.put("cutlistEdit",props?.opt("canEdit")==true)
                .put("cutlistCreate",props?.opt("canCreate")==true)
                .put("cutlistOrg",props?.optString("org"))
            val collection=if(header.getString("module")=="leads")"rows" else "projects"
            val groups=envelope.optJSONArray("groups")?:JSONArray()
            val directory=(0 until groups.length()).map { groups.getJSONObject(it) }.singleOrNull {
                val path=it.getJSONArray("path")
                path.length()==3 && path.getString(0)=="options" && path.getString(1)=="props" && path.getString(2)==collection
            }?.optJSONArray("directory")?:props?.optJSONArray(collection)
            if(directory!=null) {
                val ids=(0 until directory.length()).map { directory.getJSONObject(it).optString("id") }
                if(ids.size<=(if(cutlist)300 else if(collection=="projects")250 else 5000) && ids.distinct().size==ids.size && ids.all(NativeCallUiPolicy::validConnection))
                    header.put("directoryIds",JSONArray(ids))
            }
        }
        if(header.optString("module")=="employees") {
            val ids=data.optJSONObject("options")?.optJSONObject("props")?.optJSONArray("employeeIds")
            if(ids!=null)header.put("employeeIds",ids)
        }
        if(header.optString("module")=="payments") {
            val contracts=data.optJSONObject("options")?.optJSONObject("props")
                ?.optJSONObject("ledger")?.optJSONArray("draftContractIds")
            if(contracts!=null)header.put("draftContractIds",contracts)
        }
        if(!inventory)return header
        header.put("batches",data.optJSONArray("batches"))
        if(data===envelope)return header
        val groups=envelope.getJSONArray("groups")
        for(i in 0 until groups.length()){
            val group=groups.getJSONObject(i)
            val path=group.getJSONArray("path")
            if(path.length()!=1 || path.getString(0)!="batches")continue
            val order=group.getJSONArray("order")
            val batches=JSONArray()
            for(j in 0 until order.length())
                batches.put(JSONObject(String(load(order.getString(j)),Charsets.UTF_8)))
            header.put("batches",batches)
        }
        return header
    }

    /** Grant checks load no source body. An explicit open/restart may load only
     * the selected source; the rest of the project stays encrypted on disk. */
    fun projectSchedule(envelope:JSONObject,sourceId:String,body:Boolean,load:(String)->ByteArray):JSONObject {
        val header=moduleHeader(envelope,false,load)
        require(ProjectWorkspaces.id(header.optString("module"))!=null)
        val members=header.optJSONArray("scheduleMembers")?:return header
        val selected=(0 until members.length()).singleOrNull {members.getJSONObject(it).optString("id")==sourceId}?:return header
        if(!body)return header.put("scheduleSource",members.getJSONObject(selected))
        val data=data(envelope)
        val groups=envelope.optJSONArray("groups")?:JSONArray()
        val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
            val path=it.getJSONArray("path");path.length()==3 && path.getString(0)=="options" && path.getString(1)=="props" && path.getString(2)=="scheduleSources"
        }
        val source=if(group==null)data.getJSONObject("options").getJSONObject("props").getJSONArray("scheduleSources").getJSONObject(selected)
        else {
            val order=group.getJSONArray("order");require(order.length()==members.length())
            JSONObject(String(load(order.getString(selected)),Charsets.UTF_8))
        }
        require(EditorRecovery.fingerprint(ProjectScheduleSources.index(source))==EditorRecovery.fingerprint(members.getJSONObject(selected)))
        return header.put("scheduleSource",source)
    }

    fun companySettings(envelope:JSONObject,sourceId:String,body:Boolean,load:(String)->ByteArray):JSONObject {
        val header=moduleHeader(envelope,false,load);require(header.optString("module")=="settings")
        val members=header.optJSONArray("companySettingsMembers")?:return header
        val selected=(0 until members.length()).singleOrNull {members.getJSONObject(it).getJSONObject("target").optString("key")==sourceId}?:return header
        if(!body)return header
        val data=data(envelope);val groups=envelope.optJSONArray("groups")?:JSONArray()
        val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
            val path=it.getJSONArray("path");path.length()==3 && path.getString(0)=="options" && path.getString(1)=="props" && path.getString(2)=="companySettingsSources"
        }
        val source=if(group==null)data.getJSONObject("options").getJSONObject("props").getJSONArray("companySettingsSources").getJSONObject(selected)
        else {val order=group.getJSONArray("order");require(order.length()==members.length());JSONObject(String(load(order.getString(selected)),Charsets.UTF_8))}
        require(EditorRecovery.fingerprint(CompanySettingsSources.metadata(source))==EditorRecovery.fingerprint(members.getJSONObject(selected)))
        return header.put("companySettingsSource",source)
    }

    /** Open at most one authenticated request body; authority inventories are
     * already in the encrypted manifest and never require all request rows. */
    fun operationRequest(envelope:JSONObject,requestId:String?,body:Boolean,load:(String)->ByteArray):JSONObject {
        val header=moduleHeader(envelope,false,load);require(OperationRequestWorkspaces.id(header.optString("module"))!=null)
        if(requestId==null || !body)return header
        require(OperationRequestSources.uuid(requestId))
        val members=header.optJSONArray("operationRequestMembers")?:return header
        val selected=(0 until members.length()).singleOrNull {members.getJSONObject(it).getJSONObject("target").optString("requestId")==requestId}?:return header
        val data=data(envelope);val groups=envelope.optJSONArray("groups")?:JSONArray()
        val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
            val path=it.getJSONArray("path");path.length()==3 && path.getString(0)=="options" && path.getString(1)=="props" && path.getString(2)=="sources"
        }
        val source=if(group==null)data.getJSONObject("options").getJSONObject("props").getJSONArray("sources").getJSONObject(selected)
        else {val order=group.getJSONArray("order");require(order.length()==members.length());JSONObject(String(load(order.getString(selected)),Charsets.UTF_8))}
        require(EditorRecovery.fingerprint(OperationRequestSources.metadata(source))==EditorRecovery.fingerprint(members.getJSONObject(selected)))
        return header.put("operationRequestSource",source)
    }
    fun operationWorkOrder(envelope:JSONObject,targetId:String?,body:Boolean,load:(String)->ByteArray):JSONObject {
        val header=moduleHeader(envelope,false,load);require(OperationWorkOrderWorkspaces.id(header.optString("module"))!=null)
        if(targetId==null || !body)return header
        require(OperationWorkOrderSources.uuid(targetId))
        val members=header.optJSONArray("operationWorkOrderMembers")?:return header
        val selected=(0 until members.length()).singleOrNull {members.getJSONObject(it).getJSONObject("target").optString("targetId")==targetId}?:return header
        val data=data(envelope);val groups=envelope.optJSONArray("groups")?:JSONArray()
        val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
            val path=it.getJSONArray("path");path.length()==3 && path.getString(0)=="options" && path.getString(1)=="props" && path.getString(2)=="sources"
        }
        val source=if(group==null)data.getJSONObject("options").getJSONObject("props").getJSONArray("sources").getJSONObject(selected)
        else {val order=group.getJSONArray("order");require(order.length()==members.length());JSONObject(String(load(order.getString(selected)),Charsets.UTF_8))}
        require(EditorRecovery.fingerprint(OperationWorkOrderSources.metadata(source))==EditorRecovery.fingerprint(members.getJSONObject(selected)))
        return header.put("operationWorkOrderSource",source)
    }

    /** Open one frozen source. Only creation also reads complete template bodies. */
    fun operationInspection(envelope:JSONObject,sourceId:String,values:JSONObject?,load:(String)->ByteArray):JSONObject {
        val header=moduleHeader(envelope,false,load)
        return OperationInspectionIndex.open(envelope,header,sourceId,values,load)
    }    fun operationSnag(envelope:JSONObject,sourceId:String,values:JSONObject?,load:(String)->ByteArray):JSONObject {
        val header=moduleHeader(envelope,false,load)
        return OperationSnagIndex.open(envelope,header,sourceId,values,load)
    }
    fun operationStock(envelope:JSONObject,sourceId:String,values:JSONObject?,load:(String)->ByteArray):JSONObject {
        val header=moduleHeader(envelope,false,load)
        return OperationStockIndex.open(envelope,header,sourceId,values,load)
    }
    fun operationStructure(envelope:JSONObject,sourceId:String?,body:Boolean,load:(String)->ByteArray):JSONObject {
        val header=moduleHeader(envelope,false,load);val module=requireNotNull(OperationStructureWorkspaces.id(header.optString("module")))
        if(sourceId==null || !body)return header
        val id=OperationStructureSources.locator(module.second,sourceId);require(id.entity==module.first)
        val creation=id.mode==OperationStructureSources.CREATION;val field=if(creation)"creations" else "sources"
        val members=header.optJSONArray(if(creation)"operationStructureCreations" else "operationStructureMembers")?:return header
        val selected=(0 until members.length()).singleOrNull {i->val target=members.getJSONObject(i).getJSONObject("target");target.getString("planId")==id.planId && if(creation)target.isNull("recordId") else target.optString("recordId")==id.recordId}?:return header
        val groups=envelope.optJSONArray("groups")?:JSONArray();val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {val path=it.getJSONArray("path");(0 until path.length()).map(path::getString)==listOf("options","props",field)}
        val source=if(group==null)data(envelope).getJSONObject("options").getJSONObject("props").getJSONArray(field).getJSONObject(selected) else {
            val order=group.getJSONArray("order");require(order.length()==members.length());JSONObject(String(load(order.getString(selected)),Charsets.UTF_8))
        }
        require(EditorRecovery.fingerprint(OperationStructureSources.metadata(source))==EditorRecovery.fingerprint(members.getJSONObject(selected)))
        return header.put("operationStructureSource",source)
    }
    fun operationPlan(envelope:JSONObject,sourceId:String?,body:Boolean,load:(String)->ByteArray):JSONObject {
        val header=moduleHeader(envelope,false,load);require(OperationPlanWorkspaces.id(header.optString("module"))!=null)
        if(sourceId==null || !body)return header
        val (operation,record)=OperationPlanSources.locator(sourceId)
        val creation=operation==OperationPlanSources.CREATE;val member=if(creation)"operationPlanCreations" else "operationPlanMembers"
        val field=if(creation)"creations" else "sources";val identity=OperationPlanSources.identity(operation)
        val members=header.optJSONArray(member)?:return header
        val selected=(0 until members.length()).singleOrNull {members.getJSONObject(it).getString("kind")==when(operation) {OperationPlanSources.CREATE->"creation";OperationPlanSources.REVISE,OperationPlanSources.STATUS->"plan";else->"revision"} && members.getJSONObject(it).getJSONObject("target").optString(identity)==record}?:return header
        val data=data(envelope);val groups=envelope.optJSONArray("groups")?:JSONArray()
        fun bodyAt(field:String,index:Int,count:Int):JSONObject {
            val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                val path=it.getJSONArray("path");path.length()==3 && path.getString(0)=="options" && path.getString(1)=="props" && path.getString(2)==field
            }
            if(group==null)return data.getJSONObject("options").getJSONObject("props").getJSONArray(field).getJSONObject(index)
            val order=group.getJSONArray("order");require(order.length()==count)
            return JSONObject(String(load(order.getString(index)),Charsets.UTF_8))
        }
        val source=bodyAt(field,selected,members.length())
        require(EditorRecovery.fingerprint(OperationPlanSources.metadata(source))==EditorRecovery.fingerprint(members.getJSONObject(selected)))
        header.put("operationPlanSource",source)

        return header
    }

    fun operationHandover(envelope:JSONObject,sourceId:String?,body:Boolean,load:(String)->ByteArray):JSONObject {
        val header=moduleHeader(envelope,false,load);require(OperationHandoverWorkspaces.id(header.optString("module"))!=null)
        if(sourceId==null || !body)return header
        val (operation,record)=OperationHandoverSources.locator(sourceId)
        val creation=operation==OperationHandoverSources.CREATE;val member=if(creation)"operationHandoverCreations" else "operationHandoverMembers"
        val field=if(creation)"creations" else "sources";val identity=if(creation)"planId" else "handoverId"
        val members=header.optJSONArray(member)?:return header
        val selected=(0 until members.length()).singleOrNull {members.getJSONObject(it).getJSONObject("target").optString(identity)==record}?:return header
        val data=data(envelope);val groups=envelope.optJSONArray("groups")?:JSONArray()
        fun bodyAt(field:String,index:Int,count:Int):JSONObject {
            val group=(0 until groups.length()).map {groups.getJSONObject(it)}.singleOrNull {
                val path=it.getJSONArray("path");path.length()==3 && path.getString(0)=="options" && path.getString(1)=="props" && path.getString(2)==field
            }
            if(group==null)return data.getJSONObject("options").getJSONObject("props").getJSONArray(field).getJSONObject(index)
            val order=group.getJSONArray("order");require(order.length()==count)
            return JSONObject(String(load(order.getString(index)),Charsets.UTF_8))
        }
        val source=bodyAt(field,selected,members.length())
        require(EditorRecovery.fingerprint(OperationHandoverSources.metadata(source))==EditorRecovery.fingerprint(members.getJSONObject(selected)))
        header.put("operationHandoverSource",source)
        if(creation) {
            val templates=header.getJSONArray("operationHandoverTemplates");val bodies=JSONArray()
            for(index in 0 until templates.length()) {
                val template=bodyAt("templates",index,templates.length())
                require(EditorRecovery.fingerprint(OperationHandoverSources.templateMetadata(template))==EditorRecovery.fingerprint(templates.getJSONObject(index)))
                bodies.put(template)
            }
            header.put("operationHandoverTemplateBodies",bodies)
        }
        return header
    }

    // A stable message ID anchors each older page even if new messages arrive.
    // Never use an offset supplied by a different conversation or account.
    fun history(envelope:JSONObject, before:String?, number:String?, limit:Int, load:(String)->ByteArray):JSONObject {
        require(limit in 1..200)
        val group=if(envelope.optString("format")==MARK) {
            val groups=envelope.getJSONArray("groups")
            (0 until groups.length()).map { groups.getJSONObject(it) }.singleOrNull {
                val path=it.getJSONArray("path")
                path.length()==1 && path.getString(0)=="rows"
            }
        } else null
        val positions=group?.optJSONObject("positions")
        val legacy=if(positions==null) join(envelope,0,Int.MAX_VALUE,load).optJSONArray("rows") else null
        val order=group?.getJSONArray("order")
        val size=legacy?.length() ?: order?.length() ?: 0
        fun at(i:Int):JSONObject {
            require(i in 0 until size)
            return legacy?.getJSONObject(i) ?: JSONObject(String(load(requireNotNull(order).getString(i)),Charsets.UTF_8))
        }
        fun find(field:String,key:String):Int {
            val i=positions?.optInt(key,-1) ?: (0 until size).indexOfFirst { at(it).optString(field)==key }
            require(i>=0 && at(i).getString(field)==key)
            return i
        }
        if(number!=null) {
            val i=positions?.optInt(number,-1) ?: (0 until size).indexOfFirst { at(it).optString("wa_id")==number }
            if(i<0) return JSONObject()
            val row=at(i)
            require(row.getString("wa_id")==number)
            return JSONObject().put("contact",row)
        }
        val end=before?.let { find("id",it) } ?: size
        val start=maxOf(0,end-limit)
        val rows=JSONArray((start until end).map { at(it) })
        val result=JSONObject().put("rows",rows)
        if(start>0) result.put("before",rows.getJSONObject(0).getString("id"))
        return result
    }

    fun join(envelope: JSONObject, offset: Int, limit: Int, load: (String) -> ByteArray, query:DirectoryQuery?=null): JSONObject {
        require(offset >= 0 && limit > 0)
        if(OperationStockIndex.present(envelope))return OperationStockIndex.join(envelope,load)
        if(OperationInspectionIndex.present(envelope))return OperationInspectionIndex.join(envelope,load)
        if(OperationSnagIndex.present(envelope))return OperationSnagIndex.join(envelope,load)
        if (envelope.optString("format") != MARK) {
            query?.prepare(envelope.optJSONObject("options")?.optJSONObject("props"))
            if (limit != Int.MAX_VALUE || offset != 0) envelope.optJSONArray("rows")?.let { list ->
                val end = (list.length()-offset).coerceAtLeast(0)
                envelope.put("rows",JSONArray((maxOf(0,end-limit) until end).map { list.get(it) }))
            }
            return envelope
        }
        val doc = envelope.getJSONObject("data")
        val groups = envelope.getJSONArray("groups")
        query?.prepare(doc.optJSONObject("options")?.optJSONObject("props"))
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
            val directory=group.optJSONArray("directory")
            val rowPath=(0 until path.length()).map {path.getString(it)}
            if(query!=null && directory!=null)require(directory.length()==order.length())
            val projection=query?.projection(rowPath,directory)
            if(projection!=null) {
                parent.remove(name)
                parent.put(projection.first,projection.second)
                continue
            }
            val indices=if(query!=null && directory!=null){
                query.select(rowPath,directory)
            }else if(query!=null && path.length()==1 && name=="batches")emptyList() else start until end
            for (index in indices) {
                val bytes = load(order.getString(index))
                values.put(JSONObject(String(bytes,Charsets.UTF_8)))
            }
            parent.put(name,values)
        }
        return doc
    }

    fun replace(db: SQLiteDatabase, family: Int, id: String, rows: Map<String,ByteArray>,
                seal: (String,ByteArray) -> ByteArray, retained:Set<String> = rows.keys) {
        val key = LocalWork.digest(id)
        val args = arrayOf(family.toString(),key)
        val known = mutableSetOf<String>()
        db.rawQuery("SELECT revision FROM item_versions WHERE family=? AND parent=?",args).use {
            while (it.moveToNext()) known.add(it.getString(0))
        }
        require(rows.keys.all { it in retained })
        check(retained.all { it in known || it in rows }) { "Offline record missing" }
        db.compileStatement("INSERT INTO item_versions VALUES (?,?,?,?)").use { stmt ->
            for ((revision,body) in rows) {
                if (revision in known) continue
                stmt.bindLong(1,family.toLong())
                stmt.bindString(2,key)
                stmt.bindString(3,revision)
                stmt.bindBlob(4,seal("$id:item:$revision",body))
                stmt.execute()
            }
        }
        for (obsolete in known-retained)
            db.delete("item_versions","family=? AND parent=? AND revision=?",args + obsolete)
    }
}
