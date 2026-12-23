package com.brief.desktop

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.CalendarContract
import android.provider.Telephony
import android.util.Base64
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.URLEncoder
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * Real Android native Juno AI backend:
 * - Real Google OAuth2 PKCE support for Gmail (gmail.googleapis.com) & Google Calendar (calendar/v3)
 * - Reads real Samsung & Google Calendar events via CalendarContract (zero simulation)
 * - Reads real SMS inbox messages via Telephony.Sms.Inbox when granted
 * - Reads real WhatsApp / Messenger / Messages notifications via BriefNotificationListener
 * - Direct WhatsApp launcher (com.whatsapp / com.whatsapp.w4b / web.whatsapp.com)
 * - Supports real Gmail TLS IMAP (imap.gmail.com:993) and real .ics calendar feeds
 * - Hidden background scanner: gemini-3.5-flash-lite (ThinkingLevel.LOW)
 * - Interactive Q&A messenger: gemini-3.7-flash (ThinkingLevel.MEDIUM)
 * - Silent Google Maps launcher (google.navigation:q=... with HTTPS fallback, no cursor takeover)
 * - Real Phone-to-PC Wi-Fi LAN sync (POST http://<pc>:19139/sync with X-Brief-Pin)
 */
class BriefChatBridge(
    private val context: Context,
    private val vault: ApiKeyVault,
    private val aiClient: BriefAiClient,
    private val getOAuthCreds: () -> Pair<String, String> = { "" to "" },
    private val onEvent: (String, JSONObject) -> Unit
) {
    companion object {
        const val SCANNER_MODEL = "gemini-3.5-flash-lite"
        const val CHAT_MODEL = "gemini-3.7-flash"
        private const val PREFS = "brief_chat_state"
        private const val KEY_STATE = "state_json"
        private const val NOTIF_CHANNEL_ID = "brief_chat_reminders"
        private const val AUX_GOOGLE_TOKENS = "briefchat_google_tokens"
        private const val AUX_GMAIL_IMAP = "briefchat_gmail_imap"
        private const val MAX_MESSAGES = 100
        private const val MAX_REMINDERS = 60
        private const val MAX_SUBSCRIPTIONS = 40
        private const val MAX_SESSIONS = 20
    }

    private val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build()
    private val scanning = AtomicBoolean(false)

    init {
        ensureNotificationChannel()
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val ch = NotificationChannel(
                NOTIF_CHANNEL_ID,
                "Juno AI Reminders",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Upcoming appointments, birthdays, weddings, and reminders detected by Juno AI."
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun loadState(): JSONObject {
        val raw = prefs.getString(KEY_STATE, null)
        val obj = if (!raw.isNullOrBlank()) runCatching { JSONObject(raw) }.getOrElse { JSONObject() } else JSONObject()
        if (!obj.has("sources")) obj.put("sources", JSONObject())
        if (!obj.has("reminders")) obj.put("reminders", JSONArray())
        if (!obj.has("appointments")) obj.put("appointments", JSONArray())
        if (!obj.has("learnings")) obj.put("learnings", JSONArray())
        if (!obj.has("subscriptions")) obj.put("subscriptions", JSONArray())
        if (!obj.has("messages")) obj.put("messages", JSONArray())
        if (!obj.has("sessions")) obj.put("sessions", JSONArray())
        if (!obj.has("activeSessionId")) obj.put("activeSessionId", "")
        if (!obj.has("seenIds")) obj.put("seenIds", JSONArray())
        if (!obj.has("seenSubIds")) obj.put("seenSubIds", JSONArray())
        if (!obj.has("prefs")) obj.put("prefs", JSONObject().put("morningBriefing", true).put("autoCalendar", false).put("userName", ""))
        return obj
    }

    private fun saveState(st: JSONObject) {
        prefs.edit().putString(KEY_STATE, st.toString()).apply()
    }

    fun hasCalendarPermission(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED

    fun hasSmsPermission(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED

    fun isNotifListenerEnabled(): Boolean = BriefNotificationListener.isEnabled(context)

    fun isSamsungDevice(): Boolean = Build.MANUFACTURER.equals("samsung", ignoreCase = true)

    fun getPublicStatus(): JSONObject {
        val st = loadState()
        val src = st.optJSONObject("sources") ?: JSONObject()
        val calOk = hasCalendarPermission()
        val smsOk = hasSmsPermission()
        val notifOk = isNotifListenerEnabled()
        val gmailObj = src.optJSONObject("gmail") ?: JSONObject()
        val icsObj = src.optJSONObject("googleCalendar") ?: JSONObject()
        val calLabel = if (isSamsungDevice()) "Samsung & Google Calendar" else "Google & Device Calendar"

        val outSources = JSONObject().apply {
            put("gmail", JSONObject().apply {
                put("connected", gmailObj.optBoolean("connected", false))
                put("mode", gmailObj.optString("mode"))
                put("label", gmailObj.optString("label"))
                put("email", gmailObj.optString("email"))
                put("itemCount", gmailObj.optInt("itemCount", 0))
            })
            put("googleCalendar", JSONObject().apply {
                put("connected", calOk || icsObj.optBoolean("connected", false))
                put("mode", if (calOk) "android_calendar" else icsObj.optString("mode"))
                put("label", if (calOk) calLabel else icsObj.optString("label"))
                put("icsUrl", icsObj.optString("icsUrl"))
                put("itemCount", icsObj.optInt("itemCount", 0))
            })
            put("sms", JSONObject().apply {
                put("connected", smsOk)
                put("label", "SMS Messages")
                put("itemCount", if (smsOk) readRealSmsInbox(40).length() else 0)
            })
            put("notifications", JSONObject().apply {
                put("connected", notifOk)
                put("label", "WhatsApp, Messenger & Alerts")
                put("itemCount", if (notifOk) BriefNotificationListener.getCapturedMessages(context, 80).length() else 0)
            })
            put("whatsapp", JSONObject().apply {
                put("connected", notifOk)
                put("label", "WhatsApp")
                put("itemCount", if (notifOk) BriefNotificationListener.getCapturedMessages(context, 80).length() else 0)
            })
            put("phoneSync", JSONObject().apply {
                put("connected", src.optJSONObject("phoneSync")?.optBoolean("connected", false) ?: false)
                put("deviceName", Build.MODEL.orEmpty())
                put("manufacturer", Build.MANUFACTURER.orEmpty())
            })
            put("localFiles", JSONObject().put("connected", false).put("fileCount", 0))
            put("whatsappExport", JSONObject().put("connected", false).put("msgCount", 0))
        }

        val hasAny = outSources.optJSONObject("gmail")?.optBoolean("connected") == true ||
            outSources.optJSONObject("googleCalendar")?.optBoolean("connected") == true ||
            calOk || smsOk || notifOk

        val sessSummaries = JSONArray()
        val rawSess = st.optJSONArray("sessions") ?: JSONArray()
        for (i in 0 until rawSess.length()) {
            val s = rawSess.optJSONObject(i) ?: continue
            val mArr = s.optJSONArray("messages") ?: JSONArray()
            val lastPreview = if (mArr.length() > 0) mArr.optJSONObject(mArr.length() - 1)?.optString("text").orEmpty().take(90) else ""
            sessSummaries.put(JSONObject().apply {
                put("id", s.optString("id"))
                put("title", s.optString("title", "Juno AI").ifBlank { "Juno AI" })
                put("updatedAt", s.optLong("updatedAt", 0L))
                put("preview", lastPreview)
                put("count", mArr.length())
            })
        }

        return JSONObject().apply {
            put("ok", true)
            put("platform", "android")
            put("isSamsung", isSamsungDevice())
            put("scannerModel", SCANNER_MODEL)
            put("chatModel", CHAT_MODEL)
            put("sources", outSources)
            put("reminders", st.optJSONArray("reminders") ?: JSONArray())
            put("appointments", st.optJSONArray("appointments") ?: JSONArray())
            put("learnings", st.optJSONArray("learnings") ?: JSONArray())
            put("subscriptions", st.optJSONArray("subscriptions") ?: JSONArray())
            put("messages", st.optJSONArray("messages") ?: JSONArray())
            put("sessions", sessSummaries)
            put("activeSessionId", st.optString("activeSessionId"))
            put("unreadCount", st.optInt("unreadCount", 0))
            put("lastScanAt", st.optLong("lastScanAt", 0L))
            put("scanning", scanning.get())
            put("prefs", st.optJSONObject("prefs") ?: JSONObject())
            put("hasConnectedSource", hasAny)
        }
    }

    fun markRead(): JSONObject {
        val st = loadState()
        st.put("unreadCount", 0)
        saveState(st)
        val pub = getPublicStatus()
        onEvent("briefchat:updated", pub)
        return pub
    }

    fun updatePrefs(patch: JSONObject): JSONObject {
        val st = loadState()
        val p = st.optJSONObject("prefs") ?: JSONObject()
        if (patch.has("morningBriefing")) p.put("morningBriefing", patch.optBoolean("morningBriefing"))
        if (patch.has("autoCalendar")) p.put("autoCalendar", patch.optBoolean("autoCalendar"))
        if (patch.has("userName")) p.put("userName", patch.optString("userName").trim().take(60))
        st.put("prefs", p)
        saveState(st)
        val pub = getPublicStatus()
        onEvent("briefchat:updated", pub)
        return pub
    }

    fun deleteLearning(id: String): JSONObject {
        val st = loadState()
        val arr = st.optJSONArray("learnings") ?: JSONArray()
        val next = JSONArray()
        for (i in 0 until arr.length()) {
            val item = arr.optJSONObject(i) ?: continue
            if (item.optString("id") != id) next.put(item)
        }
        st.put("learnings", next)
        saveState(st)
        val pub = getPublicStatus()
        onEvent("briefchat:updated", pub)
        return pub
    }

    fun disconnectSource(sourceId: String): JSONObject {
        val st = loadState()
        val src = st.optJSONObject("sources") ?: JSONObject()
        when (sourceId) {
            "gmail" -> {
                vault.clearAux(AUX_GMAIL_IMAP)
                src.put("gmail", JSONObject().put("connected", false))
                st.remove("cachedGmail")
                if (src.optJSONObject("googleCalendar")?.optString("mode") != "oauth") {
                    vault.clearAux(AUX_GOOGLE_TOKENS)
                }
            }
            "googleCalendar" -> {
                src.put("googleCalendar", JSONObject().put("connected", false))
                st.remove("cachedIcs")
                st.remove("cachedOAuthCal")
                if (src.optJSONObject("gmail")?.optString("mode") != "oauth") {
                    vault.clearAux(AUX_GOOGLE_TOKENS)
                }
            }
            "notifications", "whatsapp" -> BriefNotificationListener.clearCaptured(context)
        }
        st.put("sources", src)
        saveState(st)
        val pub = getPublicStatus()
        onEvent("briefchat:updated", pub)
        return pub
    }

    fun readDeviceCalendarEvents(daysAhead: Int = 60): JSONArray {
        val out = JSONArray()
        if (!hasCalendarPermission()) return out
        return runCatching {
            val now = System.currentTimeMillis() - 3600_000L
            val end = System.currentTimeMillis() + daysAhead * 86_400_000L
            val builder = CalendarContract.Instances.CONTENT_URI.buildUpon()
            ContentUris.appendId(builder, now)
            ContentUris.appendId(builder, end)
            val projection = arrayOf(
                CalendarContract.Instances.EVENT_ID,
                CalendarContract.Instances.TITLE,
                CalendarContract.Instances.BEGIN,
                CalendarContract.Instances.END,
                CalendarContract.Instances.EVENT_LOCATION,
                CalendarContract.Instances.DESCRIPTION
            )
            val dateFmt = SimpleDateFormat("yyyy-MM-dd", Locale.US)
            val timeFmt = SimpleDateFormat("HH:mm", Locale.US)
            val isoFmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
            context.contentResolver.query(
                builder.build(),
                projection,
                null,
                null,
                "${CalendarContract.Instances.BEGIN} ASC"
            )?.use { c ->
                var count = 0
                while (c.moveToNext() && count < 50) {
                    val title = c.getString(1).orEmpty().trim()
                    if (title.isEmpty()) continue
                    val begin = c.getLong(2)
                    val endMs = c.getLong(3)
                    out.put(
                        JSONObject().apply {
                            put("id", c.getLong(0).toString())
                            put("summary", title.take(140))
                            put("startIso", isoFmt.format(Date(begin)))
                            put("endIso", isoFmt.format(Date(endMs)))
                            put("dateLabel", dateFmt.format(Date(begin)))
                            put("timeLabel", timeFmt.format(Date(begin)))
                            put("location", c.getString(4).orEmpty().trim().take(160))
                            put("description", c.getString(5).orEmpty().trim().take(280))
                            put("source", if (isSamsungDevice()) "samsung_calendar" else "google_calendar")
                        }
                    )
                    count++
                }
            }
            out
        }.getOrElse { out }
    }

    fun addDeviceCalendarEvent(summary: String, startIso: String, location: String, description: String): JSONObject {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_CALENDAR) != PackageManager.PERMISSION_GRANTED) {
            return JSONObject().put("ok", false).put("error", "Grant Calendar permission in Android Settings first.")
        }
        return runCatching {
            var calId = -1L
            context.contentResolver.query(
                CalendarContract.Calendars.CONTENT_URI,
                arrayOf(CalendarContract.Calendars._ID),
                "${CalendarContract.Calendars.VISIBLE} = 1",
                null,
                null
            )?.use { c ->
                if (c.moveToFirst()) calId = c.getLong(0)
            }
            if (calId < 0L) return JSONObject().put("ok", false).put("error", "No writable calendar found on device.")
            val startMs = parseIsoToMillis(startIso) ?: (System.currentTimeMillis() + 3600_000L)
            val cv = ContentValues().apply {
                put(CalendarContract.Events.CALENDAR_ID, calId)
                put(CalendarContract.Events.TITLE, summary.take(120))
                put(CalendarContract.Events.EVENT_LOCATION, location.take(160))
                put(CalendarContract.Events.DESCRIPTION, description.ifBlank { "Added by Juno AI" })
                put(CalendarContract.Events.DTSTART, startMs)
                put(CalendarContract.Events.DTEND, startMs + 3600_000L)
                put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().id)
            }
            val uri = context.contentResolver.insert(CalendarContract.Events.CONTENT_URI, cv)
            JSONObject().put("ok", uri != null).put("summary", summary)
        }.getOrElse { JSONObject().put("ok", false).put("error", it.message ?: "Failed to save event") }
    }

    private fun parseIsoToMillis(iso: String): Long? {
        val clean = iso.trim()
        val formats = listOf("yyyy-MM-dd'T'HH:mm:ss'Z'", "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd")
        for (f in formats) {
            runCatching {
                val sdf = SimpleDateFormat(f, Locale.US)
                if (f.endsWith("'Z'")) sdf.timeZone = TimeZone.getTimeZone("UTC")
                return sdf.parse(clean)?.time
            }
        }
        return null
    }

    fun readRealSmsInbox(limit: Int = 50): JSONArray {
        val out = JSONArray()
        if (!hasSmsPermission()) return out
        return runCatching {
            val fmt = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US)
            context.contentResolver.query(
                Telephony.Sms.Inbox.CONTENT_URI,
                arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE),
                null,
                null,
                "${Telephony.Sms.DATE} DESC"
            )?.use { c ->
                var count = 0
                while (c.moveToNext() && count < limit) {
                    val body = c.getString(1).orEmpty().trim()
                    if (body.isEmpty()) continue
                    out.put(
                        JSONObject().apply {
                            put("sender", c.getString(0).orEmpty().trim().take(60))
                            put("text", body.take(400))
                            put("date", fmt.format(Date(c.getLong(2))))
                            put("source", "sms")
                        }
                    )
                    count++
                }
            }
            out
        }.getOrElse { out }
    }

    fun fetchGmailImap(email: String, appPassword: String, limit: Int = 18): JSONArray {
        val cleanEmail = email.trim()
        val cleanPass = appPassword.replace(Regex("\\s+"), "")
        val out = JSONArray()
        val socket = (SSLSocketFactory.getDefault().createSocket("imap.gmail.com", 993) as SSLSocket)
        socket.soTimeout = 15000
        try {
            val reader = BufferedReader(InputStreamReader(socket.inputStream, Charsets.UTF_8))
            val writer = OutputStreamWriter(socket.outputStream, Charsets.UTF_8)
            reader.readLine() // greeting
            fun cmd(tag: String, line: String): String {
                writer.write("$tag $line\r\n")
                writer.flush()
                val sb = StringBuilder()
                while (true) {
                    val l = reader.readLine() ?: break
                    sb.append(l).append('\n')
                    if (l.startsWith("$tag ")) break
                }
                val txt = sb.toString()
                if (!Regex("^$tag OK", RegexOption.MULTILINE).containsMatchIn(txt)) {
                    throw IllegalStateException("Gmail IMAP rejected command ($tag).")
                }
                return txt
            }
            fun q(s: String) = "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
            cmd("A01", "LOGIN ${q(cleanEmail)} ${q(cleanPass)}")
            val ex = cmd("A02", "EXAMINE INBOX")
            val total = Regex("\\* (\\d+) EXISTS", RegexOption.IGNORE_CASE).find(ex)?.groupValues?.get(1)?.toIntOrNull() ?: 0
            if (total > 0) {
                val from = maxOf(1, total - limit + 1)
                val fetched = cmd("A03", "FETCH $from:$total (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)] BODY.PEEK[TEXT]<0.600>)")
                val blocks = fetched.split(Regex("\\* \\d+ FETCH "))
                for (i in blocks.size - 1 downTo 1) {
                    val blk = blocks[i]
                    val subj = Regex("^Subject:\\s*(.+)$", setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE)).find(blk)?.groupValues?.get(1)?.trim().orEmpty()
                    val fromH = Regex("^From:\\s*(.+)$", setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE)).find(blk)?.groupValues?.get(1)?.trim().orEmpty()
                    val dateH = Regex("^Date:\\s*(.+)$", setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE)).find(blk)?.groupValues?.get(1)?.trim().orEmpty()
                    val snippet = blk.substringAfter("\n\n", "").replace(Regex("<[^>]+>"), " ").replace(Regex("\\s+"), " ").trim().take(340)
                    out.put(JSONObject().put("source", "gmail").put("from", fromH.take(80)).put("subject", subj.take(150)).put("date", dateH.take(50)).put("snippet", snippet))
                }
            }
            runCatching { writer.write("A99 LOGOUT\r\n"); writer.flush() }
        } finally {
            runCatching { socket.close() }
        }
        return out
    }

    fun connectGmailImap(email: String, appPassword: String): JSONObject {
        val msgs = fetchGmailImap(email, appPassword, 18)
        vault.saveAux(AUX_GMAIL_IMAP, JSONObject().put("email", email.trim()).put("appPassword", appPassword.replace(Regex("\\s+"), "")).toString())
        val st = loadState()
        val src = st.optJSONObject("sources") ?: JSONObject()
        src.put("gmail", JSONObject().put("connected", true).put("mode", "imap").put("label", email.trim()).put("email", email.trim()).put("itemCount", msgs.length()))
        st.put("sources", src)
        st.put("cachedGmail", msgs)
        saveState(st)
        appendMessage(st, "assistant", "Gmail (${email.trim()}) is connected and verified (${msgs.length()} recent emails). Ready to scan for appointments!")
        val pub = getPublicStatus()
        onEvent("briefchat:updated", pub)
        return JSONObject().put("ok", true).put("count", msgs.length()).put("status", pub)
    }

    fun connectIcsUrl(icsUrl: String, label: String): JSONObject {
        val req = Request.Builder().url(icsUrl.trim()).get().build()
        val txt = http.newCall(req).execute().use { r ->
            if (!r.isSuccessful) throw IllegalStateException("Calendar URL returned HTTP ${r.code}")
            r.body?.string().orEmpty()
        }
        if (!txt.contains("BEGIN:VCALENDAR", ignoreCase = true)) {
            return JSONObject().put("ok", false).put("error", "URL did not return a valid .ics calendar feed.")
        }
        val st = loadState()
        val src = st.optJSONObject("sources") ?: JSONObject()
        src.put("googleCalendar", JSONObject().put("connected", true).put("mode", "ics").put("label", label.ifBlank { "Calendar Feed" }).put("icsUrl", icsUrl.trim()))
        st.put("sources", src)
        st.put("cachedIcs", txt.take(120_000))
        saveState(st)
        val pub = getPublicStatus()
        onEvent("briefchat:updated", pub)
        return JSONObject().put("ok", true).put("status", pub)
    }

    fun saveGoogleOAuthTokens(
        sourceKind: String,
        accessToken: String,
        refreshToken: String,
        expiresInSec: Long,
        email: String,
        grantedScope: String = ""
    ): JSONObject {
        val tokObj = JSONObject().apply {
            put("access_token", accessToken)
            put("refresh_token", refreshToken)
            put("expiry", System.currentTimeMillis() + maxOf(60L, expiresInSec) * 1000L)
            put("scope", grantedScope)
            put("email", email)
        }
        vault.saveAux(AUX_GOOGLE_TOKENS, tokObj.toString())
        val st = loadState()
        val src = st.optJSONObject("sources") ?: JSONObject()
        val label = email.ifBlank { if (sourceKind == "googleCalendar") "Google Calendar" else "Gmail" }
        val connGmail = sourceKind == "gmail" || sourceKind == "both" || grantedScope.contains("gmail", ignoreCase = true)
        val connCal = sourceKind == "googleCalendar" || sourceKind == "both" || grantedScope.contains("calendar", ignoreCase = true)
        if (connGmail) {
            src.put("gmail", JSONObject().apply {
                put("connected", true)
                put("mode", "oauth")
                put("label", label)
                put("email", email)
                put("itemCount", 0)
            })
        }
        if (connCal) {
            src.put("googleCalendar", JSONObject().apply {
                put("connected", true)
                put("mode", "oauth")
                put("label", label)
                put("email", email)
                put("itemCount", 0)
            })
        }
        st.put("sources", src)
        saveState(st)
        val msgText = when {
            connGmail && connCal -> "Gmail and Google Calendar ($label) are connected now. You won't need to sign in again — I can scan your appointments right away!"
            connGmail -> "Gmail ($label) is connected with Google Auth! I can now check for upcoming appointments, bills, and reminders."
            else -> "Google Calendar ($label) is connected with Google Auth! I can now check your real upcoming events."
        }
        appendMessage(st, "assistant", msgText)
        val pub = getPublicStatus()
        onEvent("briefchat:updated", pub)
        return JSONObject().put("ok", true).put("email", email).put("status", pub)
    }

    fun tryReuseGoogleOAuth(sourceKind: String): JSONObject? {
        val tok = getValidGoogleAccessToken() ?: return null
        val raw = vault.getAux(AUX_GOOGLE_TOKENS) ?: return null
        val obj = runCatching { JSONObject(raw) }.getOrNull() ?: return null
        val email = obj.optString("email")
        val scope = obj.optString("scope")
        val st = loadState()
        val src = st.optJSONObject("sources") ?: JSONObject()
        val label = email.ifBlank { if (sourceKind == "googleCalendar") "Google Calendar" else "Gmail" }
        if (sourceKind == "gmail" || scope.contains("gmail", ignoreCase = true)) {
            src.put("gmail", JSONObject().put("connected", true).put("mode", "oauth").put("label", label).put("email", email))
        }
        if (sourceKind == "googleCalendar" || scope.contains("calendar", ignoreCase = true)) {
            src.put("googleCalendar", JSONObject().put("connected", true).put("mode", "oauth").put("label", label).put("email", email))
        }
        st.put("sources", src)
        saveState(st)
        val pub = getPublicStatus()
        onEvent("briefchat:updated", pub)
        return JSONObject().put("ok", true).put("reused", true).put("email", email).put("status", pub)
    }

    private fun getValidGoogleAccessToken(): String? {
        val raw = vault.getAux(AUX_GOOGLE_TOKENS) ?: return null
        val tok = runCatching { JSONObject(raw) }.getOrNull() ?: return null
        val cur = tok.optString("access_token")
        val refresh = tok.optString("refresh_token")
        val expiry = tok.optLong("expiry", 0L)
        if (cur.isNotBlank() && System.currentTimeMillis() < expiry - 60_000L) return cur
        if (refresh.isBlank()) return cur.ifBlank { null }
        val (cid, csec) = getOAuthCreds()
        if (cid.isBlank()) return cur.ifBlank { null }
        return runCatching {
            val form = buildString {
                append("client_id=").append(URLEncoder.encode(cid, "UTF-8"))
                append("&refresh_token=").append(URLEncoder.encode(refresh, "UTF-8"))
                append("&grant_type=refresh_token")
                if (csec.isNotBlank()) append("&client_secret=").append(URLEncoder.encode(csec, "UTF-8"))
            }
            val req = Request.Builder()
                .url("https://oauth2.googleapis.com/token")
                .post(form.toRequestBody("application/x-www-form-urlencoded".toMediaType()))
                .build()
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                val j = JSONObject(resp.body?.string().orEmpty())
                val nextTok = j.optString("access_token")
                if (nextTok.isBlank()) return@use null
                tok.put("access_token", nextTok)
                if (j.optString("refresh_token").isNotBlank()) tok.put("refresh_token", j.optString("refresh_token"))
                tok.put("expiry", System.currentTimeMillis() + (j.optLong("expires_in", 3500L)) * 1000L)
                vault.saveAux(AUX_GOOGLE_TOKENS, tok.toString())
                nextTok
            }
        }.getOrNull() ?: cur.ifBlank { null }
    }

    private fun decodeGmailPartBody(payload: JSONObject?): String {
        if (payload == null) return ""
        var plain = ""
        var html = ""
        fun walk(p: JSONObject?) {
            if (p == null) return
            val mime = p.optString("mimeType").lowercase(Locale.US)
            val data = p.optJSONObject("body")?.optString("data").orEmpty()
            if (data.isNotBlank()) {
                val decoded = runCatching {
                    String(Base64.decode(data, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP), Charsets.UTF_8)
                }.getOrDefault("")
                if (mime == "text/plain" && plain.isEmpty()) plain = decoded
                else if (mime == "text/html" && html.isEmpty()) html = decoded.replace(Regex("<style[\\s\\S]*?</style>", RegexOption.IGNORE_CASE), " ").replace(Regex("<[^>]+>"), " ")
            }
            val sub = p.optJSONArray("parts") ?: return
            for (k in 0 until sub.length()) walk(sub.optJSONObject(k))
        }
        walk(payload)
        return (if (plain.isNotBlank()) plain else html).replace(Regex("\\s+"), " ").trim()
    }

    fun fetchRealGmailOAuth(accessToken: String, searchQuery: String = "", limit: Int = 20): JSONArray {
        val out = JSONArray()
        val seenIds = mutableSetOf<String>()
        val msgIds = mutableListOf<String>()
        runCatching {
            fun addQuery(q: String, maxRes: Int) {
                val listReq = Request.Builder()
                    .url("https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=$maxRes&q=${URLEncoder.encode(q, "UTF-8")}")
                    .addHeader("Authorization", "Bearer $accessToken")
                    .build()
                http.newCall(listReq).execute().use { r ->
                    if (!r.isSuccessful) return
                    val arr = JSONObject(r.body?.string().orEmpty()).optJSONArray("messages") ?: JSONArray()
                    for (i in 0 until arr.length()) {
                        val id = arr.optJSONObject(i)?.optString("id").orEmpty()
                        if (id.isNotBlank() && seenIds.add(id)) msgIds.add(id)
                    }
                }
            }
            if (searchQuery.isNotBlank()) addQuery(searchQuery, 12)
            addQuery("newer_than:60d", limit)
            for (id in msgIds.take(22)) {
                runCatching {
                    val mReq = Request.Builder()
                        .url("https://gmail.googleapis.com/gmail/v1/users/me/messages/${URLEncoder.encode(id, "UTF-8")}?format=full")
                        .addHeader("Authorization", "Bearer $accessToken")
                        .build()
                    http.newCall(mReq).execute().use { mr ->
                        if (!mr.isSuccessful) return@use
                        val mj = JSONObject(mr.body?.string().orEmpty())
                        val payloadObj = mj.optJSONObject("payload")
                        val hdrs = payloadObj?.optJSONArray("headers") ?: JSONArray()
                        fun hdr(name: String): String {
                            for (k in 0 until hdrs.length()) {
                                val h = hdrs.optJSONObject(k) ?: continue
                                if (h.optString("name").equals(name, ignoreCase = true)) return h.optString("value")
                            }
                            return ""
                        }
                        val unsub = hdr("List-Unsubscribe")
                        val unsubUrl = Regex("<(https?://[^>]+)>", RegexOption.IGNORE_CASE).find(unsub)?.groupValues?.get(1).orEmpty()
                        val fullBody = decodeGmailPartBody(payloadObj).ifBlank { mj.optString("snippet") }
                        out.put(JSONObject().apply {
                            put("source", "gmail")
                            put("from", hdr("From").take(100))
                            put("subject", hdr("Subject").take(180))
                            put("date", hdr("Date").take(60))
                            put("unsubscribeUrl", unsubUrl.take(280))
                            put("snippet", fullBody.take(1500))
                        })
                    }
                }
            }
        }
        return out
    }

    fun fetchRealGoogleCalendarOAuth(accessToken: String): JSONArray {
        val out = JSONArray()
        runCatching {
            val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
            val timeMin = iso.format(Date(System.currentTimeMillis() - 86_400_000L))
            val timeMax = iso.format(Date(System.currentTimeMillis() + 60L * 86_400_000L))
            val url = "https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${URLEncoder.encode(timeMin, "UTF-8")}&timeMax=${URLEncoder.encode(timeMax, "UTF-8")}&singleEvents=true&orderBy=startTime&maxResults=45"
            val req = Request.Builder().url(url).addHeader("Authorization", "Bearer $accessToken").build()
            http.newCall(req).execute().use { r ->
                if (!r.isSuccessful) return out
                val items = JSONObject(r.body?.string().orEmpty()).optJSONArray("items") ?: JSONArray()
                for (i in 0 until items.length()) {
                    val ev = items.optJSONObject(i) ?: continue
                    val startObj = ev.optJSONObject("start") ?: continue
                    val s = startObj.optString("dateTime").ifBlank { startObj.optString("date") }
                    out.put(JSONObject().apply {
                        put("id", ev.optString("id"))
                        put("summary", ev.optString("summary", "(Untitled)").take(140))
                        put("startIso", s)
                        put("dateLabel", s.take(10))
                        put("timeLabel", if (s.contains("T")) s.substring(11, minOf(16, s.length)) else "All day")
                        put("location", ev.optString("location").take(160))
                        put("description", ev.optString("description").take(280))
                        put("source", "google_calendar")
                    })
                }
            }
        }
        return out
    }

    fun openWhatsAppApp(): JSONObject {
        val pm = context.packageManager
        val launch = pm.getLaunchIntentForPackage("com.whatsapp")
            ?: pm.getLaunchIntentForPackage("com.whatsapp.w4b")
        val ok = if (launch != null) {
            runCatching {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(launch)
                true
            }.getOrDefault(false)
        } else {
            runCatching {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://web.whatsapp.com")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                true
            }.getOrDefault(false)
        }
        return JSONObject().put("ok", ok).put("installed", launch != null)
    }

    fun openGoogleMapsHidden(destination: String): JSONObject {
        val clean = destination.trim()
        val encoded = Uri.encode(clean)
        val httpsUrl = "https://www.google.com/maps/dir/?api=1&destination=$encoded"
        val launched = runCatching {
            val navIntent = Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=$encoded")).apply {
                setPackage("com.google.android.apps.maps")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(navIntent)
            true
        }.getOrElse {
            runCatching {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(httpsUrl)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                true
            }.getOrDefault(false)
        }
        return JSONObject().put("ok", launched).put("url", httpsUrl)
    }

    private fun postReminderNotification(title: String, body: String, location: String) {
        runCatching {
            val openIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            val pi = PendingIntent.getActivity(
                context,
                title.hashCode(),
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val b = NotificationCompat.Builder(context, NOTIF_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi)
            if (location.isNotBlank()) {
                val mapIntent = Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=${Uri.encode(location)}")).apply {
                    setPackage("com.google.android.apps.maps")
                }
                val mapPi = PendingIntent.getActivity(context, location.hashCode(), mapIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
                b.addAction(android.R.drawable.ic_menu_directions, "Route", mapPi)
            }
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            nm?.notify((System.currentTimeMillis() and 0x7FFFFFFF).toInt(), b.build())
        }
    }

    private fun ensureActiveSession(st: JSONObject): JSONObject {
        val arr = st.optJSONArray("sessions") ?: JSONArray().also { st.put("sessions", it) }
        val activeId = st.optString("activeSessionId")
        for (i in 0 until arr.length()) {
            val s = arr.optJSONObject(i) ?: continue
            if (s.optString("id") == activeId) return s
        }
        val id = "js_" + UUID.randomUUID().toString().take(8)
        val existing = st.optJSONArray("messages") ?: JSONArray()
        var title = "Juno AI"
        for (i in 0 until existing.length()) {
            val m = existing.optJSONObject(i) ?: continue
            if (m.optString("role") == "user" && m.optString("text").isNotBlank()) {
                title = m.optString("text").replace(Regex("\\s+"), " ").trim().take(48)
                break
            }
        }
        val s = JSONObject().put("id", id).put("title", title).put("updatedAt", System.currentTimeMillis()).put("messages", existing)
        val next = JSONArray().put(s)
        for (i in 0 until minOf(MAX_SESSIONS - 1, arr.length())) arr.optJSONObject(i)?.let { next.put(it) }
        st.put("sessions", next)
        st.put("activeSessionId", id)
        return s
    }

    private fun appendMessage(st: JSONObject, role: String, text: String, extra: JSONObject? = null): JSONObject {
        val msg = JSONObject().apply {
            put("id", "bcm_" + UUID.randomUUID().toString().take(10))
            put("role", role)
            put("text", text)
            put("ts", System.currentTimeMillis())
        }
        if (extra != null) {
            extra.keys().forEach { k -> msg.put(k, extra.opt(k)) }
        }
        val arr = st.optJSONArray("messages") ?: JSONArray()
        arr.put(msg)
        val trimmed = JSONArray()
        val start = maxOf(0, arr.length() - MAX_MESSAGES)
        for (i in start until arr.length()) arr.optJSONObject(i)?.let { trimmed.put(it) }
        st.put("messages", trimmed)

        val cur = ensureActiveSession(st)
        cur.put("messages", trimmed)
        cur.put("updatedAt", msg.optLong("ts"))
        if (role == "user" && cur.optString("title") in listOf("", "Juno AI", "New Juno Chat")) {
            cur.put("title", text.replace(Regex("\\s+"), " ").trim().take(48).ifBlank { "Juno AI" })
        }
        val oldSess = st.optJSONArray("sessions") ?: JSONArray()
        val reordered = JSONArray().put(cur)
        for (i in 0 until oldSess.length()) {
            val s = oldSess.optJSONObject(i) ?: continue
            if (s.optString("id") != cur.optString("id") && reordered.length() < MAX_SESSIONS) reordered.put(s)
        }
        st.put("sessions", reordered)
        saveState(st)
        return msg
    }

    fun startNewSession(): JSONObject {
        val st = loadState()
        ensureActiveSession(st)
        val id = "js_" + UUID.randomUUID().toString().take(8)
        val s = JSONObject().put("id", id).put("title", "New Juno Chat").put("updatedAt", System.currentTimeMillis()).put("messages", JSONArray())
        val old = st.optJSONArray("sessions") ?: JSONArray()
        val next = JSONArray().put(s)
        for (i in 0 until minOf(MAX_SESSIONS - 1, old.length())) old.optJSONObject(i)?.let { next.put(it) }
        st.put("sessions", next)
        st.put("activeSessionId", id)
        st.put("messages", JSONArray())
        saveState(st)
        val pub = getPublicStatus()
        onEvent("briefchat:updated", pub)
        return pub
    }

    fun switchSession(sessionId: String): JSONObject {
        val st = loadState()
        ensureActiveSession(st)
        val arr = st.optJSONArray("sessions") ?: JSONArray()
        for (i in 0 until arr.length()) {
            val s = arr.optJSONObject(i) ?: continue
            if (s.optString("id") == sessionId) {
                st.put("activeSessionId", sessionId)
                st.put("messages", s.optJSONArray("messages") ?: JSONArray())
                saveState(st)
                break
            }
        }
        val pub = getPublicStatus()
        onEvent("briefchat:updated", pub)
        return pub
    }

    fun deleteSession(sessionId: String): JSONObject {
        val st = loadState()
        val arr = st.optJSONArray("sessions") ?: JSONArray()
        val next = JSONArray()
        for (i in 0 until arr.length()) {
            val s = arr.optJSONObject(i) ?: continue
            if (s.optString("id") != sessionId) next.put(s)
        }
        st.put("sessions", next)
        if (st.optString("activeSessionId") == sessionId) {
            if (next.length() > 0) {
                val first = next.getJSONObject(0)
                st.put("activeSessionId", first.optString("id"))
                st.put("messages", first.optJSONArray("messages") ?: JSONArray())
            } else {
                st.put("activeSessionId", "")
                st.put("messages", JSONArray())
            }
        }
        saveState(st)
        val pub = getPublicStatus()
        onEvent("briefchat:updated", pub)
        return pub
    }

    fun resolveSubscriptionDecision(id: String, decision: String): JSONObject {
        val st = loadState()
        val subs = st.optJSONArray("subscriptions") ?: JSONArray()
        var serviceName = "this subscription"
        var manageUrl = ""
        val cleanDec = if (decision == "end") "end" else "keep"
        for (i in 0 until subs.length()) {
            val s = subs.optJSONObject(i) ?: continue
            if (s.optString("id") == id) {
                serviceName = s.optString("service", serviceName)
                manageUrl = s.optString("manageUrl")
                s.put("status", if (cleanDec == "end") "ending" else "kept")
                break
            }
        }
        val msgs = st.optJSONArray("messages") ?: JSONArray()
        for (i in 0 until msgs.length()) {
            val m = msgs.optJSONObject(i) ?: continue
            val sa = m.optJSONObject("subscriptionAction") ?: continue
            if (sa.optString("id") == id) sa.put("status", if (cleanDec == "end") "ending" else "kept")
        }
        val reply = if (cleanDec == "end") {
            if (manageUrl.isNotBlank()) "Okay — I marked **$serviceName** to end and opened its billing/cancellation page so you can cancel it right away."
            else "Okay — I marked **$serviceName** to end. Open your Gmail or $serviceName billing settings to cancel anytime."
        } else {
            "Got it! I marked **$serviceName** as **kept** and won't keep asking you about it."
        }
        if (cleanDec == "end" && manageUrl.isNotBlank()) {
            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(manageUrl)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
        appendMessage(st, "assistant", reply)
        saveState(st)
        val pub = getPublicStatus()
        onEvent("briefchat:updated", pub)
        return JSONObject().put("ok", true).put("decision", cleanDec).put("manageUrl", manageUrl).put("status", pub)
    }

    private fun collectRealContext(st: JSONObject): String {
        val sb = StringBuilder()
        val gm = st.optJSONArray("cachedGmail")
        if (gm != null && gm.length() > 0) {
            sb.append("REAL GMAIL MESSAGES:\n")
            for (i in 0 until minOf(22, gm.length())) {
                val m = gm.optJSONObject(i) ?: continue
                sb.append("- [${m.optString("date")}] From: ${m.optString("from")} | ${m.optString("subject")}")
                if (m.optString("unsubscribeUrl").isNotBlank()) sb.append(" | Manage/Unsubscribe: ${m.optString("unsubscribeUrl")}")
                sb.append(" | Body: ${m.optString("snippet")}\n")
            }
            sb.append('\n')
        }
        val cal = readDeviceCalendarEvents(60)
        val oauthCal = st.optJSONArray("cachedOAuthCal")
        val combinedCal = JSONArray()
        for (i in 0 until cal.length()) cal.optJSONObject(i)?.let { combinedCal.put(it) }
        if (oauthCal != null) {
            for (i in 0 until oauthCal.length()) oauthCal.optJSONObject(i)?.let { combinedCal.put(it) }
        }
        if (combinedCal.length() > 0) {
            sb.append("REAL DEVICE CALENDAR (${if (isSamsungDevice()) "Samsung & Google Calendar" else "Google Calendar"}):\n")
            for (i in 0 until combinedCal.length()) {
                val e = combinedCal.optJSONObject(i) ?: continue
                sb.append("- ${e.optString("dateLabel")} ${e.optString("timeLabel")} | ${e.optString("summary")}")
                if (e.optString("location").isNotBlank()) sb.append(" | Location: ${e.optString("location")}")
                sb.append('\n')
            }
            sb.append('\n')
        }
        val sms = readRealSmsInbox(45)
        if (sms.length() > 0) {
            sb.append("REAL SMS INBOX:\n")
            for (i in 0 until sms.length()) {
                val m = sms.optJSONObject(i) ?: continue
                sb.append("- [${m.optString("date")}] ${m.optString("sender")}: ${m.optString("text")}\n")
            }
            sb.append('\n')
        }
        val notifs = if (isNotifListenerEnabled()) BriefNotificationListener.getCapturedMessages(context, 60) else JSONArray()
        if (notifs.length() > 0) {
            sb.append("REAL WHATSAPP / MESSENGER / PHONE MESSAGES:\n")
            for (i in 0 until notifs.length()) {
                val m = notifs.optJSONObject(i) ?: continue
                sb.append("- [${m.optString("app")} · ${m.optString("date")}] ${m.optString("sender")}: ${m.optString("text")}\n")
            }
            sb.append('\n')
        }
        return sb.toString()
    }

    private fun pickAi(): Triple<ProviderId, String, Pair<String, String>>? {
        val gemKey = vault.getKey(ProviderId.GEMINI)
        if (!gemKey.isNullOrBlank()) return Triple(ProviderId.GEMINI, gemKey, SCANNER_MODEL to CHAT_MODEL)
        val orKey = vault.getKey(ProviderId.OPENROUTER)
        if (!orKey.isNullOrBlank()) return Triple(ProviderId.OPENROUTER, orKey, "google/$SCANNER_MODEL" to "google/$CHAT_MODEL")
        val act = vault.getActiveProvider()
        val actKey = vault.getKey(act)
        if (!actKey.isNullOrBlank()) {
            val m = vault.getActiveModel(act)
            return Triple(act, actKey, m to m)
        }
        return null
    }

    fun scanNow(): JSONObject {
        if (!scanning.compareAndSet(false, true)) return JSONObject().put("ok", false).put("busy", true)
        return try {
            onEvent("briefchat:status", JSONObject().put("status", "Reviewing sources…").put("scanning", true))
            val st = loadState()
            val src = st.optJSONObject("sources") ?: JSONObject()
            val gmailMode = src.optJSONObject("gmail")?.optString("mode").orEmpty()
            val calMode = src.optJSONObject("googleCalendar")?.optString("mode").orEmpty()
            val oauthTok = if (gmailMode == "oauth" || calMode == "oauth") getValidGoogleAccessToken() else null
            if (!oauthTok.isNullOrBlank()) {
                if (gmailMode == "oauth") {
                    onEvent("briefchat:status", JSONObject().put("status", "Checking Gmail…").put("scanning", true))
                    val msgs = fetchRealGmailOAuth(oauthTok, "", 20)
                    st.put("cachedGmail", msgs)
                    src.optJSONObject("gmail")?.put("itemCount", msgs.length())
                }
                if (calMode == "oauth") {
                    onEvent("briefchat:status", JSONObject().put("status", "Checking Google Calendar…").put("scanning", true))
                    val evs = fetchRealGoogleCalendarOAuth(oauthTok)
                    st.put("cachedOAuthCal", evs)
                    src.optJSONObject("googleCalendar")?.put("itemCount", evs.length())
                }
            }
            val auxImap = vault.getAux(AUX_GMAIL_IMAP)
            if (gmailMode == "imap" && !auxImap.isNullOrBlank()) {
                onEvent("briefchat:status", JSONObject().put("status", "Checking Gmail…").put("scanning", true))
                runCatching {
                    val creds = JSONObject(auxImap)
                    val msgs = fetchGmailImap(creds.optString("email"), creds.optString("appPassword"), 18)
                    st.put("cachedGmail", msgs)
                    st.optJSONObject("sources")?.optJSONObject("gmail")?.put("itemCount", msgs.length())
                }
            }
            val ctx = collectRealContext(st)
            if (ctx.isBlank()) {
                val emptyMsg = "No connected messages or calendar events found yet. Connect Gmail, Calendar, SMS, or WhatsApp first."
                appendMessage(st, "assistant", emptyMsg)
                st.put("lastScanAt", System.currentTimeMillis())
                saveState(st)
                val pub = getPublicStatus()
                onEvent("briefchat:updated", pub)
                return JSONObject().put("ok", true).put("empty", true).put("message", emptyMsg).put("status", pub)
            }
            val ai = pickAi() ?: run {
                val errMsg = "Add an API key in Settings first so Juno AI can analyze your real messages & calendar."
                appendMessage(st, "assistant", errMsg)
                val pub = getPublicStatus()
                onEvent("briefchat:updated", pub)
                return JSONObject().put("ok", false).put("error", errMsg).put("status", pub)
            }
            val userName = st.optJSONObject("prefs")?.optString("userName").orEmpty().ifBlank { "there" }
            val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
            val sysPrompt = "You are Juno AI's hidden proactive reminder & subscription watchdog. Never mention Meta or Muse. Today is $today. User name: \"$userName\". 1) Extract REAL upcoming appointments, special occasions, birthdays, weddings, funerals, hospital/dental/cardiology visits, flights, and bills. 2) ALSO detect any active PAID SUBSCRIPTIONS, recurring charges, memberships, auto-renewals, or trial renewals visible in Gmail, SMS, or WhatsApp so Juno can proactively message the user and ask if they want to KEEP or END it. ZERO fabrication! Return STRICT JSON: {\"reminders\":[{\"kind\":\"dental|hospital|birthday|wedding|funeral|meeting|occasion\",\"title\":\"...\",\"dateLabel\":\"...\",\"isoDate\":\"YYYY-MM-DD\",\"timeLabel\":\"...\",\"location\":\"exact address or empty\",\"source\":\"gmail|google_calendar|samsung_calendar|sms|whatsapp\",\"friendlyMessage\":\"Hey $userName, ...\"}],\"subscriptions\":[{\"service\":\"service name\",\"amount\":\"e.g. $20/mo or empty\",\"billingCycle\":\"monthly|yearly|trial\",\"dateLabel\":\"date seen\",\"manageUrl\":\"https://... or empty\",\"source\":\"gmail|sms|whatsapp\",\"friendlyMessage\":\"Hey $userName, I spotted a subscription for ...\"}],\"learnings\":[\"factual bullet\"]}"
            onEvent("briefchat:status", JSONObject().put("status", "Spotting appointments & subscriptions…").put("scanning", true))
            val res = aiClient.generate(ai.first, ai.second, ai.third.first, ThinkingLevel.LOW, sysPrompt, listOf(ConversationTurn("user", ctx.take(24_000))), JSONArray())
            val raw = res.text.trim()
            val start = raw.indexOf('{')
            val end = raw.lastIndexOf('}')
            val parsed = if (start >= 0 && end > start) runCatching { JSONObject(raw.substring(start, end + 1)) }.getOrElse { JSONObject() } else JSONObject()
            val remArr = parsed.optJSONArray("reminders") ?: JSONArray()
            val seenArr = st.optJSONArray("seenIds") ?: JSONArray()
            val seen = mutableSetOf<String>()
            for (i in 0 until seenArr.length()) seen.add(seenArr.optString(i))
            val existingRems = st.optJSONArray("reminders") ?: JSONArray()
            var added = 0
            for (i in 0 until remArr.length()) {
                val r = remArr.optJSONObject(i) ?: continue
                val title = r.optString("title").trim()
                if (title.isEmpty()) continue
                val dateLabel = r.optString("dateLabel").trim()
                val seed = "${r.optString("source")}|$title|$dateLabel".lowercase(Locale.US)
                val id = "rem_" + MessageDigest.getInstance("SHA-1").digest(seed.toByteArray()).joinToString("") { "%02x".format(it) }.take(12)
                if (!seen.add(id)) continue
                added++
                val friendly = r.optString("friendlyMessage").ifBlank { "Hey $userName, you have $title${if (dateLabel.isNotBlank()) " on $dateLabel" else ""}." }
                val remObj = JSONObject(r.toString()).put("id", id).put("friendlyMessage", friendly).put("createdAt", System.currentTimeMillis())
                val nextRems = JSONArray().put(remObj)
                for (j in 0 until minOf(MAX_REMINDERS - 1, existingRems.length())) existingRems.optJSONObject(j)?.let { nextRems.put(it) }
                st.put("reminders", nextRems)
                val extra = JSONObject().put("reminderCard", remObj)
                val loc = r.optString("location").trim()
                if (loc.isNotBlank()) extra.put("mapsAction", JSONObject().put("destination", loc).put("label", title).put("url", "https://www.google.com/maps/dir/?api=1&destination=${Uri.encode(loc)}"))
                appendMessage(st, "assistant", friendly, extra)
                postReminderNotification("Juno AI Reminder", friendly, loc)
                seenArr.put(id)
            }
            val subArr = parsed.optJSONArray("subscriptions") ?: JSONArray()
            val seenSubArr = st.optJSONArray("seenSubIds") ?: JSONArray()
            val seenSubs = mutableSetOf<String>()
            for (i in 0 until seenSubArr.length()) seenSubs.add(seenSubArr.optString(i))
            val existingSubs = st.optJSONArray("subscriptions") ?: JSONArray()
            for (i in 0 until subArr.length()) {
                val s = subArr.optJSONObject(i) ?: continue
                val service = s.optString("service").trim()
                if (service.isEmpty()) continue
                val amount = s.optString("amount").trim()
                val seed = "${service.lowercase(Locale.US)}|${amount.lowercase(Locale.US)}"
                val sid = "sub_" + MessageDigest.getInstance("SHA-1").digest(seed.toByteArray()).joinToString("") { "%02x".format(it) }.take(12)
                if (!seenSubs.add(sid)) continue
                added++
                val friendly = s.optString("friendlyMessage").ifBlank { "Hey $userName, I noticed a ${if (amount.isNotBlank()) "$amount " else ""}subscription for $service. Do you want to keep it or end it?" }
                val subObj = JSONObject(s.toString()).put("id", sid).put("status", "pending").put("friendlyMessage", friendly).put("createdAt", System.currentTimeMillis())
                val nextSubs = JSONArray().put(subObj)
                for (j in 0 until minOf(MAX_SUBSCRIPTIONS - 1, existingSubs.length())) existingSubs.optJSONObject(j)?.let { nextSubs.put(it) }
                st.put("subscriptions", nextSubs)
                val act = JSONObject().put("id", sid).put("service", service).put("amount", amount).put("manageUrl", s.optString("manageUrl")).put("status", "pending")
                appendMessage(st, "assistant", friendly, JSONObject().put("subscriptionAction", act))
                postReminderNotification("Juno AI · $service Subscription", friendly, "")
                seenSubArr.put(sid)
            }
            st.put("seenSubIds", seenSubArr)
            val lrnRaw = parsed.optJSONArray("learnings")
            if (lrnRaw != null && lrnRaw.length() > 0) {
                val lrnOut = JSONArray()
                for (i in 0 until minOf(10, lrnRaw.length())) {
                    val t = lrnRaw.optString(i).trim()
                    if (t.isNotEmpty()) lrnOut.put(JSONObject().put("id", "lrn_$i").put("text", t).put("source", "paired"))
                }
                st.put("learnings", lrnOut)
            }
            val appts = readDeviceCalendarEvents(60)
            val oauthCal = st.optJSONArray("cachedOAuthCal")
            if (oauthCal != null) {
                for (i in 0 until oauthCal.length()) oauthCal.optJSONObject(i)?.let { appts.put(it) }
            }
            st.put("appointments", appts)
            st.put("seenIds", seenArr)
            if (added == 0 && (lrnRaw == null || lrnRaw.length() == 0)) {
                appendMessage(st, "assistant", "I finished checking your connected sources — no new upcoming appointments or birthdays turned up right now.")
            }
            if (added > 0) st.put("unreadCount", st.optInt("unreadCount", 0) + added)
            st.put("lastScanAt", System.currentTimeMillis())
            saveState(st)
            val pub = getPublicStatus()
            onEvent("briefchat:updated", pub)
            JSONObject().put("ok", true).put("newlyAdded", added).put("status", pub)
        } catch (e: Exception) {
            val errMsg = e.message ?: "Scan failed"
            runCatching {
                val st = loadState()
                appendMessage(st, "assistant", "I ran into a problem checking your connected sources: $errMsg")
                onEvent("briefchat:updated", getPublicStatus())
            }
            JSONObject().put("ok", false).put("error", errMsg)
        } finally {
            scanning.set(false)
            onEvent("briefchat:status", JSONObject().put("status", "").put("scanning", false))
        }
    }

    fun sendMessage(text: String, attachments: JSONArray? = null): JSONObject {
        val clean = text.trim()
        val hasAtt = attachments != null && attachments.length() > 0
        if (clean.isEmpty() && !hasAtt) return JSONObject().put("ok", false).put("error", "Empty message.")
        val st = loadState()
        val displayMsg = clean.ifEmpty { "Attached ${attachments?.length() ?: 0} file(s)" }
        appendMessage(st, "user", displayMsg)
        onEvent("briefchat:updated", getPublicStatus())
        val ai = pickAi() ?: run {
            val errMsg = "Add an API key in Settings first."
            appendMessage(st, "assistant", errMsg)
            val pub = getPublicStatus()
            onEvent("briefchat:updated", pub)
            return JSONObject().put("ok", false).put("error", errMsg).put("status", pub)
        }
        return try {
            onEvent("briefchat:status", JSONObject().put("status", "Checking messages & calendar…").put("scanning", false))
            val oauthTok = if ((st.optJSONObject("sources")?.optJSONObject("gmail")?.optString("mode") == "oauth")) getValidGoogleAccessToken() else null
            if (!oauthTok.isNullOrBlank()) {
                val stopWords = setOf("anything", "something", "check", "please", "could", "would", "tell", "about", "what", "have", "find", "look", "show", "gmail", "email", "emails", "mail")
                val qWords = clean.lowercase(Locale.US).replace(Regex("[^\\w\\s]"), " ").trim().split(Regex("\\s+")).filter { it.length > 2 && it !in stopWords }.take(4).joinToString(" OR ")
                val freshGmail = fetchRealGmailOAuth(oauthTok, qWords, 20)
                if (freshGmail.length() > 0) st.put("cachedGmail", freshGmail)
            }
            val ctx = collectRealContext(st)
            val attSb = StringBuilder()
            var imgB64: String? = null
            if (attachments != null) {
                for (i in 0 until attachments.length()) {
                    val att = attachments.optJSONObject(i) ?: continue
                    val b64 = att.optString("base64")
                    if (imgB64 == null && b64.isNotBlank() && att.optString("mime").startsWith("image/")) {
                        imgB64 = b64
                    } else if (att.optString("text").isNotBlank()) {
                        attSb.append("\n[Attached ").append(att.optString("name", "file")).append("]: ").append(att.optString("text").take(4000))
                    }
                }
            }
            val userName = st.optJSONObject("prefs")?.optString("userName").orEmpty().ifBlank { "there" }
            val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
            val sysPrompt = "You are Juno inside Juno AI — a thorough, intelligent personal assistant for $userName. NEVER mention Meta or Muse. Today is $today. Use ONLY the real data below (Gmail full bodies, calendar events, SMS, WhatsApp/Messenger, attachments); never invent appointments or emails. Give detailed, well-structured, comprehensive answers citing specific senders, dates, subjects, model/service names, prices, and takeaways — never a vague 1-sentence brush-off. If the user asks for directions/route/Google Maps to an appointment or place, append [[BRIEF_OPEN_MAPS:{\"destination\":\"exact address or venue\",\"label\":\"short label\"}]] at the end.\n\nREAL DATA:\n${ctx.take(24_000)}$attSb"
            val res = aiClient.generate(ai.first, ai.second, ai.third.second, ThinkingLevel.MEDIUM, sysPrompt, listOf(ConversationTurn("user", clean.ifEmpty { "Analyze attached item." }, imgB64)), JSONArray())
            var reply = res.text.trim()
            var mapsObj: JSONObject? = null
            val tagMatch = Regex("\\[\\[BRIEF_OPEN_MAPS:(\\{[\\s\\S]*?\\})\\]\\]").find(reply)
            if (tagMatch != null) {
                reply = reply.replace(tagMatch.value, "").trim()
                runCatching {
                    val o = JSONObject(tagMatch.groupValues[1])
                    val dest = o.optString("destination").ifBlank { o.optString("address") }.trim()
                    if (dest.isNotEmpty()) {
                        mapsObj = JSONObject().put("destination", dest).put("label", o.optString("label").ifBlank { dest }).put("url", "https://www.google.com/maps/dir/?api=1&destination=${Uri.encode(dest)}")
                        openGoogleMapsHidden(dest)
                    }
                }
            }
            val extra = JSONObject()
            if (mapsObj != null) extra.put("mapsAction", mapsObj)
            val msg = appendMessage(st, "assistant", reply.ifBlank { "Checked your connected sources." }, extra)
            val pub = getPublicStatus()
            onEvent("briefchat:updated", pub)
            JSONObject().put("ok", true).put("message", msg).put("status", pub)
        } catch (e: Exception) {
            val errMsg = e.message ?: "Chat failed"
            appendMessage(st, "assistant", "I ran into a problem replying: $errMsg")
            val pub = getPublicStatus()
            onEvent("briefchat:updated", pub)
            JSONObject().put("ok", false).put("error", errMsg).put("status", pub)
        } finally {
            onEvent("briefchat:status", JSONObject().put("status", "").put("scanning", false))
        }
    }

    fun syncToDesktopPc(pcUrl: String, pin: String): JSONObject {
        val base = pcUrl.trim().trimEnd('/')
        if (!base.startsWith("http://") && !base.startsWith("https://")) {
            return JSONObject().put("ok", false).put("error", "Enter your PC sync URL (e.g. http://192.168.1.10:19139).")
        }
        val payload = JSONObject().apply {
            put("deviceName", Build.MODEL.orEmpty())
            put("manufacturer", Build.MANUFACTURER.orEmpty())
            put("sms", readRealSmsInbox(60))
            put("notifications", if (isNotifListenerEnabled()) BriefNotificationListener.getCapturedMessages(context, 100) else JSONArray())
            put("calendarEvents", readDeviceCalendarEvents(60))
        }
        val req = Request.Builder()
            .url("$base/sync")
            .addHeader("X-Brief-Pin", pin.trim())
            .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
            .build()
        return http.newCall(req).execute().use { resp ->
            val body = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) JSONObject().put("ok", false).put("error", "PC sync rejected (HTTP ${resp.code}): $body")
            else JSONObject(body.ifBlank { "{\"ok\":true}" })
        }
    }
}
