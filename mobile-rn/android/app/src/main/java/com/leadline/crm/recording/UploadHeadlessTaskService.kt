package com.leadline.crm.recording

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.os.Build
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

class UploadHeadlessTaskService : HeadlessJsTaskService() {
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureForegroundNotification()
        return super.onStartCommand(intent, flags, startId)
    }

    private fun ensureForegroundNotification() {
        val channelId = "leadline_recording_sync"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java)
            val channel = NotificationChannel(
                channelId,
                "LeadLine Recording Sync",
                NotificationManager.IMPORTANCE_LOW
            )
            mgr?.createNotificationChannel(channel)
            val notification = Notification.Builder(this, channelId)
                .setContentTitle("LeadLine Call Recording")
                .setContentText("Syncing call recordings securely")
                .setSmallIcon(android.R.drawable.ic_menu_upload)
                .build()
            startForeground(4101, notification)
        }
    }

    override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
        return HeadlessJsTaskConfig(
            "LeadLineRecordingSync",
            Arguments.createMap(),
            60000,
            true
        )
    }
}
