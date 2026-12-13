package app.floatphone.shell

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class NativeRealityStateMonitorReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != ACTION_SAMPLE) return
        NativeRealityStateMonitor.onAlarm(context)
    }

    companion object {
        const val ACTION_SAMPLE = "app.floatphone.shell.NATIVE_REALITY_STATE_SAMPLE"
    }
}
