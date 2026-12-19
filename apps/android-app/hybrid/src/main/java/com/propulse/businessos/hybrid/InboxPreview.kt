package com.propulse.businessos.hybrid

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** One encrypted inbox preview for the most recent signed-in company and number. */
internal object InboxPreview {
    private const val ALIAS = "business_os_inbox_v1"
    private val worker = Executors.newSingleThreadExecutor()

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            .apply { init(spec) }.generateKey()
    }

    fun clear(context: Context) {
        worker.execute { context.getSharedPreferences(ALIAS, Context.MODE_PRIVATE).edit().clear().apply() }
    }

    fun access(context: Context, scope: String, preview: String?, done: (JSONObject) -> Unit) {
        worker.execute {
            val prefs = context.getSharedPreferences(ALIAS, Context.MODE_PRIVATE)
            val result = runCatching {
                require(scope.length in 1..256)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                if (preview != null) {
                    require(preview.length <= 80000)
                    cipher.init(Cipher.ENCRYPT_MODE, key())
                    cipher.updateAAD(scope.toByteArray())
                    val bytes = cipher.iv + cipher.doFinal(preview.toByteArray())
                    prefs.edit().putString("rows", Base64.encodeToString(bytes, Base64.NO_WRAP))
                        .putLong("until", System.currentTimeMillis() + 900000L).apply()
                    JSONObject()
                } else if (prefs.getLong("until", 0) <= System.currentTimeMillis()) {
                    prefs.edit().clear().apply()
                    JSONObject()
                } else {
                    val bytes = Base64.decode(prefs.getString("rows", "")!!, Base64.NO_WRAP)
                    cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
                    cipher.updateAAD(scope.toByteArray())
                    JSONObject().put("preview", JSONObject(String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8)))
                }
            }.getOrElse { JSONObject() }
            done(result)
        }
    }
}
