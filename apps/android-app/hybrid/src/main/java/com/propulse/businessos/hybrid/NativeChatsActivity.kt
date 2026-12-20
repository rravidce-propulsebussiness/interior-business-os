package com.propulse.businessos.hybrid

import android.os.Bundle

/** Keep previously issued notification intents working without a second inbox UI. */
class NativeChatsActivity : androidx.activity.ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WhatsAppRoute.open(this, intent.getStringExtra("connection").orEmpty(),
            intent.getStringExtra("recipient").orEmpty())?.let { startActivity(it) }
        finish()
    }
}
