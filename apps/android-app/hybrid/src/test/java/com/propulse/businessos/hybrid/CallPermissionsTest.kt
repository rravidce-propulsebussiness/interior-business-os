package com.propulse.businessos.hybrid

import android.Manifest
import android.app.Application
import android.content.pm.PackageManager
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class CallPermissionsTest {
    @Test fun includesBluetoothOnceOnApi31PlusAndNeverBlocksWhenDenied() {
        val context=RuntimeEnvironment.getApplication()
        val first=CallPermissions.missingToRequest(context,sdkInt=34,isGranted={false},bluetoothPrompted=false)
        assertEquals(
            listOf(Manifest.permission.RECORD_AUDIO,Manifest.permission.POST_NOTIFICATIONS,Manifest.permission.BLUETOOTH_CONNECT),
            first
        )
        // User allows mic & notifications, denies BLUETOOTH_CONNECT: call MUST proceed.
        val granted=CallPermissions.requiredGranted(
            arrayOf(Manifest.permission.RECORD_AUDIO,Manifest.permission.POST_NOTIFICATIONS,Manifest.permission.BLUETOOTH_CONNECT),
            intArrayOf(PackageManager.PERMISSION_GRANTED,PackageManager.PERMISSION_GRANTED,PackageManager.PERMISSION_DENIED),
            sdkInt=34,
            isGranted={false}
        )
        assertTrue(granted)

        // After prompting once, BLUETOOTH_CONNECT is not re-requested on subsequent calls.
        CallPermissions.markPromptedIfNeeded(context,first)
        val second=CallPermissions.missingToRequest(context,sdkInt=34,isGranted={false})
        assertEquals(
            listOf(Manifest.permission.RECORD_AUDIO,Manifest.permission.POST_NOTIFICATIONS),
            second
        )
    }

    @Test fun blocksCallWhenMicrophoneOrNotificationsDenied() {
        val deniedMic=CallPermissions.requiredGranted(
            arrayOf(Manifest.permission.RECORD_AUDIO,Manifest.permission.POST_NOTIFICATIONS),
            intArrayOf(PackageManager.PERMISSION_DENIED,PackageManager.PERMISSION_GRANTED),
            sdkInt=34,
            isGranted={false}
        )
        assertFalse(deniedMic)

        val deniedNotif=CallPermissions.requiredGranted(
            arrayOf(Manifest.permission.RECORD_AUDIO,Manifest.permission.POST_NOTIFICATIONS),
            intArrayOf(PackageManager.PERMISSION_GRANTED,PackageManager.PERMISSION_DENIED),
            sdkInt=34,
            isGranted={false}
        )
        assertFalse(deniedNotif)
    }

    @Test fun omitsPostNotificationsBelowApi33AndBluetoothBelowApi31() {
        val context=RuntimeEnvironment.getApplication()
        assertEquals(
            listOf(Manifest.permission.RECORD_AUDIO,Manifest.permission.BLUETOOTH_CONNECT),
            CallPermissions.missingToRequest(context,sdkInt=31,isGranted={false},bluetoothPrompted=false)
        )
        assertEquals(
            listOf(Manifest.permission.RECORD_AUDIO),
            CallPermissions.missingToRequest(context,sdkInt=30,isGranted={false},bluetoothPrompted=false)
        )
    }
}
