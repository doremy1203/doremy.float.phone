package app.floatphone.shell

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

/** Exact, reboot-restorable schedule for the character's target-app lock. */
object PlayfulAppLockScheduler {
    const val ACTION_DUE = "app.floatphone.shell.PLAYFUL_APP_LOCK_DUE"
    private const val PREFS = "playful_app_lock_schedule_v1"
    private const val KEY_TASKS = "tasks"
    private const val KEY_ACTIVE = "active_id"
    private const val MAX_DURATION_MS = 6 * 60 * 60 * 1000L
    private const val RETRY_DELAY_MS = 5 * 60 * 1000L
    private const val TAG = "PlayfulAppLockScheduler"

    fun schedule(
        context: Context, id: String, startAt: Long, endAt: Long,
        targetsJson: String, labelsJson: String, charId: String, charName: String,
        avatar: String, styleJson: String, sessionId: String,
    ): JSONObject = runCatching {
        val key = id.trim()
        if (key.isEmpty() || startAt <= 0L || endAt <= startAt) {
            return@runCatching JSONObject().put("ok", false).put("reason", "锁定开始和结束时间无效")
        }
        val targets = JSONArray(targetsJson)
        if (targets.length() !in 1..10) {
            return@runCatching JSONObject().put("ok", false).put("reason", "一次最多选择 10 个应用")
        }
        val targetList = (0 until targets.length()).map { targets.optString(it) }.filter { it.isNotBlank() }
        val validation = PlayfulAppLockService.validateTargets(context, targetList)
        if (!validation.optBoolean("ok")) return@runCatching validation
        if (endAt <= System.currentTimeMillis()) {
            return@runCatching JSONObject().put("ok", false).put("reason", "锁定结束时间已经过去")
        }
        // The web tool caps a scheduled lock at six hours; enforce the same promise
        // here so a direct bridge call cannot create a multi-day lock.
        if (endAt - startAt > MAX_DURATION_MS) {
            return@runCatching JSONObject().put("ok", false).put("reason", "定时锁最长 6 小时")
        }
        val task = JSONObject()
            .put("id", key).put("startAt", startAt).put("endAt", endAt)
            .put("targets", targetsJson).put("labels", labelsJson)
            .put("charId", charId).put("charName", charName).put("avatar", avatar)
            .put("style", styleJson).put("sessionId", sessionId)
        val tasks = readTasks(context)
        tasks.put(key, task)
        writeTasks(context, tasks)
        if (startAt <= System.currentTimeMillis() + 1000L) {
            val started = startTask(context, task)
            tasks.remove(key)
            writeTasks(context, tasks)
            if (!started.optBoolean("ok")) return@runCatching started
        } else {
            try {
                scheduleAlarm(context, key, startAt)
            } catch (error: Throwable) {
                tasks.remove(key)
                writeTasks(context, tasks)
                throw error
            }
        }
        JSONObject().put("ok", true).put("id", key).put("startAt", startAt).put("endAt", endAt)
            .put("apps", targets)
    }.getOrElse { JSONObject().put("ok", false).put("reason", it.message ?: "定时锁应用排程失败") }

    fun cancel(context: Context, id: String): Boolean = runCatching {
        val key = id.trim()
        if (key.isEmpty()) return@runCatching false
        val tasks = readTasks(context)
        tasks.remove(key)
        writeTasks(context, tasks)
        cancelAlarm(context, key)
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (prefs.getString(KEY_ACTIVE, "") == key) {
            PlayfulAppLockService.stop(context)
            prefs.edit().remove(KEY_ACTIVE).apply()
        }
        true
    }.getOrDefault(false)

    fun cancelAll(context: Context) {
        val tasks = readTasks(context)
        val keys = tasks.keys()
        while (keys.hasNext()) cancelAlarm(context, keys.next())
        writeTasks(context, JSONObject())
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val active = prefs.getString(KEY_ACTIVE, "").orEmpty()
        if (active.isNotBlank()) {
            PlayfulAppLockService.stop(context)
            prefs.edit().remove(KEY_ACTIVE).apply()
        }
    }

    fun restore(context: Context) {
        val tasks = readTasks(context)
        val now = System.currentTimeMillis()
        // Iterate over a snapshot: removing entries while walking JSONObject.keys()
        // throws ConcurrentModificationException on the second task and BootReceiver
        // would silently swallow it, leaving every later lock unrestored.
        val ids = tasks.keys().asSequence().toList()
        for (key in ids) {
            val task = tasks.optJSONObject(key) ?: continue
            when {
                task.optLong("endAt", 0L) <= now -> {
                    tasks.remove(key)
                    cancelAlarm(context, key)
                }
                task.optLong("startAt", 0L) <= now -> {
                    val result = startTask(context, task)
                    if (result.optBoolean("ok")) {
                        tasks.remove(key)
                        cancelAlarm(context, key)
                    } else {
                        // Keep the promise: retry instead of dropping the task silently.
                        Log.w(TAG, "restore start failed for $key: ${result.optString("reason")}")
                        retryLater(context, tasks, key, task, now)
                    }
                }
                else -> runCatching { scheduleAlarm(context, key, task.optLong("startAt", now + 1000L)) }
                    .onFailure { Log.w(TAG, "restore schedule failed for $key: ${it.message}") }
            }
        }
        writeTasks(context, tasks)
    }

