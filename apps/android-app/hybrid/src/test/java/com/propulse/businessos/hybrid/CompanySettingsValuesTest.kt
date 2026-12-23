package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class CompanySettingsValuesTest {
    private val f=SettingsFixture
    @Test fun sixCanonicalSectionsKeepExactRawFormsAndBindReceiptRecordAndNextVersion() {
        for(section in CompanySettingsSources.sections) {
            val target=f.target(section);val raw=f.values(section);val before=raw.toString();val input=CompanySettingsCommands.derive(target,raw)
            assertTrue(CompanySettingsCommands.valid(input));assertEquals(before,raw.toString());f.same(raw,input.getJSONObject("values"))
            val data=f.raw(raw,target);val receipt=f.receipt(data);assertTrue(CompanySettingsCommands.receipt(input,f.operation,receipt))
            for(field in listOf("recordId","version")) {
                val changed=f.copy(receipt);changed.getJSONObject("result").put(field,if(field=="recordId")f.claim else target.version)
                assertFalse(CompanySettingsCommands.receipt(input,f.operation,changed))
            }
            assertFalse(CompanySettingsCommands.receipt(input,f.claim,receipt))
            val changed=f.copy(receipt).put("organizationId",f.claim);assertFalse(CompanySettingsCommands.receipt(input,f.operation,changed))
        }
    }
    @Test fun companyCanonicalizationTrimsOnlyAsciiSpacesAndKeepsOriginalBankText() {
        val raw=f.values().put("pan"," abcde1234f ").put("bankIfsc"," abcd0123456 ").put("bankAccount"," 00123456 ").put("phone","\t 123 \t").put("email","a.b+tag@example.com")
        val canonical=CompanySettingsValues.canonical("company",raw) as JSONObject
        assertEquals("ABCDE1234F",canonical.getString("pan"));assertEquals("ABCD0123456",canonical.getString("bankIfsc"));assertEquals("00123456",canonical.getString("bankAccount"));assertEquals("\t 123 \t",canonical.getString("phone"))
        assertEquals(" 00123456 ",raw.getString("bankAccount"));assertEquals(" abcde1234f ",raw.getString("pan"))
        for((field,value) in listOf("email" to "a..b@example.com","website" to "http://example.com","pin" to "123","bankIfsc" to "BAD","categories" to "unknown")) {
            val invalid=f.copy(raw);if(field=="categories")invalid.put(field,JSONArray().put(value)) else invalid.put(field,value)
            CompanySettingsValues.raw("company",invalid);assertThrows(IllegalArgumentException::class.java){CompanySettingsValues.canonical("company",invalid)}
        }
    }
    @Test fun websiteValidationKeepsValidUnicodePathsButHoldsInvalidHostsAndPortsBeforeDispatch() {
        for(url in listOf("https://example.com/path with spaces", "https://example.com/保留", "https://例子.测试/path", "https://[::1]:443/path", "https://example.com:443", "https:///path", "https://0x7f000001")) {
            val raw=f.values().put("website",url);CompanySettingsValues.canonical("company",raw);assertEquals(url,raw.getString("website"))
        }
        for(url in listOf("https://bad host/path","https://example.com:65536","https://example.com:invalid","https://%GG/path","https://[bad]/path","https://999.999.999.999","https://example.123")) {
            val raw=f.values().put("website",url);CompanySettingsValues.raw("company",raw);assertThrows(IllegalArgumentException::class.java){CompanySettingsValues.canonical("company",raw)}
        }
    }
    @Test fun billingRejectsMismatchedStateAndAsciiTrimDoesNotHideTabs() {
        val raw=f.values("billing").put("gstin"," 29abcde1234f1z5 ")
        assertEquals("29ABCDE1234F1Z5",(CompanySettingsValues.canonical("billing",raw) as JSONObject).getString("gstin"))
        for(changed in listOf(f.copy(raw).put("stateCode","30"),f.copy(raw).put("stateCode"," 29"),f.copy(raw).put("gstin","\t29ABCDE1234F1Z5"))) {
            CompanySettingsValues.raw("billing",changed);assertThrows(IllegalArgumentException::class.java){CompanySettingsValues.canonical("billing",changed)}
        }
    }
    @Test fun presetRetainsInvalidUnusedStyleButCustomRequiresCanonicalBounds() {
        val raw=f.values("invoice_template");CompanySettingsValues.canonical("invoice_template",raw)
        assertEquals("invalid retained layout",raw.getString("layout"));val custom=f.copy(raw).put("mode","custom")
        assertThrows(IllegalArgumentException::class.java){CompanySettingsValues.canonical("invoice_template",custom)}
        custom.put("layout","classic").put("accent","#ABCDEF").put("blankRows","01")
        assertEquals(1,(CompanySettingsValues.canonical("invoice_template",custom) as JSONObject).getJSONObject("style").getInt("blankRows"))
        assertEquals("01",custom.getString("blankRows"))
    }
    @Test fun workflowValidatesGlobalIdentityQcOrderAndEcmascriptTrimmingWithoutChangingRaw() {
        val raw=f.values("workflow");raw.getJSONArray("rows").getJSONObject(0).put("percent","0x10")
        val canonical=CompanySettingsValues.canonical("workflow",raw) as JSONArray
        assertEquals(16.0,canonical.getJSONObject(0).getDouble("percent"),0.0);assertEquals("Foundation",canonical.getJSONObject(0).getString("name"));assertEquals("Raw description",canonical.getJSONObject(0).getString("description"))
        assertEquals("007",raw.getJSONArray("rows").getJSONObject(0).getString("days"))
        val badOrder=f.copy(raw);badOrder.getJSONArray("rows").getJSONObject(0).getJSONArray("items").getJSONObject(0).put("kind","qc")
        assertThrows(IllegalArgumentException::class.java){CompanySettingsValues.canonical("workflow",badOrder)}
        val duplicate=f.copy(raw);duplicate.getJSONArray("rows").getJSONObject(0).getJSONArray("items").getJSONObject(1).put("id","check-1")
        assertThrows(IllegalArgumentException::class.java){CompanySettingsValues.canonical("workflow",duplicate)}
        for(number in listOf("","-0","0","Infinity","1f","101")) {
            val invalid=f.copy(raw);invalid.getJSONArray("rows").getJSONObject(0).put("percent",number)
            assertThrows(IllegalArgumentException::class.java){CompanySettingsValues.canonical("workflow",invalid)}
        }
    }
    @Test fun explicitNewIndustrySourceRetainsItsRawKeyAndCannotOverwriteAnExistingTargetIdentity() {
        val target=f.target("workflow",key="workflow:__new__");val raw=f.values("workflow").put("industryKey","new-industry")
        val input=CompanySettingsCommands.derive(target,raw);assertTrue(CompanySettingsCommands.valid(input));assertEquals("new-industry",input.getJSONObject("values").getString("industryKey"))
        assertThrows(Exception::class.java){CompanySettingsCommands.derive(f.target("workflow"),raw)}
        for(key in listOf(""," New-industry","NEW","__new__")) {
            val invalid=f.copy(raw).put("industryKey",key);CompanySettingsValues.raw("workflow",invalid)
            assertThrows(Exception::class.java){CompanySettingsCommands.derive(target,invalid)}
        }
        val source=f.source(target);assertEquals("",source.getJSONObject("values").getString("industryKey"));CompanySettingsSources.metadata(source)
        assertThrows(Exception::class.java){CompanySettingsSources.metadata(f.copy(source).put("values",raw))}
    }
    @Test fun brandingLimitsPreparedFieldsAndCombinedInlineImageBudget() {
        val raw=f.values("branding").put("logoDataUri","data:image/png;base64,AAAA")
        CompanySettingsValues.canonical("branding",raw)
        val invalid=f.copy(raw).put("logoDataUri","https://example.com/image.png");CompanySettingsValues.raw("branding",invalid)
        assertThrows(IllegalArgumentException::class.java){CompanySettingsValues.canonical("branding",invalid)}
        val combined=f.copy(raw).put("logoDataUri","data:image/png;base64,"+"A".repeat(140000)).put("coverImageDataUri","data:image/jpeg;base64,"+"A".repeat(60000))
        CompanySettingsValues.raw("branding",combined);assertThrows(IllegalArgumentException::class.java){CompanySettingsValues.canonical("branding",combined)}
    }
    @Test fun rawInvalidBusinessTextAndNulAreRetainedButCannotBeSubmittedAndSurrogatesAreVisibleFailures() {
        val raw=f.values("billing").put("legalName","\u0000"+"😀".repeat(3000));CompanySettingsValues.raw("billing",raw)
        assertThrows(IllegalArgumentException::class.java){CompanySettingsValues.canonical("billing",raw)}
        val incomplete=f.values().put("tradeName","\ud800");assertThrows(IllegalArgumentException::class.java){CompanySettingsValues.raw("company",incomplete)}
        val noApply=f.values("draft_branding").put("apply",false);CompanySettingsValues.raw("draft_branding",noApply)
        assertThrows(IllegalArgumentException::class.java){CompanySettingsValues.canonical("draft_branding",noApply)}
    }
}
