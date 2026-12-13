package app.floatphone.shell

import android.accessibilityservice.AccessibilityService
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 通话控制无障碍服务。
 *
 * 除原有浮窗/前台应用事件外，负责 Android 原生连续应用停留计时：
 * - 阈值与开关由网页感知面板同步到 SharedPreferences；
 * - 计时不依赖 WebView 的 setInterval；
 * - 达到阈值后先持久化事件，后台尝试唤醒个人云现实桥；
 * - 云端未及时投递时立即回落本机离线规则，不阻塞无障碍交互。
 *
 * 本服务只读取前台包名，不读取其他应用界面内容。用户关闭「前台应用」感知或总开关后，
 * 原生计时立即停止。Android/厂商仍可能在强制停止、关闭无障碍权限或杀进程时中断服务。
 */
class CallControlService : AccessibilityService() {

    companion object {
        @Volatile
        var connected: Boolean = false
            private set
        @Volatile
        private var instance: CallControlService? = null
        private const val PREFS = "native_background_perception"
        private const val QUEUE_KEY = "pending_events"
        private const val CURRENT_PACKAGE_KEY = "current_package"
        private const val DWELL_START_KEY = "dwell_start_at"
        private const val REPORTED_PACKAGE_KEY = "reported_package"
        private const val CHECK_INTERVAL_MS = 15_000L

        /**
         * Feed a native perception event (battery/charging/network) through the same
         * path as usage events: execute non-AI rules natively now, and queue AI
         * rules for the personal cloud so the character can reply with the app
         * closed. Without the accessibility service there is no uploader, so fall
         * back to the local-only capture (non-AI rules still run).
         */
        fun enqueueExternalEvent(context: Context, type: String, payload: String, eventId: String) {
            val app = context.applicationContext
            val instantLocal = NativeRealityBridge.isInstantLocalSignal(type)
            // Two native paths can observe the same power/screen transition (manifest
            // receiver + realtime monitor / dynamic receiver). Collapse them before
            // rule cooldowns so the user does not get a double reaction. Notifications
            // have their own key+content dedupe and must not collapse separate messages.
            if (instantLocal && type != "收到通知") {
                val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                val key = "last_instant_" + type
                val now = System.currentTimeMillis()
                if (now - prefs.getLong(key, 0L) < 1_200L) return
                prefs.edit().putLong(key, now).apply()
            }
            val service = instance
            if (service == null) {
                runCatching { NativeRealityBridge.capture(app, type, payload, eventId, instantLocal = instantLocal) }
                if (MainActivity.isForeground && ShellBus.isWebAlive()) {
                    ShellBus.dispatchOverlayEvent("realityBridge")
                }
                return
            }
            val event = JSONObject()
                .put("id", eventId)
                .put("type", type)
                .put("payload", payload)
                .put("createdAt", System.currentTimeMillis())
            runCatching { service.enqueueEvent(event) }
                .onFailure { NativeRealityBridge.capture(app, type, payload, eventId, instantLocal = instantLocal) }
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private val pendingLock = Any()
    @Volatile private var delivering = false

    private val dwellTicker = object : Runnable {
        override fun run() {
            if (currentPackage.isNotBlank()) {
                getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                    .putLong("current_package_updated_at", System.currentTimeMillis())
                    .apply()
            }
            checkDwellThreshold()
            checkUsageThresholds()
            deliverPendingEvents()
            handler.postDelayed(this, CHECK_INTERVAL_MS)
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        connected = true
        ScreenshotBridge.attach(this)
        ShellBus.dispatchOverlayEvent("accessibility", JSONObject().put("connected", true))

        // 恢复上次计时基准。若进程中断期间系统也重启了服务，仍能继续判断；
        // 下次收到应用切换事件会重新建立准确基准。
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        // 服务重连（安装更新/重启/权限重开）后重新评估一次当天使用时长，
        // 否则旧的 usageSignalTiers 会把已经超时的应用挡到下一个 60 分钟档位。
        prefs.edit().remove("usageSignalTiers").remove("usageSignalDate").apply()
        NativeRealityBridge.clearUsageEventHistory(applicationContext)
        PlayfulAppLockService.ensureRunning(applicationContext)
        currentPackage = prefs.getString(CURRENT_PACKAGE_KEY, "").orEmpty()
        dwellStartAt = prefs.getLong(DWELL_START_KEY, 0L)
        reportedPackage = prefs.getString(REPORTED_PACKAGE_KEY, "").orEmpty()
        registerScreenReceiver()
        handler.removeCallbacks(dwellTicker)
        handler.post(dwellTicker)
    }

    @Volatile private var currentPackage: String = ""
    @Volatile private var dwellStartAt: Long = 0L
    @Volatile private var reportedPackage: String = ""
    private var screenReceiverRegistered = false

    /** Screen/interactive changes are event-driven; no polling is involved. */
    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val type = when (intent?.action) {
                Intent.ACTION_SCREEN_ON -> "屏幕点亮"
                Intent.ACTION_SCREEN_OFF -> "屏幕熄灭"
                Intent.ACTION_USER_PRESENT -> "解锁手机"
                else -> return
            }
            val now = System.currentTimeMillis()
            val eventId = "native_screen_${type.hashCode()}_$now"
            enqueueExternalEvent(applicationContext, type, "", eventId)
        }
    }

    private fun registerScreenReceiver() {
        if (screenReceiverRegistered) return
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
            screenReceiverRegistered = true
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val ev = event ?: return
        if (ev.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = ev.packageName?.toString().orEmpty()
        if (pkg.isEmpty()) return

        updateForegroundPackage(pkg)
        // 应用一打开就立即检查是否已满足锁机/使用时长条件，不再等 15/60 秒轮询。
        checkUsageThresholds(force = true, onlyPackage = pkg)
        // 原有网页感知与其他壳功能继续收到前台应用变化事件。
        ShellBus.dispatchOverlayEvent("foregroundApp", JSONObject().put("package", pkg))
    }

    private fun updateForegroundPackage(pkg: String) {
        if (pkg == currentPackage) return
        currentPackage = pkg
        dwellStartAt = System.currentTimeMillis()
        reportedPackage = ""
        getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(CURRENT_PACKAGE_KEY, currentPackage)
            .putLong(DWELL_START_KEY, dwellStartAt)
            .putString(REPORTED_PACKAGE_KEY, "")
            .apply()
        // 前台切换事件已经到了，直接通知应用锁服务判断，不再等它下一次轮询。
        PlayfulAppLockService.notifyForeground(currentPackage)
    }

    private fun checkDwellThreshold() {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!prefs.getBoolean("enabled", false) || !prefs.getBoolean("foregroundAppEnabled", false)) return
        val pkg = currentPackage
        val startedAt = dwellStartAt
        if (pkg.isBlank() || pkg == packageName || startedAt <= 0L || reportedPackage == pkg) return

        val thresholdMinutes = prefs.getInt("thresholdMinutes", 20).coerceIn(2, 180)
        val dueAt = startedAt + thresholdMinutes * 60_000L
        if (System.currentTimeMillis() < dueAt) return

        val label = try {
            packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
        } catch (_: Throwable) {
            pkg
        }
        if (!hasMatchingRule(prefs, "长时间使用", label)) return
        val event = JSONObject()
            .put("id", "dwell_${Integer.toHexString(pkg.hashCode())}_${startedAt}")
            .put("type", "长时间使用")
            .put("payload", "${label} 已连续使用 ${thresholdMinutes} 分钟")
            .put("createdAt", java.time.Instant.ofEpochMilli(dueAt).toString())

        // 先标记再排队：即使网络重试，也不会为同一段停留不断造新事件。
        reportedPackage = pkg
        prefs.edit().putString(REPORTED_PACKAGE_KEY, pkg).apply()
        enqueueEvent(event)
        showReturnToStudyNotification(label, "已连续使用 ${thresholdMinutes} 分钟", prefs)
    }

    /** 检查系统当天累计使用时长，处理「应用用太久」规则。
     *  force=true 时忽略 60 秒节流，只检查刚切到前台的应用（打开应用立即判断）。 */
    private fun checkUsageThresholds(force: Boolean = false, onlyPackage: String? = null) {
        val now = System.currentTimeMillis()
        if (!force && now - lastUsageCheckAt < 60_000L) return
        lastUsageCheckAt = now

        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!prefs.getBoolean("enabled", false) || !prefs.getBoolean("usageStatsEnabled", false)) return

        val raw = try { PerceptionBridge(this).usageStatsJson(50) } catch (_: Throwable) { "[]" }
        val entries = try { JSONArray(raw) } catch (_: Throwable) { JSONArray() }
        if (entries.length() == 0) return

        val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(now))
        val savedDate = prefs.getString("usageSignalDate", "").orEmpty()
        val tiers = try {
            JSONObject(if (savedDate == today) prefs.getString("usageSignalTiers", "{}") ?: "{}" else "{}")
        } catch (_: Throwable) { JSONObject() }
        val overrides = try { JSONArray(prefs.getString("usageOverrides", "[]") ?: "[]") } catch (_: Throwable) { JSONArray() }
        val defaultThreshold = prefs.getInt("usageSignalMinutes", 60).coerceIn(0, 720)

