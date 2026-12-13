package app.floatphone.shell

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * 本机延迟规则队列。只接管不需要 AI 的 raw/template 规则；
 * 需要模型生成的规则继续走云端处理，避免把模型提示词当成离线回复。
 */
object NativeRealityDelayManager {
    private const val PREFS = "native_reality_delayed_rules"
    private const val KEY_TASKS = "tasks"
    private const val MAX_TASKS = 50

    @Synchronized
    fun configure(context: Context, rules: JSONArray) {
        val app = context.applicationContext
        val enabledIds = HashSet<String>()
        for (i in 0 until rules.length()) {
            val rule = rules.optJSONObject(i) ?: continue
            val id = rule.optString("id").trim()
            if (id.isNotEmpty()
                && rule.optBoolean("enabled", false)
                && rule.optLong("delayMinutes", 0L) > 0L) {
                enabledIds.add(id)
            }
        }
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val tasks = readTasks(prefs.getString(KEY_TASKS, "[]"))
        val kept = JSONArray()
        for (i in 0 until tasks.length()) {
            val task = tasks.optJSONObject(i) ?: continue
            val id = task.optString("id")
            if (task.optString("ruleId") in enabledIds) {
                kept.put(task)
                scheduleAt(app, id, task.optLong("dueAt", 0L))
            } else {
                cancel(app, id)
            }
        }
        prefs.edit().putString(KEY_TASKS, kept.toString()).commit()
    }

    @Synchronized
    fun enqueue(
        context: Context,
        ruleId: String,
        type: String,
        payload: String,
        sourceEventId: String,
        delayMinutes: Long,
        dueAtOverride: Long = 0L,
    ): String? {
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val tasks = readTasks(prefs.getString(KEY_TASKS, "[]"))
        val existing = (0 until tasks.length())
            .mapNotNull { tasks.optJSONObject(it) }
            .firstOrNull { it.optString("sourceEventId") == sourceEventId && it.optString("ruleId") == ruleId }
        if (existing != null) {
            val existingId = existing.optString("id")
            scheduleAt(app, existingId, existing.optLong("dueAt", 0L))
            return existingId
        }
        val id = "dly_" + UUID.randomUUID().toString().replace("-", "").take(20)
        val minutes = delayMinutes.coerceIn(1L, 10080L)
        val task = JSONObject()
            .put("id", id)
            .put("ruleId", ruleId)
            .put("type", type)
            .put("payload", payload.take(1200))
            .put("sourceEventId", sourceEventId)
            .put("dueAt", dueAtOverride.takeIf { it > System.currentTimeMillis() }
                ?: (System.currentTimeMillis() + minutes * 60_000L))
            .put("createdAt", System.currentTimeMillis())
        while (tasks.length() >= MAX_TASKS) {
            val oldest = tasks.optJSONObject(0)
            if (oldest != null) cancel(app, oldest.optString("id"))
            tasks.remove(0)
        }
        tasks.put(task)
        if (!prefs.edit().putString(KEY_TASKS, tasks.toString()).commit()) return null
        scheduleAt(app, id, task.optLong("dueAt"))
        return id
    }

    @Synchronized
    fun restore(context: Context) {
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val tasks = readTasks(prefs.getString(KEY_TASKS, "[]"))
        val now = System.currentTimeMillis()
        var changed = false
        for (i in 0 until tasks.length()) {
            val task = tasks.optJSONObject(i) ?: continue
            val id = task.optString("id")
            var dueAt = task.optLong("dueAt", 0L)
            if (dueAt <= now) {
                dueAt = now + 1_000L
                task.put("dueAt", dueAt)
                changed = true
            }
            scheduleAt(app, id, dueAt)
        }
        if (changed) prefs.edit().putString(KEY_TASKS, tasks.toString()).commit()
    }

    @Synchronized
    fun onAlarm(context: Context, taskId: String) {
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val tasks = readTasks(prefs.getString(KEY_TASKS, "[]"))
        var task: JSONObject? = null
        val remaining = JSONArray()
        for (i in 0 until tasks.length()) {
            val item = tasks.optJSONObject(i) ?: continue
            if (item.optString("id") == taskId) task = item else remaining.put(item)
        }
        val due = task ?: return
        // 先从持久队列摘除，避免进程重启后重复执行同一个延迟动作。
        prefs.edit().putString(KEY_TASKS, remaining.toString()).commit()
        cancel(app, taskId)
        NativeRealityBridge.capture(
            app,
            due.optString("type"),
            due.optString("payload"),
            "native_delay:$taskId",
            due.optString("ruleId"),
        )
    }

    @Synchronized
    fun cancelAll(context: Context) {
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val tasks = readTasks(prefs.getString(KEY_TASKS, "[]"))
        for (i in 0 until tasks.length()) cancel(app, tasks.optJSONObject(i)?.optString("id").orEmpty())
        prefs.edit().putString(KEY_TASKS, "[]").commit()
    }

    private fun scheduleAt(context: Context, id: String, at: Long) {
        if (id.isBlank() || at <= 0L) return
        val manager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val pending = pendingIntent(context, id)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && manager.canScheduleExactAlarms()) {
            runCatching {
                manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
            }.onFailure {
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
            }
        } else {
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
        }
    }

    private fun pendingIntent(context: Context, id: String): PendingIntent {
        val intent = Intent(context, NativeRealityDelayReceiver::class.java)
            .setAction(NativeRealityDelayReceiver.ACTION_DELAY_DUE)
            .setData(Uri.parse("floatphone://reality-delay/${Uri.encode(id)}"))
            .putExtra(NativeRealityDelayReceiver.EXTRA_TASK_ID, id)
        return PendingIntent.getBroadcast(
            context, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun cancel(context: Context, id: String) {
        if (id.isBlank()) return
        val pending = pendingIntent(context, id)
        (context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager)?.cancel(pending)
        pending.cancel()
    }

    private fun readTasks(raw: String?): JSONArray =
        runCatching { JSONArray(raw ?: "[]") }.getOrElse { JSONArray() }
}
