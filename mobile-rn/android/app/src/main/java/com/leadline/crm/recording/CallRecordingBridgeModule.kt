package com.leadline.crm.recording

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.provider.CallLog
import android.provider.OpenableColumns
import android.provider.Settings
import android.telephony.PhoneStateListener
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager
import android.util.Base64
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

class CallRecordingBridgeModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "LeadLineCallRecording"

    private var lastPhoneState: Int = TelephonyManager.CALL_STATE_IDLE
    private var pickerPromise: Promise? = null
    private val prefsName = "leadline_call_recording_prefs"

    private val activityListener = object : BaseActivityEventListener() {
        override fun onActivityResult(
            activity: Activity?,
            requestCode: Int,
            resultCode: Int,
            data: Intent?
        ) {
            if (requestCode != PICK_AUDIO_REQUEST) return
            val promise = pickerPromise ?: return
            pickerPromise = null

            if (resultCode != Activity.RESULT_OK || data?.data == null) {
                promise.resolve(null)
                return
            }

            val uri = data.data!!
            var displayName = "manual_recording.m4a"
            var fileSize = 0.0
            reactContext.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0) displayName = cursor.getString(nameIdx) ?: displayName
                    if (sizeIdx >= 0) fileSize = cursor.getLong(sizeIdx).toDouble()
                }
            }

            val map = Arguments.createMap().apply {
                putString("uri", uri.toString())
                putString("name", displayName)
                putDouble("size", fileSize)
                putString("type", reactContext.contentResolver.getType(uri) ?: "audio/mp4")
            }
            promise.resolve(map)
        }
    }

    init {
        reactContext.addActivityEventListener(activityListener)
    }

    @ReactMethod
    fun storageGetItem(key: String, promise: Promise) {
        val prefs = reactContext.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
        promise.resolve(prefs.getString(key, null))
    }

    @ReactMethod
    fun storageSetItem(key: String, value: String, promise: Promise) {
        val prefs = reactContext.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
        prefs.edit().putString(key, value).apply()
        promise.resolve(true)
    }

    @ReactMethod
    fun pickAudioFile(promise: Promise) {
        val activity = currentActivity
        if (activity == null) {
            promise.reject("E_ACTIVITY", "No active Activity to open file picker")
            return
        }
        pickerPromise = promise
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "audio/*"
        }
        activity.startActivityForResult(intent, PICK_AUDIO_REQUEST)
    }

    @ReactMethod
    fun readFileBase64(filePath: String, promise: Promise) {
        try {
            val file = File(filePath)
            if (!file.exists()) {
                promise.reject("E_NOFILE", "File not found: $filePath")
                return
            }
            val bytes = file.readBytes()
            promise.resolve(Base64.encodeToString(bytes, Base64.NO_WRAP))
        } catch (e: Exception) {
            promise.reject("E_READ", e.message, e)
        }
    }

    @ReactMethod
    fun fileExists(filePath: String, promise: Promise) {
        promise.resolve(File(filePath).exists())
    }

    @ReactMethod
    fun deleteFile(filePath: String, promise: Promise) {
        try {
            val f = File(filePath)
            promise.resolve(if (f.exists()) f.delete() else true)
        } catch (e: Exception) {
            promise.reject("E_DEL", e.message, e)
        }
    }

    @ReactMethod
    fun startForegroundSync(promise: Promise) {
        try {
            val serviceIntent = Intent(reactContext, UploadHeadlessTaskService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.startForegroundService(serviceIntent)
            } else {
                reactContext.startService(serviceIntent)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun stopForegroundSync(promise: Promise) {
        try {
            val serviceIntent = Intent(reactContext, UploadHeadlessTaskService::class.java)
            reactContext.stopService(serviceIntent)
            promise.resolve(true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun startPhoneStateObserver(promise: Promise) {
        try {
            val tm = reactContext.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager
            if (ContextCompat.checkSelfPermission(reactContext, Manifest.permission.READ_PHONE_STATE)
                != PackageManager.PERMISSION_GRANTED
            ) {
                promise.reject("E_PERM", "READ_PHONE_STATE permission not granted")
                return
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                tm.registerTelephonyCallback(
                    reactContext.mainExecutor,
                    object : TelephonyCallback(), TelephonyCallback.CallStateListener {
                        override fun onCallStateChanged(state: Int) {
                            handleStateTransition(state)
                        }
                    }
                )
            } else {
                @Suppress("DEPRECATION")
                tm.listen(object : PhoneStateListener() {
                    @Deprecated("Deprecated in Java")
                    override fun onCallStateChanged(state: Int, phoneNumber: String?) {
                        handleStateTransition(state)
                    }
                }, PhoneStateListener.LISTEN_CALL_STATE)
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_OBSERVER", e.message, e)
        }
    }

    private fun handleStateTransition(newState: Int) {
        val prev = lastPhoneState
        lastPhoneState = newState
        if ((prev == TelephonyManager.CALL_STATE_OFFHOOK || prev == TelephonyManager.CALL_STATE_RINGING)
            && newState == TelephonyManager.CALL_STATE_IDLE
        ) {
            val params = Arguments.createMap().apply {
                putDouble("endedAtMs", System.currentTimeMillis().toDouble())
            }
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("LeadLineCallEnded", params)
        }
    }

    @ReactMethod
    fun openDialer(phoneNumber: String, promise: Promise) {
        try {
            val hasCallPerm = ContextCompat.checkSelfPermission(
                reactContext,
                Manifest.permission.CALL_PHONE
            ) == PackageManager.PERMISSION_GRANTED
            val action = if (hasCallPerm) Intent.ACTION_CALL else Intent.ACTION_DIAL
            val intent = Intent(action).apply {
                data = Uri.parse("tel:${Uri.encode(phoneNumber)}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_DIALER", e.message, e)
        }
    }

    @ReactMethod
    fun getRecentCallLogs(sinceMs: Double, limit: Int, promise: Promise) {
        if (ContextCompat.checkSelfPermission(reactContext, Manifest.permission.READ_CALL_LOG)
            != PackageManager.PERMISSION_GRANTED
        ) {
            promise.reject("E_PERM", "READ_CALL_LOG permission not granted")
            return
        }

        val results = Arguments.createArray()
        val projection = arrayOf(
            CallLog.Calls._ID,
            CallLog.Calls.NUMBER,
            CallLog.Calls.TYPE,
            CallLog.Calls.DATE,
            CallLog.Calls.DURATION
        )
        val selection = "${CallLog.Calls.DATE} >= ?"
        val selectionArgs = arrayOf(sinceMs.toLong().toString())
        val sortOrder = "${CallLog.Calls.DATE} DESC LIMIT $limit"

        reactContext.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            projection,
            selection,
            selectionArgs,
            sortOrder
        )?.use { cursor ->
            val idIdx = cursor.getColumnIndexOrThrow(CallLog.Calls._ID)
            val numIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.NUMBER)
            val typeIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE)
            val dateIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.DATE)
            val durIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION)

            while (cursor.moveToNext()) {
                val rawType = cursor.getInt(typeIdx)
                val callType = when (rawType) {
                    CallLog.Calls.OUTGOING_TYPE -> "OUTGOING"
                    CallLog.Calls.INCOMING_TYPE -> "INCOMING"
                    else -> "MISSED"
                }
                val item = Arguments.createMap().apply {
                    putString("id", cursor.getString(idIdx))
                    putString("phoneNumber", cursor.getString(numIdx) ?: "")
                    putString("callType", callType)
                    putDouble("startedAtMs", cursor.getLong(dateIdx).toDouble())
                    putInt("durationSec", cursor.getInt(durIdx))
                    putInt("simSlot", 0)
                }
                results.pushMap(item)
            }
        }
        promise.resolve(results)
    }

    @ReactMethod
    fun scanRecordingFolder(folderPaths: ReadableArray, sinceMs: Double, promise: Promise) {
        val supportedExt = setOf("m4a", "mp3", "amr", "wav", "aac", "3gp", "ogg")
        val found = Arguments.createArray()

        for (i in 0 until folderPaths.size()) {
            val rawPath = folderPaths.getString(i) ?: continue
            val dir = File(rawPath)
            if (!dir.exists() || !dir.isDirectory || !dir.canRead()) continue

            dir.listFiles()?.forEach { file ->
                val ext = file.extension.lowercase()
                if (file.isFile && supportedExt.contains(ext) && file.lastModified() >= sinceMs.toLong() && file.length() > 0) {
                    var durationSec = 0
                    val mmr = MediaMetadataRetriever()
                    try {
                        mmr.setDataSource(file.absolutePath)
                        val durMs = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                        durationSec = (durMs / 1000L).toInt()
                    } catch (_: Exception) {
                    } finally {
                        mmr.release()
                    }

                    val map = Arguments.createMap().apply {
                        putString("id", "${file.name}_${file.lastModified()}")
                        putString("name", file.name)
                        putString("fullPath", file.absolutePath)
                        putDouble("sizeBytes", file.length().toDouble())
                        putDouble("mtimeMs", file.lastModified().toDouble())
                        putInt("durationSec", durationSec)
                        putString("mimeType", mimeForExt(ext))
                    }
                    found.pushMap(map)
                }
            }
        }
        promise.resolve(found)
    }

    @ReactMethod
    fun checkFolderReadable(folderPath: String, promise: Promise) {
        val dir = File(folderPath)
        val result = Arguments.createMap().apply {
            putBoolean("exists", dir.exists())
            putBoolean("isDirectory", dir.isDirectory)
            putBoolean("canRead", dir.canRead())
            putInt("fileCount", dir.listFiles()?.size ?: 0)
        }
        promise.resolve(result)
    }

    @ReactMethod
    fun copyToAppStorage(sourcePathOrUri: String, callId: String, promise: Promise) {
        try {
            val safeDir = File(reactContext.filesDir, "pending_recordings").apply { mkdirs() }
            if (sourcePathOrUri.startsWith("content://")) {
                val uri = Uri.parse(sourcePathOrUri)
                val dest = File(safeDir, "${callId}_manual.m4a")
                val stream = reactContext.contentResolver.openInputStream(uri)
                    ?: throw IllegalStateException("Cannot open content URI")
                stream.use { input ->
                    FileOutputStream(dest).use { output ->
                        input.copyTo(output)
                    }
                }
                promise.resolve(dest.absolutePath)
                return
            }

            val src = File(sourcePathOrUri)
            if (!src.exists() || !src.canRead()) {
                promise.reject("E_READ", "Source recording file is unreadable: $sourcePathOrUri")
                return
            }
            val dest = File(safeDir, "${callId}_${src.name}")
            FileInputStream(src).use { input ->
                FileOutputStream(dest).use { output ->
                    input.copyTo(output)
                }
            }
            promise.resolve(dest.absolutePath)
        } catch (e: Exception) {
            promise.reject("E_COPY", e.message, e)
        }
    }

    @ReactMethod
    fun isIgnoringBatteryOptimizations(promise: Promise) {
        val pm = reactContext.getSystemService(Context.POWER_SERVICE) as PowerManager
        promise.resolve(pm.isIgnoringBatteryOptimizations(reactContext.packageName))
    }

    @ReactMethod
    fun requestIgnoreBatteryOptimizations(promise: Promise) {
        try {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:${reactContext.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_BATTERY", e.message, e)
        }
    }

    @ReactMethod
    fun hasAllFilesAccess(promise: Promise) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            promise.resolve(Environment.isExternalStorageManager())
        } else {
            promise.resolve(true)
        }
    }

    private fun mimeForExt(ext: String): String = when (ext) {
        "m4a" -> "audio/mp4"
        "mp3" -> "audio/mpeg"
        "amr" -> "audio/amr"
        "wav" -> "audio/wav"
        "aac" -> "audio/aac"
        "3gp" -> "audio/3gpp"
        "ogg" -> "audio/ogg"
        else -> "application/octet-stream"
    }

    companion object {
        private const val PICK_AUDIO_REQUEST = 4102
    }
}
