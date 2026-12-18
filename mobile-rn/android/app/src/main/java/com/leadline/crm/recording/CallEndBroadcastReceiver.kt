package com.leadline.crm.recording

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.TelephonyManager

class CallEndBroadcastReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
        val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return
        if (state == TelephonyManager.EXTRA_STATE_IDLE) {
            val serviceIntent = Intent(context, UploadHeadlessTaskService::class.java)
            try {
                context.startForegroundService(serviceIntent)
            } catch (_: Exception) {
                // Background start restrictions handled on next app foreground recovery
            }
        }
    }
}