        for (i in 0 until entries.length()) {
            val entry = entries.optJSONObject(i) ?: continue
            val pkg = entry.optString("package")
            val label = entry.optString("label").ifBlank { pkg }
            val minutes = entry.optInt("minutes", 0)
            if (pkg.isBlank() || minutes <= 0) continue
            if (onlyPackage != null && pkg != onlyPackage) continue

            var threshold = defaultThreshold
            for (j in 0 until overrides.length()) {
                val override = overrides.optJSONObject(j) ?: continue
                val pattern = override.optString("pattern").trim()
                if (pattern.isBlank()) continue
                if (label.contains(pattern, ignoreCase = true) || pkg.contains(pattern, ignoreCase = true)) {
                    threshold = override.optInt("minutes", defaultThreshold).coerceIn(0, 720)
                    break
                }
            }
            if (threshold <= 0) continue
            val tier = minutes / threshold
            if (tier <= 0 || tier <= tiers.optInt(pkg, 0)) continue

            if (!hasMatchingRule(prefs, "应用用太久", label)) continue
            val event = JSONObject()
                .put("id", "usage_${Integer.toHexString(pkg.hashCode())}_${today.replace("-", "")}_${tier}")
                .put("type", "应用用太久")
                .put("payload", "${label} 今天已累计使用 ${minutes} 分钟")
                .put("createdAt", java.time.Instant.ofEpochMilli(now).toString())
            enqueueEvent(event)
            tiers.put(pkg, tier)
            showReturnToStudyNotification(label, "今天已累计使用 ${minutes} 分钟", prefs)
        }

