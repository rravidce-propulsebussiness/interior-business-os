package com.propulse.businessos.hybrid

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build

/**
 * Call permission helper separating required permissions (microphone and, on
 * API 33+, notifications) from optional Bluetooth headset routing permission
 * (BLUETOOTH_CONNECT on API 31+). Denying Bluetooth never blocks a call.
 */
internal object CallPermissions {
    private const val PREFS = "business_os_call_permissions"
    private const val KEY_BT_PROMPTED = "bluetooth_connect_prompted"

    fun required(sdkInt: Int = Build.VERSION.SDK_INT): List<String> = buildList {
        add(Manifest.permission.RECORD_AUDIO)
        if (sdkInt >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
    }

    fun optional(sdkInt: Int = Build.VERSION.SDK_INT): List<String> =
        if (sdkInt >= 31) listOf(Manifest.permission.BLUETOOTH_CONNECT) else emptyList()

    fun missingToRequest(
        c: Context,
        sdkInt: Int = Build.VERSION.SDK_INT,
        isGranted: (String) -> Boolean = { c.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED },
        bluetoothPrompted: Boolean = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_BT_PROMPTED, false)
    ): List<String> {
        val missingRequired = required(sdkInt).filterNot(isGranted)
        val missingBluetooth = if (!bluetoothPrompted) optional(sdkInt).filterNot(isGranted) else emptyList()
        return missingRequired + missingBluetooth
    }

    fun markPromptedIfNeeded(c: Context, requested: List<String>) {
        if (Manifest.permission.BLUETOOTH_CONNECT in requested) {
            c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_BT_PROMPTED, true)
                .apply()
        }
    }

    fun requiredGranted(
        permissions: Array<String>,
        results: IntArray,
        sdkInt: Int = Build.VERSION.SDK_INT,
        isGranted: (String) -> Boolean
    ): Boolean {
        val outcomes = permissions.indices.associate { idx ->
            permissions[idx] to (results.getOrNull(idx) == PackageManager.PERMISSION_GRANTED)
        }
        return required(sdkInt).all { perm -> outcomes[perm] ?: isGranted(perm) }
    }

    fun bluetoothGranted(
        c: Context,
        sdkInt: Int = Build.VERSION.SDK_INT
    ): Boolean = sdkInt < 31 || c.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
}
