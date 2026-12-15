package app.floatphone.shell

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Daily alarm receiver that asks the live WebView to run the automatic backup. */
class AutoBackupAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != AutoBackupScheduler.ACTION_DUE) return
        AutoBackupScheduler.onAlarm(context)
    }
}
