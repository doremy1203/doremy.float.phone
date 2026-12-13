package app.floatphone.shell

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/** Visible, user-enabled event-driven battery and network monitor. */
class NativeRealityRealtimeMonitorService : Service() {
    companion object {
        const val ACTION_STOP = "app.floatphone.shell.action.STOP_REALITY_REALTIME_MONITOR"
        private const val CHANNEL_ID = "reality_bridge_realtime_monitor"
        private const val NOTIFICATION_ID = 7327
        private const val PREFS = "native_reality_state_monitor"
        /** The page samples at 20–600s (default 60s); stay quiet while it is alive. */
        private const val WEB_SAMPLING_FRESH_MS = 90_000L
    }

    private var batteryRegistered = false
    private var screenRegistered = false
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var connectivityManager: ConnectivityManager? = null
    private var lastBattery = -1
    private var lastCharging: Boolean? = null
    private var lastNetworkType = ""

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        startForeground(NOTIFICATION_ID, buildNotification())
        registerBatteryMonitor()
        registerNetworkMonitor()
        registerScreenMonitor()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopMonitoring()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        val settings = getSharedPreferences("native_background_perception", Context.MODE_PRIVATE)
        val enabled = settings.getBoolean("enabled", false) &&
            (settings.getBoolean("batteryEnabled", false)
                || settings.getBoolean("networkEnabled", false)
                || NativeRealityBridge.wantsScreenSignals(this))
        if (!enabled) {
            stopMonitoring()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        return START_STICKY
    }

    private fun registerBatteryMonitor() {
        if (batteryRegistered) return
        val filter = IntentFilter(Intent.ACTION_BATTERY_CHANGED)
        val sticky = if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(batteryReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("DEPRECATION")
            registerReceiver(batteryReceiver, filter)
        }
        batteryRegistered = true
        // Initial sticky state only establishes a baseline.
        sticky?.let { updateBattery(it, emit = false) }
    }

    /** The page is still sampling battery/network, so it owns thresholding and
     *  rate limiting. The native service only fills the gap after the WebView stops. */
    private fun webIsSampling(): Boolean {
        val at = getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong("web_snapshot_at", 0L)
        return at > 0L && System.currentTimeMillis() - at < WEB_SAMPLING_FRESH_MS
    }

