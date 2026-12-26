package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import android.webkit.CookieManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** All signaling uses the authenticated, fixed-origin Business OS API. */
internal class NativeCallApi(context: Context, private val connectionId: String,
                             private val callOwner: String? = null) {
    private val app = context.applicationContext
    private val origin = context.getString(R.string.business_os_origin)
    private val endpoint = origin + "/api/whatsapp/calling"

    class Failure(val status: Int, message: String, val apiResponse: Boolean = false) : Exception(message)

    companion object {
        /** The exact request guard also applies while reading local chunks.
         * A still-signed-in session alone cannot keep a revoked upload alive. */
        internal fun writeUpload(upload:SiteUpload,data:JSONObject,stream:java.io.OutputStream,sessionCurrent:()->Boolean,guarded:()->Unit) {
            upload.write(data,stream) {guarded();sessionCurrent()}
        }
    }

    fun get(action: String, vararg params: Pair<String, String>): JSONObject {
        val target = Uri.parse(endpoint).buildUpon()
            .appendQueryParameter("connectionId", connectionId)
            .appendQueryParameter("action", action)
        params.forEach { (key, value) -> target.appendQueryParameter(key, value) }
        return request(target.build().toString(), null)
    }

    fun post(action: String, vararg params: Pair<String, String>): JSONObject {
        val data = JSONObject().put("action", action).put("connectionId", connectionId)
        params.forEach { (key, value) -> data.put(key, value) }
        return request(endpoint, data)
    }

    fun ringEvents(): org.json.JSONArray {
        val expected = AndroidAlertRegistration.incomingOwner(app) ?: throw Failure(403, "Alerts disabled")
        if (ChatFiles.scope(app) != expected) return org.json.JSONArray()
        val target = Uri.parse(endpoint).buildUpon().appendQueryParameter("connectionId", connectionId)
            .appendQueryParameter("action", "events").build().toString()
        val result = NativeCallApi(app, connectionId, expected).request(target, null, 2500, previewOnly = true)
        if (AndroidAlertRegistration.incomingOwner(app) != expected || ChatFiles.scope(app) != expected ||
            result.optString("mobileScope") != expected) return org.json.JSONArray()
        return result.getJSONArray("events")
    }

    fun decline(call: String) {
        val expected = AndroidAlertRegistration.incomingOwner(app) ?: throw Failure(403, "Alerts disabled")
        val client = NativeCallApi(app, connectionId, expected)
        if (ChatFiles.scope(app) != expected) client.get("events")
        client.post("reject", "callId" to call)
    }

    fun inbox(number: String, before:String="",page:Int=1): JSONObject {
        if(number.isNotBlank()){
            val url=Uri.parse("$origin/api/mobile/history").buildUpon()
                .appendQueryParameter("connectionId",connectionId).appendQueryParameter("waId",number)
            if(before.isNotEmpty())url.appendQueryParameter("before",before)
            return request(url.build().toString(),null,12000)
        }
        val url = Uri.parse("$origin/api/whatsapp/inbox").buildUpon()
            .appendQueryParameter("connectionId", connectionId)
            .appendQueryParameter("section", if (number.isBlank()) "inbox" else "thread")
        if (number.isNotBlank()) url.appendQueryParameter("waId", number)
        url.appendQueryParameter("page",page.toString())
        return request(url.build().toString(), null, 8000)
    }

    fun download(scope:String,id:String):ChatFiles.Download {
        val url=Uri.parse("$origin/api/mobile/attachment").buildUpon()
            .appendQueryParameter("connectionId",connectionId).appendQueryParameter("messageId",id)
        PhoneSync.requireEnabled(app)
        val identity=WorkspaceDownload.capture(app,url.toString())
        val cookies=CookieManager.getInstance()
        val session=cookies.getCookie(endpoint)?:throw Failure(401,"Sign in")
        fun current()=scope==identity.owner && identity.current(app) && cookies.getCookie(endpoint)==session &&
            PhoneSync.enabled(app,scope) && ChatAccess.allowed(app,scope,connectionId)
        require(current())
        val key="partial:"+ChatFiles.key(scope,connectionId,id)
        val prefix=LocalWork.bytes(app,key)
        val prior=AttachmentTransfer.validator(prefix)
        val offset=if(prior!=null)requireNotNull(prefix).size-64 else 0
        val http=URL(url.toString()).openConnection() as HttpURLConnection
        try {
            http.instanceFollowRedirects=false
            http.connectTimeout=10000
            http.readTimeout=45000
            http.setRequestProperty("Accept-Encoding","identity")
            if(prior!=null) {
                http.setRequestProperty("Range","bytes=$offset-")
                http.setRequestProperty("If-Range","\"$prior\"")
            }
            require(current())
            http.setRequestProperty("Cookie",session)
            http.setRequestProperty("X-Workspace-Scope",scope)
            require(current())
            val status=http.responseCode
            require(current())
            if(status==416) LocalWork.forget(app,key)
            if(status!=200 && status!=206)throw Failure(status,"File unavailable")
            val type=http.contentType?.substringBefore(';')?:"application/octet-stream"
            require(type!="text/html" && type!="application/json")
            val hash=http.getHeaderField("X-Content-SHA256")
            val bytes=http.inputStream.use { stream ->
                AttachmentTransfer.receive(stream,status,http.contentLengthLong,http.getHeaderField("Content-Range"),
                    hash,prefix,::current,{ partial ->
                        if(app.noBackupFilesDir.usableSpace>64L*1024*1024 && current())
                            LocalWork.saveBytes(app,key,partial)
                    },{if(current())LocalWork.forget(app,key)})
            }
            require(current())
            return ChatFiles.Download(bytes,type,http.getHeaderField("X-Cloud-Copy")=="yes",requireNotNull(hash),identity)
        }finally{http.disconnect()}
    }

    fun preview(kind: String, eventId: String): JSONObject {
        val url = Uri.parse("$origin/api/whatsapp/notification-preview").buildUpon()
            .appendQueryParameter("connectionId", connectionId)
            .appendQueryParameter("kind", kind)
            .appendQueryParameter("eventId", eventId).build()
        return request(url.toString(), null, if (kind == "call") 1200 else 1600, previewOnly = true)
    }

    private val owner by lazy { ChatFiles.scope(app) }
    fun recordingPolicy(call:String): JSONObject {
        check(owner.isNotBlank() && owner == ChatFiles.scope(app))
        val url = Uri.parse("$origin/api/whatsapp/voice").buildUpon()
            .appendQueryParameter("line",connectionId).appendQueryParameter("call",call).appendQueryParameter("notice","quality-v1").build()
        return request(url.toString(),null,3500)
    }

    fun saveAudio(call:String, bytes:ByteArray) {
        val part=java.util.UUID.randomUUID().toString()
        for(attempt in 0..2){
            try {
                savePart(call,bytes,part)
                return
            } catch(e:java.io.IOException){
                if(attempt==2 || !PhoneSync.enabled(app,owner) || owner!=ChatFiles.scope(app))throw e
                Thread.sleep(if(attempt==0) 1500L else 4500L)
            }
        }
    }
    private fun savePart(call:String, bytes:ByteArray,part:String) {
        val cookies = CookieManager.getInstance().getCookie(endpoint)
        check(!cookies.isNullOrBlank() && owner.isNotBlank() && owner==ChatFiles.scope(app))
        PhoneSync.requireEnabled(app)
        val url = Uri.parse("$origin/api/whatsapp/voice").buildUpon().appendQueryParameter("line",connectionId).build()
        val http=URL(url.toString()).openConnection() as HttpURLConnection
        try {
            http.instanceFollowRedirects=false
            http.connectTimeout=8000
            http.readTimeout=30000
            http.requestMethod="POST"
            http.setRequestProperty("Cookie",cookies)
            http.setRequestProperty("Origin",origin)
            http.setRequestProperty("X-Workspace-Scope",owner)
            http.setRequestProperty("X-Voice-Call",call)
            http.setRequestProperty("X-Voice-Part",part)
            http.setRequestProperty("X-Voice-Source","whatsapp")
            http.setRequestProperty("X-Recording-Notice","quality-v1")
            http.setRequestProperty("Content-Type","audio/wav")
            http.doOutput=true
            http.setFixedLengthStreamingMode(bytes.size)
            http.outputStream.use { it.write(bytes) }
            val status=http.responseCode
            if(status in 500..599 || status==408)throw java.io.IOException("Recording delivery interrupted")
            check(status==201)
        } finally { http.disconnect() }
    }
    fun contacts(data: JSONObject, scope:String) =
        request("$origin/api/whatsapp/phonebook",data,15000,scope)

    fun leadAlerts(owner:String,since:Long) =
        request("$origin/api/mobile/lead-alerts?since=$since",null,4000,owner)
    fun uploadDocument(owner:String,kind:String,input:JSONObject,file:SiteUpload?=null,eligible:()->Boolean={true}):JSONObject {
        val row=JSONObject().put("kind",kind).put("input",input)
        fun current()=eligible() && !OperationAdminSources.legacy(row) && OperationSnagCommands.genericAllowed(row,ModuleRuntime.enabled(app)) && OperationStockCommands.genericAllowed(row,ModuleRuntime.enabled(app)) && OperationInspectionCommands.genericAllowed(row,ModuleRuntime.enabled(app)) && OperationStructureCommands.genericAllowed(row,ModuleRuntime.enabled(app)) && OperationPlanCommands.genericAllowed(row,ModuleRuntime.enabled(app)) && OperationHandoverCommands.genericAllowed(row,ModuleRuntime.enabled(app)) && OperationWorkOrderCommands.genericAllowed(row,ModuleRuntime.enabled(app)) && OperationRequestCommands.genericAllowed(row,ModuleRuntime.enabled(app)) && ProjectProcurementCommands.genericAllowed(row,ModuleRuntime.enabled(app)) && CompanySettingsCommands.genericAllowed(row,ModuleRuntime.enabled(app)) && ProjectStageFieldCommands.genericAllowed(row,ModuleRuntime.enabled(app)) && ProjectMaterialTransitionCommands.genericAllowed(row,ModuleRuntime.enabled(app))
        require(current()) {"Field work uses its retained form and original receipt controls. Earlier commands remain saved."}
        return request("$origin/api/mobile/editor",JSONObject().put("owner",owner).put("kind",kind).put("input",input),90000,owner,upload=file,currentGuard=::current)
    }
    fun lookupSiteCommand(owner:String,row:JSONObject,eligible:()->Boolean):JSONObject {
        val endpoint="$origin/api/mobile/editor"
        val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current())
        return request(endpoint,SiteReceiptRecovery.lookup(owner,row),15000,owner,currentGuard=::current)
    }
    fun submitSiteCommand(owner:String,row:JSONObject,file:SiteUpload?,eligible:()->Boolean):JSONObject {
        val endpoint="$origin/api/mobile/editor"
        val source=WorkspaceDownload.capture(app,endpoint)
        val kind=requireNotNull(DocumentSync.siteReceiptKind(row))
        val input=row.getJSONObject("input")
        val id=row.getString("key")
        require(NativeCallUiPolicy.validConnection(id) && row.opt("state")=="sending")
        require(file==null || input.opt("operation")=="curing")
        if(kind=="project-role")require(ModuleRuntime.enabled(app) && ReviewedProjectRole.dispatchable(row) && file==null)
        fun current()=source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        fun send(lookup:Boolean):JSONObject {
            require(current())
            val envelope=JSONObject().put("owner",owner).put("kind",if(lookup)"$kind-receipt" else kind)
                .put("submissionId",id).put("input",input)
            return request(endpoint,envelope,90000,owner,upload=file,currentGuard=::current)
        }
        val result=try { send(false) } catch(error:java.io.IOException) {
            // A receipt for the round alone cannot establish photo delivery.
            if(file!=null)throw error
            send(true)
        }
        return if(DocumentSync.siteAcknowledged(row,result))result else JSONObject().put("ok",false)
    }

    fun operationCreation(owner:String,row:JSONObject,claim:String,eligible:()->Boolean):JSONObject {
        require(OperationCreation.dispatchable(row,claim) && OperationHandoverCommands.genericAllowed(row,true) && OperationWorkOrderCommands.genericAllowed(row,true) && OperationRequestCommands.genericAllowed(row,true))
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=source.owner==owner && source.current(app) && ModuleRuntime.enabled(app) &&
            PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The original creation remains saved."}
        val envelope=JSONObject().put("owner",owner).put("kind","record").put("input",row.getJSONObject("input"))
        return request(endpoint,envelope,90000,owner,currentGuard=::current)
    }
    fun reviewedProcurement(owner:String,row:JSONObject,claim:String,eligible:()->Boolean):JSONObject {
        require(ReviewedProcurement.dispatchable(row,claim))
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=source.owner==owner && source.current(app) && ModuleRuntime.enabled(app) &&
            PhoneSync.enabled(app,owner) && ProjectProcurementCommands.legacyAllowed(row,true) && eligible()
        require(current()) {"Workspace or Sync changed. The original procurement draft remains saved."}
        val envelope=JSONObject().put("owner",owner).put("kind","site").put("input",row.getJSONObject("input"))
        return request(endpoint,envelope,90000,owner,currentGuard=::current)
    }
    fun projectSchedule(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false):JSONObject {
        require(NativeCallUiPolicy.validConnection(submissionId) && ProjectScheduleCommands.valid(input))
        return request("$origin/api/mobile/editor",ProjectScheduleCommands.envelope(owner,input,submissionId,receiptOnly),if(receiptOnly)15000 else 90000,owner)
    }
    fun projectGate(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false):JSONObject =
        request("$origin/api/mobile/editor",ProjectGateCommands.envelope(owner,input,submissionId,receiptOnly),if(receiptOnly)15000 else 90000,owner)
    fun projectStageLifecycle(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,
                              eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor"
        val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The original stage choice remains saved."}
        return request(endpoint,ProjectStageLifecycleCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun companySettings(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original settings values remain saved."}
        return request(endpoint,CompanySettingsCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun operationRequest(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=ModuleRuntime.enabled(app) && source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original request inputs remain saved."}
        return request(endpoint,OperationRequestCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun operationWorkOrder(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=ModuleRuntime.enabled(app) && source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original work order inputs remain saved."}
        return request(endpoint,OperationWorkOrderCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun operationStock(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=ModuleRuntime.enabled(app) && source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original stock fields remain saved."}
        return request(endpoint,OperationStockCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun operationInspection(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=ModuleRuntime.enabled(app) && source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original inspection fields remain saved."}
        return request(endpoint,OperationInspectionCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun operationAdmin(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        require(OperationAdminSources.validId(submissionId))
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=ModuleRuntime.enabled(app) && source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The administration original remains saved."}
        val body=OperationAdminSources.envelope(owner,input,submissionId,receiptOnly)
        return request(endpoint,body,if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun operationSnag(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=ModuleRuntime.enabled(app) && source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original snag fields remain saved."}
        return request(endpoint,OperationSnagCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun operationStructure(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=ModuleRuntime.enabled(app) && source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original structure fields remain saved."}
        return request(endpoint,OperationStructureCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun operationPlan(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=ModuleRuntime.enabled(app) && source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original plan inputs remain saved."}
        return request(endpoint,OperationPlanCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun operationHandover(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=ModuleRuntime.enabled(app) && source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original handover inputs remain saved."}
        return request(endpoint,OperationHandoverCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun projectProcurement(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original procurement inputs remain saved."}
        return request(endpoint,ProjectProcurementCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun projectMaterialTransition(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original material inputs remains saved."}
        return request(endpoint,ProjectMaterialTransitionCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun projectMarketplaceRequest(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original supplier quote remains saved."}
        return request(endpoint,ProjectMarketplaceRequestCommands.envelope(owner,input,submissionId,receiptOnly),
            if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun projectStageQc(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,file:SiteUpload?=null,eligible:()->Boolean={true}):JSONObject {
        val envelope=ProjectStageQcCommands.envelope(owner,input,submissionId,receiptOnly)
        require(if(receiptOnly)file==null else (input.getJSONObject("values").getJSONObject("photo").getString("kind")=="upload")== (file!=null))
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The original QC finding and photograph remain retained."}
        return request(endpoint,envelope,if(receiptOnly)15000 else 90000,owner,upload=file,currentGuard=::current)
    }
    fun projectStageField(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,file:SiteUpload?=null,eligible:()->Boolean={true}):JSONObject {
        val envelope=ProjectStageFieldCommands.envelope(owner,input,submissionId,receiptOnly)
        val uses=ProjectStageFieldCommands.usesPhoto(ProjectStageFieldCommands.target(input),input.getJSONObject("values").getString("action"))
        val selected=input.getJSONObject("values").optJSONObject("photo")
        require(if(receiptOnly)file==null else (uses && selected?.optString("kind")=="upload")== (file!=null))
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The original field form and retained evidence remain saved."}
        return request(endpoint,envelope,if(receiptOnly)15000 else 90000,owner,upload=file,currentGuard=::current)
    }
    fun projectDailyReport(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean=false,eligible:()->Boolean={true}):JSONObject {
        val endpoint="$origin/api/mobile/editor";val source=WorkspaceDownload.capture(app,endpoint)
        fun current()=source.owner==owner && source.current(app) && PhoneSync.enabled(app,owner) && eligible()
        require(current()) {"Workspace or Sync changed. The exact original daily report remains saved."}
        return request(endpoint,ProjectDailyReportCommands.envelope(owner,input,submissionId,receiptOnly),if(receiptOnly)15000 else 90000,owner,currentGuard=::current)
    }
    fun module(owner:String,name:String,version:String,inventory:JSONObject?=null):JSONObject {
        val format=if(name=="quotations")"&format=quotation-directory-v1" else ""
        return request("$origin/api/mobile/modules?module=$name&version=$version$format",inventory,
            if(name in ModuleRuntime.registers || name in setOf("gst","leads","sites","payments","operations","quotations") ||
                LeadWorkspaces.id(name)!=null || ProjectWorkspaces.id(name)!=null || QuotationWorkspaces.id(name)!=null || OperationWorkspaces.id(name)!=null)60000 else 20000,owner)
    }

    fun quotationOptions(owner:String,version:String) =
        request("$origin/api/mobile/quotation-options?version=$version",null,10000,owner)
    // No workspace payload before the installation has a verified consent key.
    fun identify() = request("$origin/api/mobile/sync", null, 8000, identityOnly = true).getString("scope")
    fun workspace() = request("$origin/api/mobile/workspace", null, 10000)
    fun editScope() = request("$origin/api/mobile/sync",null,8000).getString("scope")
    fun uploadEdit(edit: JSONObject):Boolean {
        fun current()=!OperationHandoverCommands.legacyEdit(edit.optString("kind")) && (!ModuleRuntime.enabled(app) || edit.optString("kind")!="organization_quotation_settings")
        require(current()) {"Earlier settings and handover edits remain held. Use their retained original review controls."}
        return request("$origin/api/mobile/sync",edit,14000,edit.getString("scope"),currentGuard=::current).optBoolean("saved")
    }

    fun reply(to: String, body: String, scope: String? = null, replyToId:String = ""): Boolean {
        val data = JSONObject().put("connectionId", connectionId).put("messageType", "text")
            .put("to", "+$to").put("body", body)
        PhoneOutbox.attachParent(data,replyToId)
        return request("$origin/api/whatsapp/messages", data, 4000, scope).optBoolean("sent")
    }

    private fun request(target: String, data: JSONObject?, timeout: Int? = null, scope: String? = null,
                        previewOnly: Boolean = false, identityOnly: Boolean = false, upload:SiteUpload?=null,
                        currentGuard:(()->Boolean)?=null): JSONObject {
        val uri = Uri.parse(target)
        val expected = callOwner?.takeIf { uri.path == "/api/whatsapp/calling" }
        val bound = ChatFiles.scope(app)
        // After a cold start only a read-only, authenticated request may restore
        // the previously registered owner. POSTs always require a bound session.
        val restore = expected != null && !previewOnly && data == null && bound.isEmpty() &&
            uri.getQueryParameter("action") in setOf("ice", "events") &&
            AndroidAlertRegistration.incomingOwner(app) == expected
        if (expected != null && !restore && (expected.isBlank() || expected != bound))
            throw Failure(409, "Sign in to the original workspace to answer this call.")
        val identifying = identityOnly && data == null && bound.isEmpty() && target == "$origin/api/mobile/sync"
        if (identityOnly && !identifying) throw Failure(409, "Workspace already identified.")
        if (!restore && !identifying) PhoneSync.requireEnabled(app)
        val cookies = CookieManager.getInstance()
        val session = cookies.getCookie(endpoint)
        if (session.isNullOrBlank()) throw Failure(401, "Sign in again")
        fun guarded() {if(currentGuard?.invoke()==false)throw Failure(409,"Workspace or permission changed. The original stage choice remains saved.")}
        guarded()
        val connection = URL(target).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = timeout ?: 12000
            connection.readTimeout = timeout ?: 20000
            connection.setRequestProperty("Cookie", session)
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Origin", origin)
            if (expected != null) connection.setRequestProperty("X-Workspace-Scope", expected)
            if ((uri.path == "/api/mobile/quotation-options" || uri.path == "/api/mobile/modules") || uri.path == "/api/mobile/lead-alerts" || uri.path == "/api/mobile/editor") {
                if (scope.isNullOrBlank() || scope != bound) throw Failure(403,"Workspace changed.")
                connection.setRequestProperty("X-Workspace-Scope",scope)
                if (uri.path == "/api/mobile/modules") connection.setRequestProperty("X-Device-Directory","1")
                if (uri.path == "/api/mobile/modules" && uri.getQueryParameter("module")=="gst") connection.setRequestProperty("X-Device-GST-History","1")
                if (uri.path == "/api/mobile/modules" && uri.getQueryParameter("module")=="leads") connection.setRequestProperty("X-Device-Activities","1")
                if (uri.path == "/api/mobile/editor") connection.setRequestProperty("X-Business-Editor","1")
            }
            if (data != null) {
                connection.requestMethod = "POST"
                val replyBody = if (upload == null && target == "$origin/api/whatsapp/messages")
                    data.toString().toByteArray(Charsets.UTF_8)
                else null
                if (scope != null) {
                    connection.setRequestProperty("X-Workspace-Scope", scope)
                    connection.setFixedLengthStreamingMode(upload?.length(data) ?: replyBody?.size ?: data.toString().toByteArray().size)
                }
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", upload?.type ?: "application/json")
                guarded()
                if (replyBody != null)
                    writeRequestBody({ connection.outputStream }, replyBody, ::guarded)
                else if(upload==null)connection.outputStream.use { guarded();it.write(data.toString().toByteArray(Charsets.UTF_8)) }
                else {
                    require(target=="$origin/api/mobile/editor" && scope==bound && bound.isNotEmpty())
                    connection.outputStream.use { stream ->
                        writeUpload(upload,data,stream,{
                            cookies.getCookie(endpoint)==session && ChatFiles.scope(app)==bound && PhoneSync.enabled(app,bound)
                        },::guarded)
                    }
                }
            }
            val status = connection.responseCode
            guarded()
            val input = if (status in 200..299) connection.inputStream else connection.errorStream
            // A cancelled request from the previous account must not replace a
            // newer WebView login with its refreshed cookies or call response.
            if (cookies.getCookie(endpoint) != session) throw Failure(409, "Your session changed. Refresh the conversation.")
            // An optional preview can outlive its alert budget. Never let it replace
            // the stored login or detach Sync from its verified scope.
            val jsonResponse = connection.contentType?.substringBefore(';')?.trim()
                ?.equals("application/json", ignoreCase = true) == true
            if (previewOnly) {
                val body = input?.bufferedReader()?.use { it.readText() } ?: "{}"
                if (status !in 200..299) throw Failure(status, "Preview unavailable",
                    jsonResponse && runCatching { JSONObject(body) }.isSuccess)
                val preview = JSONObject(body)
                if (cookies.getCookie(endpoint) != session) throw Failure(409, "Sign-in changed")
                return preview
            }
            // The trusted server may refresh the existing session cookie.
            val refreshedCookies=connection.headerFields.entries
                .filter { it.key?.equals("Set-Cookie", true) == true }
                .flatMap { it.value }
            val parsed = runCatching { JSONObject(input?.bufferedReader()?.use { it.readText() } ?: "{}") }
            val result = parsed.getOrDefault(JSONObject())
            val verifiedScope = if (uri.path == "/api/mobile/sync" && data != null) null
                else NativeSessionBinding.scope(uri.path.orEmpty(), result)
            if (identifying && status in 200..299 &&
                (verifiedScope == null || ChatFiles.scope(app).isNotEmpty()))
                throw Failure(409, "Workspace changed.")
            if (uri.path == "/api/mobile/workspace" && status in 200..299 &&
                (verifiedScope != bound || bound != ChatFiles.scope(app) || !PhoneSync.enabled(app, bound)))
                throw Failure(409, "Workspace changed.")
            if (cookies.getCookie(endpoint) != session) throw Failure(409, "Sign-in changed")
            guarded()
            if ((uri.path == "/api/mobile/quotation-options" || uri.path == "/api/mobile/modules") && status in 200..299 &&
                (verifiedScope != bound || bound != ChatFiles.scope(app) || !PhoneSync.enabled(app, bound)))
                throw Failure(409, "Workspace changed.")
            if (expected != null && status in 200..299) {
                if ((verifiedScope != null && verifiedScope != expected) ||
                    (restore && (verifiedScope != expected || AndroidAlertRegistration.incomingOwner(app) != expected)) ||
                    !PhoneSync.enabled(app, expected)) throw Failure(403, "Sign in to the original workspace.")
            }
            refreshedCookies.forEach { value -> cookies.setCookie(endpoint, value) }
            if (status !in 200..299) {
                val safe = result.optString("message").take(180).ifBlank { "Calling request failed ($status)" }
                throw Failure(status, safe, jsonResponse && parsed.isSuccess)
            }
            val refreshed=cookies.getCookie(endpoint).orEmpty()
            if(verifiedScope!=null && (uri.path != "/api/whatsapp/calling" || verifiedScope == (expected ?: bound)) &&
                NativeSessionBinding.matches(session,refreshedCookies,refreshed)) {
                // Only a successful authenticated identity-bearing response may
                // rebind storage after token rotation. Compare the exact cookie
                // transition so an unrelated login never inherits this scope.
                val localSession=LocalWork.session(app)
                if(cookies.getCookie(endpoint)==refreshed) {
                    ChatFiles.bind(app,verifiedScope,localSession)
                    if (bound == verifiedScope)
                        AndroidAlertRegistration.advanceVerifiedSession(app, verifiedScope, LocalWork.digest(session), localSession)
                }
            }
            if (restore && ChatFiles.scope(app) != expected) throw Failure(409, "Sign in again to answer calls.")
            return result
        } finally { connection.disconnect() }
    }
}
