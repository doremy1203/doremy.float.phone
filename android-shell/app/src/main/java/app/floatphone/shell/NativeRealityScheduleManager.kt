package app.floatphone.shell

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

/**
 * 本机定时规则调度器。
 *
 * 规则与下一次触发时间持久化在 SharedPreferences；AlarmManager 负责唤醒进程，
 * 因此不依赖 WebView、网页定时器或 Supabase 的分钟扫描器。
 * 普通退后台/进程被系统回收后仍可触发；用户在系统设置中「强行停止」应用时，
 * Android 会阻止闹钟和广播，无法由应用绕过。
 */
object NativeRealityScheduleManager {
    private const val PREFS = "native_reality_schedules"
    private const val KEY_RULES = "rules"
    private const val TAG = "NativeRealitySchedule"

    @Synchronized
    fun configure(context: Context, rules: JSONArray) {
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val old = readRules(prefs.getString(KEY_RULES, "[]"))
        val oldById = HashMap<String, JSONObject>()
        for (i in 0 until old.length()) {
            val item = old.optJSONObject(i) ?: continue
            val id = item.optString("id").trim()
            if (id.isNotEmpty()) oldById[id] = item
        }

        val now = System.currentTimeMillis()
        val saved = JSONArray()
        val activeIds = HashSet<String>()
        for (i in 0 until rules.length()) {
            val rule = rules.optJSONObject(i) ?: continue
            val schedule = rule.optJSONObject("schedule") ?: continue
            val id = rule.optString("id").trim()
            if (id.isEmpty()) continue
            if (rule.optBoolean("requiresCloudAI", false)) continue
            activeIds.add(id)
            val enabled = rule.optBoolean("enabled", false)
            val previous = oldById[id]
            val unchanged = previous != null
                && previous.optBoolean("enabled", false) == enabled
                && previous.optJSONObject("schedule")?.toString() == schedule.toString()
            if (!enabled) {
                cancel(app, id)
                saved.put(JSONObject().put("id", id).put("enabled", false).put("schedule", schedule))
                continue
            }

            val nextAt = if (unchanged) previous!!.optLong("nextAt", 0L).takeIf { it > now }
                ?: nextOccurrence(schedule, now)
            else nextOccurrence(schedule, now)

            val item = JSONObject()
                .put("id", id)
                .put("enabled", true)
                .put("schedule", schedule)
                .put("nextAt", nextAt)
            saved.put(item)
            scheduleAt(app, id, nextAt)
        }

        for (id in oldById.keys) {
            if (id !in activeIds) cancel(app, id)
        }
        prefs.edit().putString(KEY_RULES, saved.toString()).commit()
    }

    @Synchronized
    fun restore(context: Context) {
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val rules = readRules(prefs.getString(KEY_RULES, "[]"))
        val now = System.currentTimeMillis()
        var changed = false
        for (i in 0 until rules.length()) {
            val item = rules.optJSONObject(i) ?: continue
            if (!item.optBoolean("enabled", false) || item.optBoolean("requiresCloudAI", false)) continue
            val id = item.optString("id").trim()
            val schedule = item.optJSONObject("schedule") ?: continue
            if (id.isEmpty()) continue
            var nextAt = item.optLong("nextAt", 0L)
            if (nextAt <= 0L) {
                nextAt = nextOccurrence(schedule, now)
                item.put("nextAt", nextAt)
                changed = true
            }
            // 闹钟若因关机/厂商清理错过，恢复后尽快补触发一次。
            if (nextAt <= now) {
                nextAt = now + 1_000L
                item.put("nextAt", nextAt)
                changed = true
            }
            scheduleAt(app, id, nextAt)
        }
        if (changed) prefs.edit().putString(KEY_RULES, rules.toString()).commit()
    }

    /** Recalculate wall-clock schedules after the user changes local time or timezone. */
    @Synchronized
    fun rescheduleAfterClockChange(context: Context) {
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val rules = readRules(prefs.getString(KEY_RULES, "[]"))
        val now = System.currentTimeMillis()
        for (i in 0 until rules.length()) {
            val item = rules.optJSONObject(i) ?: continue
            if (!item.optBoolean("enabled", false) || item.optBoolean("requiresCloudAI", false)) continue
            val id = item.optString("id").trim()
            val schedule = item.optJSONObject("schedule") ?: continue
            if (id.isEmpty()) continue
            val nextAt = when (schedule.optString("kind")) {
                "daily", "weekly" -> nextOccurrence(schedule, now)
                else -> item.optLong("nextAt", 0L).takeIf { it > now } ?: nextOccurrence(schedule, now)
            }
            item.put("nextAt", nextAt)
            scheduleAt(app, id, nextAt)
        }
        prefs.edit().putString(KEY_RULES, rules.toString()).commit()
    }