    private val batteryReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == Intent.ACTION_BATTERY_CHANGED) updateBattery(intent, emit = true)
        }
    }

    private fun updateBattery(intent: Intent, emit: Boolean) {
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1)
        val percent = if (level >= 0) (level * 100 / scale).coerceIn(0, 100) else -1
        val settings = getSharedPreferences("native_background_perception", Context.MODE_PRIVATE)
        val monitorPrefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val batteryEnabled = settings.getBoolean("enabled", false) && settings.getBoolean("batteryEnabled", false)
        val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL

        if (emit && batteryEnabled && percent in 0..100) {
            // ACTION_POWER_CONNECTED/DISCONNECTED manifest receivers are not
            // delivered reliably on every OEM. BatteryManager's status is, and
            // this service is already listening to ACTION_BATTERY_CHANGED, so
            // use it as the reliable charging signal. The web rule cooldown
            // deduplicates if the page samples the same transition too.
            val previousCharging = lastCharging
            if (previousCharging != null && previousCharging != charging) {
                val type = if (charging) "充电开始" else "充电结束"
                CallControlService.enqueueExternalEvent(
                    this, type, "${percent}%",
                    "native_charge_${if (charging) "start" else "end"}_${System.currentTimeMillis()}",
                )
            }
            lastCharging = charging
        } else if (lastCharging == null && percent in 0..100) {
            // Initial sticky state only establishes a baseline.
            lastCharging = charging
        }

        if (emit && batteryEnabled && percent in 0..100 && !webIsSampling()) {
            val previous = if (lastBattery >= 0) lastBattery else monitorPrefs.getInt("last_battery_percent", -1)
            val low = settings.getInt("batteryLowPercent", 20).coerceIn(1, 99)
            val step = settings.getInt("batteryStepPercent", 5).coerceIn(1, 50)
            val crossedLow = previous in 0..100 && previous > low && percent <= low
            val droppedStep = previous in 0..100 && percent < previous && previous - percent >= step
            if (crossedLow || droppedStep) {
                val type = if (percent <= low) "电量偏低" else "电量变化"
                CallControlService.enqueueExternalEvent(this, type, "${percent}%",
                    "native_battery_${System.currentTimeMillis()}_${percent}")
            }
        }
        if (percent in 0..100) {
            lastBattery = percent
            monitorPrefs.edit().putInt("last_battery_percent", percent).apply()
        }
    }

    private fun registerNetworkMonitor() {
        if (networkCallback != null) return
        val cm = getSystemService(CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        connectivityManager = cm
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = Unit

            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                val type = networkType(caps)
                val settings = getSharedPreferences("native_background_perception", Context.MODE_PRIVATE)
                if (!settings.getBoolean("enabled", false) || !settings.getBoolean("networkEnabled", false)) return
                val previous = lastNetworkType
                if (previous.isNotBlank() && type.isNotBlank() && type != previous && !webIsSampling()) {
                    val eventType = if (type == "wifi") "连接到 WiFi"
                        else "网络切换到" + if (type == "cellular") "移动网络" else type
                    val payload = if (type == "cellular" && !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)) "计费网络" else ""
                    CallControlService.enqueueExternalEvent(this@NativeRealityRealtimeMonitorService, eventType, payload,
                        "native_network_${System.currentTimeMillis()}_${type}")
                }
                if (type.isNotBlank()) {
                    lastNetworkType = type
                    getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("last_network_type", type).apply()
                }
            }

            override fun onLost(network: Network) {
                val active = cm.activeNetwork
                val activeCaps = active?.let { cm.getNetworkCapabilities(it) }
                if (activeCaps != null) {
                    // During Wi-Fi/mobile handover Android may report the old network lost
                    // after the replacement is already active. CapabilitiesChanged handles it.
                    return
                }
                val settings = getSharedPreferences("native_background_perception", Context.MODE_PRIVATE)
                if (!settings.getBoolean("enabled", false) || !settings.getBoolean("networkEnabled", false)) return
                if (lastNetworkType.isNotBlank() && lastNetworkType != "none") {
                    if (!webIsSampling()) {
                        CallControlService.enqueueExternalEvent(
                            this@NativeRealityRealtimeMonitorService,
                            "网络断开",
                            "当前没有可用网络",
                            "native_network_lost_${System.currentTimeMillis()}",
                        )
                    }
                    lastNetworkType = "none"
                    getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                        .putString("last_network_type", "none").apply()
                }
            }
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) cm.registerDefaultNetworkCallback(callback)
            else cm.registerNetworkCallback(
                android.net.NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(),
                callback,
            )
            networkCallback = callback
            val current = cm.getNetworkCapabilities(cm.activeNetwork)
            val type = current?.let(::networkType).orEmpty()
            if (type.isNotBlank()) {
                lastNetworkType = type
                getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("last_network_type", type).apply()
            }
        } catch (_: Throwable) {
            networkCallback = null
        }
    }

    private fun networkType(caps: NetworkCapabilities): String = when {
        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
        else -> "other"
    }

    private fun registerScreenMonitor() {
        if (screenRegistered) return
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_USER_PRESENT)
        }
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(screenReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(screenReceiver, filter)
            }
            screenRegistered = true
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val type = when (intent?.action) {
                Intent.ACTION_SCREEN_ON -> "屏幕点亮"
                Intent.ACTION_SCREEN_OFF -> "屏幕熄灭"
                Intent.ACTION_USER_PRESENT -> "解锁手机"
                else -> return
            }
            CallControlService.enqueueExternalEvent(
                this@NativeRealityRealtimeMonitorService,
                type,
                "",
                "native_screen_${type.hashCode()}_${System.currentTimeMillis()}",
            )
        }
    }

    private fun stopMonitoring() {
        if (batteryRegistered) {
            runCatching { unregisterReceiver(batteryReceiver) }
            batteryRegistered = false
        }
        if (screenRegistered) {
            runCatching { unregisterReceiver(screenReceiver) }
            screenRegistered = false
        }
        networkCallback?.let { callback -> runCatching { connectivityManager?.unregisterNetworkCallback(callback) } }
        networkCallback = null
        connectivityManager = null
    }

    override fun onDestroy() {
        stopMonitoring()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
            manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "现实桥 · 实时状态监测", NotificationManager.IMPORTANCE_LOW)
                .apply { description = "用户开启后，实时监听电量变化与网络切换。" })
        }
    }

    private fun buildNotification(): Notification {
        val open = PendingIntent.getActivity(this, 7328,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 7329,
            Intent(this, NativeRealityRealtimeMonitorService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_info_details)
            .setContentTitle("现实桥正在实时监测")
            .setContentText("按已开启的项目监听电量与网络变化。点“停止监测”可关闭。")
            .setContentIntent(open).addAction(0, "停止监测", stop).setOngoing(true).build()
    }
}
