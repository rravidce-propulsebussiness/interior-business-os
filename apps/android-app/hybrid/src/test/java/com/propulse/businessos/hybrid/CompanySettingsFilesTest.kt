package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class CompanySettingsFilesTest {
    private val f=SettingsFixture
    private val target=f.target("branding")
    private val field="logoDataUri"
    private val bytes=ByteArray(CompanySettingsFiles.CHUNK+7){(it%251).toByte()}
    private fun selection(name:String="Original 保留 😀.png",size:Int=bytes.size)=JSONObject().put("key",f.operation).put("name",name).put("mime","image/png").put("byteSize",size).put("sha256",CompanySettingsFiles.digest(bytes)).put("preparedHash",JSONObject.NULL)
    private fun manifest()=CompanySettingsFiles.document(f.owner,f.menu,target,field,selection(),JSONObject())
    private fun read(data:JSONObject,grant:CompanySettingsSources.Grant=f.grant(target))=CompanySettingsDrafts.Read(f.storage(target),data,f.queueKey,JSONObject(),CompanySettingsSources.Snapshot(grant,mapOf(f.moduleKey to "e".repeat(64))),f.stamps(data))
    private fun begin():Pair<JSONObject,JSONObject> {
        val raw=f.raw(f.values("branding"),target);val manifest=manifest();val read=read(raw)
        return CompanySettingsFiles.begin(read,target,f.token(raw,grant=read.proof.grant),f.values("branding"),field,manifest,JSONObject()) to manifest
    }
    private fun complete(manifest:JSONObject):JSONObject {
        val first=CompanySettingsFiles.append(manifest,0,bytes.copyOfRange(0,CompanySettingsFiles.CHUNK),null)
        val last=CompanySettingsFiles.append(first.manifest,1,bytes.copyOfRange(CompanySettingsFiles.CHUNK,bytes.size),null)
        return CompanySettingsFiles.seal(last.manifest){if(it==0)first.chunk else last.chunk}
    }
    @Test fun originalSelectionIsDurableBeforePreparationAndPartialImportCannotSilentlySubmitOldImage() {
        val (raw,manifest)=begin();val descriptors=JSONObject().put(field,CompanySettingsFiles.descriptor(manifest));val grant=f.grant(target)
        val shown=CompanySettingsDrafts.view(f.storage(target),raw,grant,f.evidence(raw,grant=grant),descriptors)
        assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));assertEquals("Original 保留 😀.png",shown.getJSONObject("attachments").getJSONObject(field).getString("name"))
        val edited=f.copy(raw.getJSONObject("slot").getJSONObject("values")).put("defaultTerms","More raw terms 保留")
        val next=CompanySettingsDrafts.save(f.storage(target),target,raw,grant,f.evidence(raw,grant=grant),f.token(raw,grant=grant),edited,descriptors)
        assertTrue(next.getJSONObject("slot").getJSONObject("attachments").has(field));assertFalse(CompanySettingsFiles.ready(next.getJSONObject("slot"),descriptors))
        assertThrows(Exception::class.java){f.pending(next,files=descriptors)}
    }
    @Test fun committedChunkLostReplyResumesSameOriginalAndRejectsDifferentBytesOrRetargeting() {
        val manifest=manifest();val first=CompanySettingsFiles.append(manifest,0,bytes.copyOfRange(0,CompanySettingsFiles.CHUNK),null)
        assertTrue(CompanySettingsFiles.append(first.manifest,0,bytes.copyOfRange(0,CompanySettingsFiles.CHUNK),first.chunk).already)
        assertThrows(Exception::class.java){CompanySettingsFiles.append(first.manifest,0,ByteArray(CompanySettingsFiles.CHUNK){1},first.chunk)}
        assertThrows(Exception::class.java){CompanySettingsFiles.append(manifest,1,bytes.copyOfRange(CompanySettingsFiles.CHUNK,bytes.size),null)}
        assertThrows(Exception::class.java){CompanySettingsFiles.document(f.owner,f.menu,target.copy(version=4),field,selection(),first.manifest)}
        assertThrows(Exception::class.java){CompanySettingsFiles.document(f.owner,f.menu,target,"coverImageDataUri",selection(),first.manifest)}
        val restored=CompanySettingsFiles.document(f.owner,f.menu,target,field,selection(),first.manifest);assertEquals(CompanySettingsFiles.CHUNK,restored.getInt("bytes"))
        val last=CompanySettingsFiles.append(restored,1,bytes.copyOfRange(CompanySettingsFiles.CHUNK,bytes.size),null)
        val sealed=CompanySettingsFiles.seal(last.manifest){if(it==0)first.chunk else last.chunk};assertTrue(sealed.getBoolean("complete"));assertEquals(bytes.size,sealed.getInt("bytes"))
        assertThrows(Exception::class.java){CompanySettingsFiles.seal(last.manifest){f.copy(if(it==0)first.chunk else last.chunk).put("sha256","0".repeat(64))}}
    }
    @Test fun preparingUriRequiresTheCompleteOriginalAndCannotChangeAnotherRawFieldOrUseOrdinarySave() {
        val (raw,manifest)=begin();val sealed=complete(manifest);val descriptors=JSONObject().put(field,CompanySettingsFiles.descriptor(sealed));val read=read(raw)
        val values=f.copy(raw.getJSONObject("slot").getJSONObject("values")).put(field,"data:image/png;base64,AAAA")
        val token=f.token(raw,grant=read.proof.grant)
        assertThrows(Exception::class.java){CompanySettingsFiles.prepare(read,target,token,field,f.operation,values,JSONObject().put(field,CompanySettingsFiles.descriptor(manifest)))}
        assertThrows(Exception::class.java){CompanySettingsFiles.prepare(read,target,token,field,f.operation,f.copy(values).put("prefix","OTHER"),descriptors)}
        assertThrows(Exception::class.java){CompanySettingsDrafts.save(f.storage(target),target,raw,read.proof.grant,f.evidence(raw,grant=read.proof.grant),token,values,descriptors)}
        val next=CompanySettingsFiles.prepare(read,target,token,field,f.operation,values,descriptors)
        val descriptor=CompanySettingsFiles.descriptor(sealed,next.getJSONObject("slot").getJSONObject("attachments").getJSONObject(field));assertEquals(CompanySettingsFiles.digest(values.getString(field).toByteArray()),descriptor.getString("preparedHash"))
        val ready=JSONObject().put(field,descriptor);assertTrue(CompanySettingsFiles.ready(next.getJSONObject("slot"),ready));val pending=f.pending(next,files=ready)
        assertTrue(CompanySettingsCancellation.neverDispatched(pending.data,pending.row));assertFalse(pending.row.has("file"));f.same(values,pending.row.getJSONObject("input").getJSONObject("values"))
        val shown=CompanySettingsCancellation.inspect(pending.data,pending.row,f.stamps(pending.data,true));f.same(ready,shown.getJSONObject("attachments"))
    }
    @Test fun explicitClearDropsOnlySelectionAndArchiveRetainsEveryOriginalBinding() {
        val (raw,manifest)=begin();val read=read(raw);val token=f.token(raw,grant=read.proof.grant);val descriptors=JSONObject().put(field,CompanySettingsFiles.descriptor(manifest))
        val cleared=CompanySettingsFiles.prepare(read,target,token,field,f.operation,f.values("branding"),descriptors,true)
        assertFalse(cleared.getJSONObject("slot").has("attachments"));assertEquals(0,manifest.getInt("bytes"));assertEquals("Original 保留 😀.png",manifest.getJSONObject("selection").getString("name"))
        val current=target.copy(version=4);val grant=f.grant(current);val restarted=CompanySettingsDrafts.restart(f.storage(target),current,raw,grant,f.evidence(raw,grant=grant),f.token(raw,grant=grant),f.request,requireNotNull(grant.seed()),true)
        val original=CompanySettingsDrafts.archived(restarted.data,restarted.archiveId,restarted.data.getJSONObject("archives").getJSONObject(restarted.archiveId),requireNotNull(restarted.archive))
        f.same(raw.getJSONObject("slot").getJSONObject("attachments"),original.getJSONObject("attachments"));assertFalse(restarted.data.getJSONObject("slot").has("attachments"))
    }
    @Test fun originalBoundsAndPreparedBindingCannotBeForgedByNullFieldsOrMalformedMetadata() {
        assertThrows(Exception::class.java){CompanySettingsFiles.document(f.owner,f.menu,target,field,selection(size=CompanySettingsFiles.MAX_BYTES+1),JSONObject())}
        for(changed in listOf(selection().put("mime","image/webp"),selection().put("byteSize",1.0),selection().put("name","bad\u0000name"),selection().put("preparedHash","0".repeat(64))))assertThrows(Exception::class.java){CompanySettingsFiles.document(f.owner,f.menu,target,field,changed,JSONObject())}
        val (raw,manifest)=begin();val descriptor=CompanySettingsFiles.descriptor(complete(manifest)).put("preparedHash","0".repeat(64))
        assertFalse(CompanySettingsFiles.ready(raw.getJSONObject("slot"),JSONObject().put(field,descriptor)))
        assertThrows(Exception::class.java){CompanySettingsFiles.partKey("original",62)}
        assertEquals(61,CompanySettingsFiles.partKey("original",61).substringAfterLast(':').toInt())
    }
}