    @Synchronized
    fun onAlarm(context: Context, ruleId: String) {
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val rules = readRules(prefs.getString(KEY_RULES, "[]"))
        val item = (0 until rules.length())
            .mapNotNull { rules.optJSONObject(it) }
            .firstOrNull { it.optString("id") == ruleId && it.optBoolean("enabled", false) }
            ?: return
        if (item.optBoolean("requiresCloudAI", false)) {
            cancel(app, ruleId)
            return
        }
        val schedule = item.optJSONObject("schedule") ?: return
        val now = System.currentTimeMillis()
        val previousDue = item.optLong("nextAt", now)
        val nextAt = nextOccurrence(schedule, now, previousDue)
        item.put("nextAt", nextAt)
        // 先持久化下一次触发，再执行规则，避免执行期间进程被杀后永久丢失闹钟。
        prefs.edit().putString(KEY_RULES, rules.toString()).commit()
        scheduleAt(app, ruleId, nextAt)
        NativeRealityBridge.capture(
            app,
            "__native_schedule__",
            ruleId,
            "schedule:${ruleId}:${previousDue}",
        )
    }

    private fun nextOccurrence(schedule: JSONObject, now: Long, previousDue: Long = now): Long {
        return when (schedule.optString("kind")) {
            "interval" -> {
                val interval = schedule.optLong("minutes", 60L).coerceIn(1L, 525600L) * 60_000L
                var due = if (previousDue > 0L) previousDue + interval else now + interval
                if (due <= now) {
                    val missed = ((now - due) / interval) + 1L
                    due += missed * interval
                }
                due
            }
            "daily" -> nextClock(now, schedule.optString("time", "08:00"), null)
            "weekly" -> nextClock(now, schedule.optString("time", "08:00"),
                schedule.optInt("weekday", 0).coerceIn(0, 6))
            else -> {
                // Unknown/corrupt kind used to return 0 and silently disable the rule.
                Log.w(TAG, "unknown schedule kind: ${schedule.optString("kind")}")
                0L
            }
        }
    }

    private fun nextClock(now: Long, value: String, weekday: Int?): Long {
        val parts = value.split(":")
        val hour = parts.getOrNull(0)?.toIntOrNull()?.takeIf { it in 0..23 } ?: 8
        val minute = parts.getOrNull(1)?.toIntOrNull()?.takeIf { it in 0..59 } ?: 0
        val calendar = Calendar.getInstance().apply {
            timeInMillis = now
            set(Calendar.HOUR_OF_DAY, hour)
            set(Calendar.MINUTE, minute)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        if (weekday == null) {
            if (calendar.timeInMillis <= now) calendar.add(Calendar.DAY_OF_YEAR, 1)
        } else {
            val targetDay = if (weekday == 0) Calendar.SUNDAY else Calendar.SUNDAY + weekday
            var delta = (targetDay - calendar.get(Calendar.DAY_OF_WEEK) + 7) % 7
            if (delta == 0 && calendar.timeInMillis <= now) delta = 7
            calendar.add(Calendar.DAY_OF_YEAR, delta)
        }
        return calendar.timeInMillis
    }

    private fun scheduleAt(context: Context, id: String, triggerAt: Long) {
        if (triggerAt <= 0L) return
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val pending = pendingIntent(context, id)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && alarmManager.canScheduleExactAlarms()) {
            runCatching {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
            }.onFailure {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
            }
        } else {
            // 无精确闹钟授权时使用系统允许的非精确空闲闹钟；可能延迟，但仍不依赖 WebView。
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
        }
    }

    private fun pendingIntent(context: Context, id: String): PendingIntent {
        val intent = Intent(context, NativeRealityScheduleReceiver::class.java)
            .setAction(NativeRealityScheduleReceiver.ACTION_SCHEDULE_DUE)
            .setData(Uri.parse("floatphone://reality-schedule/${Uri.encode(id)}"))
            .putExtra(NativeRealityScheduleReceiver.EXTRA_RULE_ID, id)
        // Equality includes the data URI; hashCode() could collide and overwrite alarms.
        return PendingIntent.getBroadcast(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun cancel(context: Context, id: String) {
        val pending = pendingIntent(context, id)
        (context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager)?.cancel(pending)
        pending.cancel()
    }

    private fun readRules(raw: String?): JSONArray =
        runCatching { JSONArray(raw ?: "[]") }.getOrElse { JSONArray() }
}
