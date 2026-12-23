package com.brief.desktop

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Captures real incoming notifications from WhatsApp, Messenger, Samsung/Google Messages,
 * Gmail, and Samsung/Google Calendar strictly on-device so Brief Chat can remind the user
 * about real upcoming appointments, birthdays, weddings, funerals, and special occasions.
 */
class BriefNotificationListener : NotificationListenerService() {

    companion object {
        private const val PREFS = "brief_chat_notifs"
        private const val KEY_ITEMS = "items_json"
        private const val MAX_ITEMS = 250

        private val ALLOWED_PACKAGES = mapOf(
            "com.whatsapp" to "WhatsApp",
            "com.whatsapp.w4b" to "WhatsApp Business",
            "com.facebook.orca" to "Messenger",
            "com.samsung.android.messaging" to "Samsung Messages",
            "com.google.android.apps.messaging" to "Google Messages",
            "com.google.android.gm" to "Gmail",
            "com.samsung.android.calendar" to "Samsung Calendar",
            "com.google.android.calendar" to "Google Calendar"
        )

        fun isEnabled(context: Context): Boolean {
            return runCatching {
                val flat = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners").orEmpty()
                val cn = ComponentName(context, BriefNotificationListener::class.java)
                flat.contains(cn.flattenToString()) || flat.contains(cn.flattenToShortString())
            }.getOrDefault(false)
        }

        fun getCapturedMessages(context: Context, limit: Int = 80): JSONArray {
            val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val arr = runCatching { JSONArray(prefs.getString(KEY_ITEMS, "[]") ?: "[]") }.getOrElse { JSONArray() }
            val out = JSONArray()
            val start = maxOf(0, arr.length() - limit)
            for (i in arr.length() - 1 downTo start) {
                arr.optJSONObject(i)?.let { out.put(it) }
            }
            return out
        }

        fun clearCaptured(context: Context) {
            context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_ITEMS, "[]")
                .apply()
        }

        private fun saveMessage(context: Context, appLabel: String, pkg: String, sender: String, text: String, postedAt: Long) {
            val cleanText = text.trim()
            if (cleanText.isEmpty()) return
            val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val arr = runCatching { JSONArray(prefs.getString(KEY_ITEMS, "[]") ?: "[]") }.getOrElse { JSONArray() }
            val key = "$pkg|$sender|$cleanText".lowercase(Locale.US)
            for (i in maxOf(0, arr.length() - 15) until arr.length()) {
                val prev = arr.optJSONObject(i) ?: continue
                if (prev.optString("dedupeKey") == key && kotlin.math.abs(postedAt - prev.optLong("ts")) < 60_000L) {
                    return
                }
            }
            val fmt = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US)
            arr.put(
                JSONObject().apply {
                    put("app", appLabel)
                    put("packageName", pkg)
                    put("sender", sender.ifBlank { appLabel }.take(80))
                    put("text", cleanText.take(480))
                    put("date", fmt.format(Date(postedAt)))
                    put("ts", postedAt)
                    put("dedupeKey", key)
                }
            )
            val trimmed = JSONArray()
            val start = maxOf(0, arr.length() - MAX_ITEMS)
            for (i in start until arr.length()) {
                arr.optJSONObject(i)?.let { trimmed.put(it) }
            }
            prefs.edit().putString(KEY_ITEMS, trimmed.toString()).apply()
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val notif = sbn?.notification ?: return
        val pkg = sbn.packageName ?: return
        val appLabel = ALLOWED_PACKAGES[pkg] ?: return
        if ((notif.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return
        val extras = notif.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty().trim()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString().orEmpty().trim()
        val text = bigText.ifBlank { extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty().trim() }
        if (text.isBlank()) return
        if (text.equals("Checking for new messages", ignoreCase = true) ||
            text.contains("new messages", ignoreCase = true) && title.equals("WhatsApp", ignoreCase = true)
        ) return
        saveMessage(applicationContext, appLabel, pkg, title, text, sbn.postTime)
    }
}