    internal fun onAlarm(context: Context, id: String) {
        val tasks = readTasks(context)
        val task = tasks.optJSONObject(id) ?: return
        val now = System.currentTimeMillis()
        if (task.optLong("endAt", 0L) <= now) {
            tasks.remove(id)
            writeTasks(context, tasks)
            return
        }
        val result = startTask(context, task)
        if (result.optBoolean("ok")) {
            tasks.remove(id)
            writeTasks(context, tasks)
        } else {
            Log.w(TAG, "scheduled start failed for $id: ${result.optString("reason")}")
            retryLater(context, tasks, id, task, now)
            writeTasks(context, tasks)
        }
    }

    /** Keep a failed task (another lock active, usage access briefly off) and try
     *  again in five minutes, rather than telling the user it was scheduled and
     *  then doing nothing. The retry never outlives the requested end time. */
    private fun retryLater(context: Context, tasks: JSONObject, id: String, task: JSONObject, now: Long) {
        val endAt = task.optLong("endAt", 0L)
        val retryAt = now + RETRY_DELAY_MS
        if (retryAt >= endAt) {
            tasks.remove(id)
            cancelAlarm(context, id)
            return
        }
        task.put("startAt", retryAt)
        tasks.put(id, task)
        runCatching { scheduleAlarm(context, id, retryAt) }
            .onFailure { Log.w(TAG, "retry schedule failed for $id: ${it.message}") }
    }

    private fun startTask(context: Context, task: JSONObject): JSONObject {
        val endAt = task.optLong("endAt", 0L)
        if (endAt <= System.currentTimeMillis()) return JSONObject().put("ok", false).put("reason", "锁定结束时间已经过去")
        val targets = JSONArray(task.optString("targets", "[]"))
        val labelsObject = JSONObject(task.optString("labels", "{}"))
        val targetList = (0 until targets.length()).map { targets.optString(it) }.filter { it.isNotBlank() }
        val labels = targetList.associateWith { labelsObject.optString(it, it) }
        val result = runCatching {
            PlayfulAppLockService.startTargets(
                context, targetList, labels, task.optString("charId"), task.optString("charName", "TA"),
                task.optString("avatar"), task.optString("style", "{}"), 30,
                task.optString("sessionId"), endAt,
            )
        }.getOrElse { JSONObject().put("ok", false).put("reason", it.message ?: "原生锁应用服务启动失败") }
        if (result.optBoolean("ok")) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(KEY_ACTIVE, task.optString("id")).apply()
        }
        return result
    }

    private fun scheduleAlarm(context: Context, id: String, at: Long) {
        val alarm = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pending = pendingIntent(context, id)
        val triggerAt = at.coerceAtLeast(System.currentTimeMillis() + 1000L)
        // A timed lock is a promise to the user: never silently downgrade to an inexact alarm.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarm.canScheduleExactAlarms()) {
            throw IllegalStateException("请先在系统设置中允许 Float 使用精确闹钟，才能保证按指定时间锁应用")
        }
        alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
    }
    private fun cancelAlarm(context: Context, id: String) {
        val pending = pendingIntent(context, id)
        (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).cancel(pending)
        pending.cancel()
    }
    private fun pendingIntent(context: Context, id: String): PendingIntent {
        val intent = Intent(context, PlayfulAppLockScheduleReceiver::class.java)
            .setAction(ACTION_DUE)
            .setData(Uri.parse("floatphone://playful-app-lock/${Uri.encode(id)}"))
            .putExtra("schedule_id", id)
        // Equality includes the data URI, so requestCode 0 is safe here. Using
        // id.hashCode() made two different ids collide and overwrite each other's alarm.
        return PendingIntent.getBroadcast(context, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    private fun readTasks(context: Context) = runCatching {
        JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_TASKS, "{}") ?: "{}")
    }.getOrDefault(JSONObject())
    private fun writeTasks(context: Context, tasks: JSONObject) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_TASKS, tasks.toString()).apply()
    }
}

class PlayfulAppLockScheduleReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == PlayfulAppLockScheduler.ACTION_DUE) {
            PlayfulAppLockScheduler.onAlarm(context, intent.getStringExtra("schedule_id") ?: "")
        }
    }
}
