package app.floatphone.shell

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent

/**
 * 壳内每日自动备份闹钟。
 *
 * AlarmManager 到点后如果网页还活着，就通过 ShellBus 通知网页生成备份并写进系统下载目录；
 * 如果进程已不在，则只顺延下一次闹钟——数据只会在打开 App 时变化，下次启动网页侧会按
 * lastBackupAt 自动补做，不需要强拉后台 Activity。
 */
object AutoBackupScheduler {
    const val ACTION_DUE = "app.floatphone.shell.AUTO_BACKUP_DUE"
    const val INTERVAL_MS = 24 * 60 * 60 * 1000L
    private const val PREFS = "auto_backup_schedule_v1"
    private const val KEY_NEXT_AT = "next_at"
    private const val REQUEST_CODE = 0x4155

    fun ensureScheduled(context: Context) {
        runCatching {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val now = System.currentTimeMillis()
            val next = prefs.getLong(KEY_NEXT_AT, 0L)
            if (next > now) {
                scheduleAt(context, next)
            } else {
                scheduleAt(context, now + INTERVAL_MS)
            }
        }
    }

    fun restore(context: Context) = ensureScheduled(context)

    fun onAlarm(context: Context) {
        // 网页活着时让它马上检查并执行；没活着就安静顺延。
        ShellBus.evalJs("window.dispatchEvent(new CustomEvent('floatphone-auto-backup',{detail:{source:'native-alarm'}}))")
        scheduleAt(context, System.currentTimeMillis() + INTERVAL_MS)
    }

    private fun scheduleAt(context: Context, at: Long) {
        runCatching {
            val app = context.applicationContext
            val alarm = app.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(app, AutoBackupAlarmReceiver::class.java).setAction(ACTION_DUE)
            val pending = PendingIntent.getBroadcast(
                app,
                REQUEST_CODE,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
            app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong(KEY_NEXT_AT, at).apply()
        }
    }
}
