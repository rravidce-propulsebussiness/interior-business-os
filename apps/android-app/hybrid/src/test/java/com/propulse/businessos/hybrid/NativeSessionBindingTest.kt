package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34], application=Application::class)
class NativeSessionBindingTest {
    private val scope="214dda3f-28d3-4330-beb8-286276012067:214dda3f-28d3-4330-beb8-286276012068"
    @Test fun `unbound and paused accounts cannot request workspace data`() {
        val app = org.robolectric.RuntimeEnvironment.getApplication()
        val api = NativeCallApi(app,"")
        val cookies = android.webkit.CookieManager.getInstance()
        cookies.setCookie(app.getString(R.string.business_os_origin), "session=fixture; Path=/")
        assertThrows(java.net.ConnectException::class.java) { api.workspace() }
        assertEquals(scope,NativeSessionBinding.scope("/api/mobile/sync",JSONObject().put("scope",scope)))
        ChatFiles.bind(app,scope)
        assertEquals(scope,ChatFiles.scope(app))
        assertFalse(PhoneSync.enabled(app))
        assertThrows(java.net.ConnectException::class.java) { api.workspace() }
        assertThrows(java.net.ConnectException::class.java) { api.quotationOptions(scope,"") }
        assertThrows(NativeCallApi.Failure::class.java) { api.identify() }
    }
    @Test fun `trusted cookie refresh retains the verified cache identity`() {
        assertTrue(NativeSessionBinding.matches("session=old; preference=compact",
            listOf("session=new; Path=/; HttpOnly; Secure"),"preference=compact; session=new"))
        assertEquals(scope,NativeSessionBinding.scope("/api/mobile/workspace",JSONObject().put("scope",scope)))
        assertEquals(scope,NativeSessionBinding.scope("/api/mobile/history",JSONObject().put("mobileScope",scope)))
    }
    @Test fun `a concurrent login never inherits the response cache scope`() {
        assertFalse(NativeSessionBinding.matches("session=old; preference=compact",
            listOf("session=refreshed; Path=/"),"session=another-user; preference=compact"))
        assertFalse(NativeSessionBinding.matches("session=old; organization=first",
            listOf("session=new; Path=/"),"session=new; organization=other"))
        assertFalse(NativeSessionBinding.matches("session=old",emptyList(),"session=other"))
    }
    @Test fun `rotated cookie chunks can be removed without losing offline identity`() {
        assertTrue(NativeSessionBinding.matches("session.0=old; session.1=old-tail",
            listOf("session.0=new; Path=/", "session.1=; Path=/; Max-Age=0"),"session.0=new"))
        assertFalse(NativeSessionBinding.matches("session.0=old; session.1=old-tail",
            listOf("session.0=new; Path=/", "session.1=; Path=/; Max-Age=0"),"session.0=new; session.1=other"))
    }
    @Test fun `only identity bearing API responses can bind a scope`() {
        assertNull(NativeSessionBinding.scope("/api/whatsapp/messages",JSONObject().put("scope",scope)))
        assertNull(NativeSessionBinding.scope("/api/mobile/workspace",JSONObject().put("scope","unverified")))
        assertNull(NativeSessionBinding.scope("/api/mobile/history",JSONObject().put("scope",scope)))
        assertFalse(NativeSessionBinding.matches("",emptyList(),""))
    }
}
