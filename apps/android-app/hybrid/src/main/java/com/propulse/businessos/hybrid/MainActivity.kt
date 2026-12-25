package com.propulse.businessos.hybrid

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity

/** Compatibility entry for notifications. Never interpret an external URL as a workspace command. */
class MainActivity : ComponentActivity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        startActivity(Intent(this, WorkspaceActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
    }
}