        prefs.edit()
            .putString("usageSignalDate", today)
            .putString("usageSignalTiers", tiers.toString())
            .apply()
    }

    @Volatile private var lastUsageCheckAt: Long = 0L

    /** 仅上传能命中用户已启用现实桥规则的应用事件，避免把无关应用名送上云。 */
    private fun hasMatchingRule(
        prefs: android.content.SharedPreferences,
        eventType: String,
        label: String,
    ): Boolean {
        val rules = try { JSONArray(prefs.getString("ruleFilters", "[]") ?: "[]") } catch (_: Throwable) { JSONArray() }
        for (i in 0 until rules.length()) {
            val rule = rules.optJSONObject(i) ?: continue
            val type = rule.optString("matchType")
            if (type != "*" && type != eventType) continue
            val filter = rule.optString("payloadFilter").trim()
            val terms = filter.split("|", ",").map { it.trim().lowercase() }.filter { it.isNotEmpty() }
            if (terms.isEmpty() || terms.any { label.lowercase().contains(it) }) return true
        }
        return false
    }

    /**
     * Android 不保证允许后台服务直接抢前台打开另一个 App。
     * 因此提供本地通知的一键返回操作；用户点击后由 PendingIntent 正常启动目标学习软件。
     */
    private fun showReturnToStudyNotification(label: String, detail: String, prefs: android.content.SharedPreferences) {
        val targetPackage = prefs.getString("targetPackage", "").orEmpty()
        if (targetPackage.isBlank()) return
        val filter = prefs.getString("targetFilter", "").orEmpty()
        val terms = filter.split("|", ",").map { it.trim().lowercase() }.filter { it.isNotEmpty() }
        if (terms.isNotEmpty() && terms.none { label.lowercase().contains(it) }) return

        val launchIntent = packageManager.getLaunchIntentForPackage(targetPackage) ?: return
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val pendingIntent = PendingIntent.getActivity(
            this,
            targetPackage.hashCode(),
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel("native_focus_reminder", "专注提醒", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "应用连续使用达到设定时长时，提供返回学习软件的快捷操作"
                    setShowBadge(false)
                },
            )
        }
        val notification = NotificationCompat.Builder(this, "native_focus_reminder")
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("小手机 · 专注提醒")
            .setContentText("${label} ${detail}，点此返回学习软件")
            .setContentIntent(pendingIntent)
            .addAction(NotificationCompat.Action(0, "返回学习软件", pendingIntent))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()
        runCatching { manager.notify(42_013, notification) }
    }

    internal fun enqueueEvent(event: JSONObject) {
        val id = event.optString("id")
        val type = event.optString("type")
        val payload = event.optString("payload")
        val instantLocal = NativeRealityBridge.isInstantLocalSignal(type)
        // 先在本机判定是否真的需要 AI。纯设备动作/预设离线回复不再上传 Supabase；
        // 只有用户配置了 AI 生成或要求角色生成回复的规则，才进入云端队列。
        val requiresCloudAI = runCatching {
            NativeRealityBridge.requiresCloudAI(applicationContext, type, payload)
        }.getOrDefault(false)
        runCatching {
            NativeRealityBridge.capture(applicationContext, type, payload, id, instantLocal = instantLocal)
        }
        // State-change signals always finish locally. Foreground AI turns are handled
        // by the WebView's direct model call; sending them to the cloud as well caused
        // both a duplicate and a visible delay when the cloud was unstable.
        if (instantLocal) {
            if (MainActivity.isForeground && ShellBus.isWebAlive()) {
                ShellBus.dispatchOverlayEvent("realityBridge")
            }
            return
        }
        if (requiresCloudAI && MainActivity.isForeground) {
            if (ShellBus.isWebAlive()) ShellBus.dispatchOverlayEvent("realityBridge")
            return
        }
        if (!requiresCloudAI) return
        synchronized(pendingLock) {
            val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val queue = try { JSONArray(prefs.getString(QUEUE_KEY, "[]") ?: "[]") } catch (_: Throwable) { JSONArray() }
            for (i in 0 until queue.length()) {
                if (queue.optJSONObject(i)?.optString("id") == id) return
            }
        }
        // 事件先进入原生持久队列，再由后台线程尝试云端接管。
        event.put("queuedAt", System.currentTimeMillis())
        synchronized(pendingLock) {
            val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val queue = try { JSONArray(prefs.getString(QUEUE_KEY, "[]") ?: "[]") } catch (_: Throwable) { JSONArray() }
            for (i in 0 until queue.length()) {
                if (queue.optJSONObject(i)?.optString("id") == id) return
            }
            queue.put(event)
            val bounded = JSONArray()
            for (i in (queue.length() - 20).coerceAtLeast(0) until queue.length()) bounded.put(queue.getJSONObject(i))
            prefs.edit().putString(QUEUE_KEY, bounded.toString()).apply()
        }
    }

    /** 云端先异步接管；短时间未收到通知投递回执，就执行本机离线兜底。 */
    private fun deliverPendingEvents() {
        if (delivering) return
        val events = synchronized(pendingLock) {
            val raw = getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(QUEUE_KEY, "[]") ?: "[]"
            try { JSONArray(raw) } catch (_: Throwable) { JSONArray() }
        }
        if (events.length() == 0) return

        delivering = true
        Thread({
            try {
                for (i in 0 until events.length()) {
                    val event = events.optJSONObject(i) ?: continue
                    val id = event.optString("id").trim()
                    if (id.isBlank()) continue
                    if (event.optBoolean("fallbackSent", false)) {
                        removePendingEvent(id)
                        continue
                    }
                    val completed = runCatching { deliverCloudThenFallback(event) }.getOrDefault(false)
                    if (completed) removePendingEvent(id)
                }
            } finally {
                delivering = false
            }
        }, "native-reality-bridge-local").start()
    }

    private fun deliverCloudThenFallback(event: JSONObject): Boolean {
        val id = event.optString("id").trim()
        if (id.isBlank()) return false
        // While the page is alive, the WebView replay owns AI rules and calls the
        // configured model directly. Do not post to the cloud or write a fallback
        // receipt that would suppress that local reply.
        if (MainActivity.isForeground) {
            if (ShellBus.isWebAlive()) ShellBus.dispatchOverlayEvent("realityBridge")
            return true
        }
        val cloudAccepted = postBridgeEvent(event)
        if (cloudAccepted) {
            // Realtime push normally arrives quickly. Do not hold the native queue for minutes.
            repeat(6) {
                if (hasPostedBridgeReceipt(id)) {
                    NativeRealityBridge.markCloudDelivered(
                        applicationContext,
                        event.optString("type"),
                        event.optString("payload"),
                    )
                    return true
                }
                try { Thread.sleep(1_500L) } catch (_: InterruptedException) { Thread.currentThread().interrupt(); return false }
            }
        }
        val delivered = runCatching {
            NativeRealityBridge.postOfflineNotificationFallback(
                applicationContext, id, event.optString("type"), event.optString("payload")
            )
        }.getOrDefault(false)
        if (delivered) {
            postBridgeReceipt(id, "fallback")
            return true
        }
        // The cloud has durably accepted the event even if no local offline rule is configured.
        return cloudAccepted
    }

    private fun postBridgeEvent(event: JSONObject): Boolean = runCatching {
        val site = MainActivity.SITE_URL.trimEnd('/')
        val body = JSONObject()
            .put("id", event.optString("id"))
            .put("type", event.optString("type"))
            .put("payload", event.optString("payload"))
            .put("createdAt", runCatching {
                java.time.Instant.parse(event.optString("createdAt")).toEpochMilli()
            }.getOrDefault(event.optLong("queuedAt", System.currentTimeMillis())))
            .put("notifyAlreadyShown", false)
        val response = bridgeRequest("$site/api/push/bridge-native-event", "POST", body.toString())
        response?.optBoolean("queued", false) == true
    }.getOrDefault(false)

    private fun hasPostedBridgeReceipt(eventId: String): Boolean = runCatching {
        val site = MainActivity.SITE_URL.trimEnd('/')
        val response = bridgeRequest("$site/api/push/bridge-native-event/receipt?id=$eventId", "GET", null)
        response?.optBoolean("displayed", false) == true
    }.getOrDefault(false)

    private fun postBridgeReceipt(eventId: String, status: String) {
        runCatching {
            val site = MainActivity.SITE_URL.trimEnd('/')
            bridgeRequest(
                "$site/api/push/bridge-native-event/receipt",
                "POST",
                JSONObject().put("eventId", eventId).put("status", status).toString(),
            )
        }
    }

    private fun bridgeRequest(url: String, method: String, body: String?): JSONObject? {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 3_000
            readTimeout = if (method == "POST") 10_000 else 2_500
            setRequestProperty("Accept", "application/json")
            val cookie = CookieManager.getInstance().getCookie(MainActivity.SITE_URL).orEmpty()
            if (cookie.isNotBlank()) setRequestProperty("Cookie", cookie)
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
        }
        return try {
            if (body != null) connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (code in 200..299 && text.isNotBlank()) JSONObject(text) else null
        } finally {
            connection.disconnect()
        }
    }

    private fun removePendingEvent(id: String) {
        synchronized(pendingLock) {
            val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val old = try { JSONArray(prefs.getString(QUEUE_KEY, "[]") ?: "[]") } catch (_: Throwable) { JSONArray() }
            val next = JSONArray()
            for (i in 0 until old.length()) {
                val item = old.optJSONObject(i) ?: continue
                if (item.optString("id") != id) next.put(item)
            }
            prefs.edit().putString(QUEUE_KEY, next.toString()).apply()
        }
    }

    override fun onInterrupt() {
        // 无需处理：本服务不阻塞任何交互
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        connected = false
        if (screenReceiverRegistered) {
            runCatching { unregisterReceiver(screenReceiver) }
            screenReceiverRegistered = false
        }
        handler.removeCallbacks(dwellTicker)
        ScreenshotBridge.attach(null)
        super.onDestroy()
    }
}
