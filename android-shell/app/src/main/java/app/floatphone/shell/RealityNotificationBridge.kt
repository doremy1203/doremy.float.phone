package app.floatphone.shell

import android.app.Notification
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject

/**
 * Turns user-visible notification content into a local reality-bridge signal.
 *
 * Privacy boundary: this runs only when the bridge is enabled AND at least one
 * enabled rule matches "收到通知" (or "*"). The parsed text never leaves the device
 * unless the user explicitly configures a cloud AI rule for this signal.
 */
object RealityNotificationBridge {
    private const val PREFS = "native_reality_bridge"
    private const val SEEN_KEY = "notification_seen"
    private const val DEDUPE_MS = 60_000L
    private const val MAX_SEEN = 120

    fun onNotificationPosted(context: Context, sbn: StatusBarNotification?) {
        val app = context.applicationContext
        if (sbn == null || !NativeRealityBridge.wantsNotificationSignals(app)) return
        if (sbn.packageName == app.packageName) return
        val notification = sbn.notification ?: return
        if (notification.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        if (notification.flags and Notification.FLAG_ONGOING_EVENT != 0) return
        val extras = notification.extras ?: return

        val title = text(extras.getCharSequence(Notification.EXTRA_TITLE))
        val body = firstNonBlank(
            text(extras.getCharSequence(Notification.EXTRA_BIG_TEXT)),
            text(extras.getCharSequence(Notification.EXTRA_TEXT)),
            text(extras.getCharSequence(Notification.EXTRA_SUB_TEXT)),
            text(extras.getCharSequence(Notification.EXTRA_INFO_TEXT)),
            text(extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT)),
        )
        if (title.isBlank() && body.isBlank()) return

        val appLabel = appLabel(app, sbn.packageName)
        val content = listOf(title, body).filter { it.isNotBlank() }.joinToString("｜").take(900)
        val payload = ("$appLabel：$content").take(1000)
        val key = sbn.key ?: "${sbn.packageName}:${sbn.id}"
        val contentHash = payload.hashCode().toString()
        if (seenRecently(app, key, contentHash)) return

        val eventId = "native_notification_${System.currentTimeMillis()}_${contentHash.replace("-", "n")}"
        CallControlService.enqueueExternalEvent(app, "收到通知", payload, eventId)
    }

    private fun seenRecently(context: Context, key: String, contentHash: String): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        val previous = runCatching { JSONArray(prefs.getString(SEEN_KEY, "[]") ?: "[]") }.getOrDefault(JSONArray())
        val token = "$key|$contentHash"
        var found = false
        val next = JSONArray()
        for (i in 0 until previous.length()) {
            val item = previous.optJSONObject(i) ?: continue
            if (now - item.optLong("at", 0L) > DEDUPE_MS) continue
            next.put(item)
            if (item.optString("token") == token) found = true
        }
        if (!found) {
            next.put(JSONObject().put("token", token).put("at", now))
        }
        val bounded = JSONArray()
        for (i in (next.length() - MAX_SEEN).coerceAtLeast(0) until next.length()) {
            bounded.put(next.optJSONObject(i))
        }
        prefs.edit().putString(SEEN_KEY, bounded.toString()).apply()
        return found
    }

    private fun appLabel(context: Context, packageName: String): String = runCatching {
        val manager = context.packageManager
        val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            manager.getApplicationInfo(packageName, PackageManager.ApplicationInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            manager.getApplicationInfo(packageName, 0)
        }
        manager.getApplicationLabel(info).toString()
    }.getOrDefault(packageName)

    private fun text(value: CharSequence?): String = value?.toString()?.trim().orEmpty()

    private fun firstNonBlank(vararg values: String): String = values.firstOrNull { it.isNotBlank() }.orEmpty()
}
