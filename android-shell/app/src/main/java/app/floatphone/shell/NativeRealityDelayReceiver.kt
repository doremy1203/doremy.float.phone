package app.floatphone.shell

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class NativeRealityDelayReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != ACTION_DELAY_DUE) return
        val taskId = intent.getStringExtra(EXTRA_TASK_ID).orEmpty()
        if (taskId.isBlank()) return
        NativeRealityDelayManager.onAlarm(context, taskId)
    }

    companion object {
        const val ACTION_DELAY_DUE = "app.floatphone.shell.NATIVE_REALITY_DELAY_DUE"
        const val EXTRA_TASK_ID = "task_id"
    }
}
