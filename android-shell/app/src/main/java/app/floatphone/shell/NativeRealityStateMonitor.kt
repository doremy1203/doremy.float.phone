package app.floatphone.shell

import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONObject

/** Keeps the old manager entry points while delegating to the event-driven service. */
object NativeRealityStateMonitor {
    fun configure(context: Context) = startIfEnabled(context)
    fun restore(context: Context) = startIfEnabled(context)

    private fun startIfEnabled(context: Context) {
        val app = context.applicationContext
        val source = app.getSharedPreferences("native_background_perception", Context.MODE_PRIVATE)
        val enabled = source.getBoolean("enabled", false) &&
            (source.getBoolean("batteryEnabled", false)
                || source.getBoolean("networkEnabled", false)
                || NativeRealityBridge.wantsScreenSignals(app))
        val intent = Intent(app, NativeRealityRealtimeMonitorService::class.java)
        if (enabled) {
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) app.startForegroundService(intent)
                else app.startService(intent)
            }
        } else {
            runCatching { app.stopService(intent) }
        }
    }

    /** Keep the native event monitor baseline aligned with foreground web snapshots. */
    fun observeWebSnapshot(context: Context, json: String) {
        val snapshot = runCatching { JSONObject(json) }.getOrNull() ?: return
        val battery = snapshot.optJSONObject("battery") ?: JSONObject()
        val network = snapshot.optJSONObject("network") ?: JSONObject()
        val prefs = context.applicationContext.getSharedPreferences("native_reality_state_monitor", Context.MODE_PRIVATE)
        val edit = prefs.edit()
        val percent = battery.optInt("percent", -1)
        if (percent in 0..100) edit.putInt("last_battery_percent", percent)
        val type = network.optString("type", "")
        if (type.isNotBlank()) edit.putString("last_network_type", type)
        edit.putLong("web_snapshot_at", System.currentTimeMillis()).apply()
    }

    /** Legacy alarm callback intentionally does nothing; monitoring is event-driven. */
    fun onAlarm(context: Context) = Unit
}
