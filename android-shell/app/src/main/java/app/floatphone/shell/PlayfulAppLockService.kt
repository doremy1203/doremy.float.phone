package app.floatphone.shell

import android.app.AppOpsManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.view.inputmethod.InputMethodManager
import org.json.JSONObject
import org.json.JSONArray
import java.security.SecureRandom

/**
 * 角色应用限制：可同时限制一组指定应用。
 *
 * 这是轻量互动限制，不是设备安全锁；用户可返回与发起角色的私聊协商解除。
 * 锁定有最长时限，且不会覆盖另一个角色尚未结束的锁。
 */
class PlayfulAppLockService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var polling = false
    private var lastShowAt = 0L
    private lateinit var prefs: android.content.SharedPreferences

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        instance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        when (intent?.getStringExtra("action")) {
            "stop" -> {
                stopLock()
                return START_NOT_STICKY
            }
            "temporary-pass" -> {
                val minutes = (intent.getIntExtra("minutes", 1)).coerceIn(1, 5)
                prefs.edit().putLong("passUntil", System.currentTimeMillis() + minutes * 60_000L).apply()
                PlayfulLockActivity.dismissCurrent()
                // 通行证对专注看守锁同样有效：正盖着的专注拦截页也一并撤掉。
                BlockingActivity.dismissCurrent()
                if (!polling && (prefs.getString("target", "") ?: "").isNotBlank()) {
                    polling = true
                    startForegroundInternal()
                    handler.postDelayed(poll, 1200)
                }
                return if (prefs.getBoolean("running", false)) START_STICKY else START_NOT_STICKY
            }
        }

        val incomingTargets = intent?.getStringExtra("targets") ?: prefs.getString("targets", "[]") ?: "[]"
        val targetList = parseTargets(incomingTargets)
        val target = intent?.getStringExtra("target") ?: targetList.firstOrNull().orEmpty()
        if (target.isBlank() || targetList.isEmpty()) {
            stopSelf()
            return START_NOT_STICKY
        }
        val expiresAt = intent?.getLongExtra("expiresAt", 0L)?.takeIf { it > 0L }
            ?: prefs.getLong("expiresAt", 0L).takeIf { it > 0L }
            ?: (System.currentTimeMillis() + 30 * 60_000L)
        if (expiresAt > 0L && expiresAt <= System.currentTimeMillis()) {
            stopLock()
            return START_NOT_STICKY
        }
        val wasRunning = prefs.getBoolean("running", false)
        val startedAt = if (wasRunning && prefs.getLong("startedAt", 0L) > 0L) prefs.getLong("startedAt", 0L) else System.currentTimeMillis()
        prefs.edit()
            .putBoolean("running", true)
            .putLong("startedAt", startedAt)
            .putString("target", target)
            .putString("targets", incomingTargets)
            .putString("labels", intent?.getStringExtra("labels") ?: prefs.getString("labels", "{}") ?: "{}")
            .putString("label", intent?.getStringExtra("label") ?: prefs.getString("label", "") ?: "")
            .putString("password", intent?.getStringExtra("password") ?: prefs.getString("password", "") ?: "")
            .putString("charId", intent?.getStringExtra("charId") ?: prefs.getString("charId", "") ?: "")
            .putString("sessionId", intent?.getStringExtra("sessionId") ?: prefs.getString("sessionId", "") ?: "")
            .putString("charName", intent?.getStringExtra("charName") ?: prefs.getString("charName", "") ?: "")
            .putString("avatar", intent?.getStringExtra("avatar") ?: prefs.getString("avatar", "") ?: "")
            .putString("style", intent?.getStringExtra("style") ?: prefs.getString("style", "{}") ?: "{}")
            .putLong("expiresAt", expiresAt)
            .apply()
        if (!polling) {
            polling = true
            startForegroundInternal()
            handler.postDelayed(poll, 1200)
        }
        return START_STICKY
    }

    private val poll = object : Runnable {
        override fun run() {
            if (!polling) return
            if (!prefs.getBoolean("running", false)) {
                stopLock()
                return
            }
            val now = System.currentTimeMillis()
            var expiresAt = prefs.getLong("expiresAt", 0L)
            if (expiresAt <= 0L) {
                expiresAt = now + 30 * 60_000L
                prefs.edit().putLong("expiresAt", expiresAt).apply()
            }
            if (expiresAt > 0L && now >= expiresAt) {
                val charId = prefs.getString("charId", "") ?: ""
                val startedAt = prefs.getLong("startedAt", 0L)
                if (charId.isNotBlank()) {
                    val minutes = if (startedAt > 0L) ((expiresAt - startedAt) / 60_000L).toInt().coerceAtLeast(0) else 0
                    recordTrustEvent(this@PlayfulAppLockService, "lock_complete", charId, minutes)
                }
                stopLock()
                return
            }
            // 专注锁优先：专注期间不弹应用限制页，避免两套锁页抢焦点。
            val focus = FocusLockService.status(this@PlayfulAppLockService)
            if (focus.optBoolean("running") && focus.optLong("until") > now) {
                handler.postDelayed(this, 1500)
                return
            }
            if (prefs.getLong("passUntil", 0L) > now) {
                handler.postDelayed(this, 1000)
                return
            }
            showLockFor(currentForegroundPackage(), now, expiresAt, prefs)
            handler.postDelayed(this, 1200)
        }
    }

    /** 无障碍服务送来的前台切换：条件满足就立即弹锁页。 */
    private fun evaluateForeground(pkg: String) {
        if (pkg.isBlank() || !prefs.getBoolean("running", false)) return
        val now = System.currentTimeMillis()
        val expiresAt = prefs.getLong("expiresAt", 0L)
        if (expiresAt > 0L && now >= expiresAt) {
            stopLock()
            return
        }
        val focus = FocusLockService.status(this)
        if (focus.optBoolean("running") && focus.optLong("until") > now) return
        if (prefs.getLong("passUntil", 0L) > now) return
        showLockFor(pkg, now, expiresAt, prefs)
    }

    private fun showLockFor(pkg: String, now: Long, expiresAt: Long, prefs: android.content.SharedPreferences) {
        val targets = parseTargets(prefs.getString("targets", "[]") ?: "[]").ifEmpty {
            listOf(prefs.getString("target", "").orEmpty()).filter { it.isNotBlank() }
        }
        // 按较短冷却重试：用户按返回离开锁页后，不会在目标应用里长时间裸奔。
        if (pkg.isBlank() || pkg !in targets || now - lastShowAt <= 800L) return
        lastShowAt = now
        val label = runCatching { JSONObject(prefs.getString("labels", "{}") ?: "{}").optString(pkg) }
            .getOrDefault("").ifBlank { prefs.getString("label", "") ?: "" }
        runCatching {
            startActivity(
                Intent(this@PlayfulAppLockService, PlayfulLockActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    .putExtra(PlayfulLockActivity.EXTRA_TARGET, pkg)
                    .putExtra(PlayfulLockActivity.EXTRA_LABEL, label)
                    .putExtra(PlayfulLockActivity.EXTRA_CHAR_NAME, prefs.getString("charName", "") ?: "")
                    .putExtra(PlayfulLockActivity.EXTRA_AVATAR, prefs.getString("avatar", "") ?: "")
                    .putExtra(PlayfulLockActivity.EXTRA_STYLE, prefs.getString("style", "{}") ?: "{}")
                    .putExtra(PlayfulLockActivity.EXTRA_EXPIRES_AT, expiresAt)
            )
        }
    }

    private fun currentForegroundPackage(): String {
        val usagePackage = try {
            val usm = getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
            val now = System.currentTimeMillis()
            val events = usm.queryEvents(now - 12_000L, now)
            var last = ""
            val ev = UsageEvents.Event()
            while (events.hasNextEvent()) {
                events.getNextEvent(ev)
                if (ev.eventType == UsageEvents.Event.ACTIVITY_RESUMED) last = ev.packageName ?: ""
            }
            last
        } catch (_: Throwable) { "" }
        return usagePackage.ifBlank { accessibilityForegroundPackage() }
    }

    private fun accessibilityForegroundPackage(): String {
        val perception = getSharedPreferences("native_background_perception", Context.MODE_PRIVATE)
        val updatedAt = perception.getLong("current_package_updated_at", 0L)
        if (updatedAt <= 0L || System.currentTimeMillis() - updatedAt > 30_000L) return ""
        return perception.getString("current_package", "") ?: ""
    }

    private fun startForegroundInternal() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL, "角色应用限制", NotificationManager.IMPORTANCE_LOW),
            )
        }
        val open = PendingIntent.getActivity(
            this, 31,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val characterName = prefs.getString("charName", "角色") ?: "角色"
        val appLabel = prefs.getString("label", "指定应用") ?: "指定应用"
        val notification: Notification = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setContentTitle("${characterName}设置的应用限制")
                .setContentText("正在限制使用「${appLabel}」")
                .setContentIntent(open).setOngoing(true).build()
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setContentTitle("${characterName}设置的应用限制")
                .setContentText("正在限制使用「${appLabel}」")
                .setContentIntent(open).setOngoing(true).build()
        }
        startForeground(NOTIFICATION_ID, notification)
    }

    private fun stopLock() {
        polling = false
        prefs.edit()
            .putBoolean("running", false)
            .putLong("passUntil", 0L)
            .putLong("expiresAt", 0L)
            .remove("password")
            .remove("sessionId")
            .remove("charId")
            .remove("charName")
            .remove("target")
            .remove("targets")
            .remove("labels")
            .remove("label")
            .remove("avatar")
            .remove("style")
            .remove("startedAt")
            .apply()
        PlayfulLockActivity.dismissCurrent()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        polling = false
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    companion object {
        private const val PREFS = "playful_app_lock_v1"
        private const val CHANNEL = "playful_app_lock"
        private const val NOTIFICATION_ID = 4621
        private val random = SecureRandom()

        @Volatile
        private var instance: PlayfulAppLockService? = null

        /** 无障碍服务收到前台应用切换时调用：立即判断要不要弹锁页，不再等 1.2 秒轮询。 */
        fun notifyForeground(packageName: String) {
            val service = instance ?: return
            if (packageName.isBlank()) return
            service.handler.post { service.evaluateForeground(packageName) }
        }

        /** 安装更新/进程被回收后，prefs 里可能还有 running=true，但服务已经不在。
         *  无障碍服务重连时把锁服务拉起来，否则锁记录看着在、实际没人弹锁页。 */
        fun ensureRunning(context: Context) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            if (!prefs.getBoolean("running", false)) return
            val expiresAt = prefs.getLong("expiresAt", 0L)
            if (expiresAt > 0L && expiresAt <= System.currentTimeMillis()) {
                prefs.edit().putBoolean("running", false).putLong("expiresAt", 0L).apply()
                return
            }
            if (instance != null) return
            val targets = parseTargets(prefs.getString("targets", "[]") ?: "[]")
                .ifEmpty { listOf(prefs.getString("target", "").orEmpty()).filter { it.isNotBlank() } }
            if (targets.isEmpty()) return
            val intent = Intent(context, PlayfulAppLockService::class.java)
                .putExtra("target", prefs.getString("target", "") ?: targets.first())
                .putExtra("targets", prefs.getString("targets", "[]"))
                .putExtra("labels", prefs.getString("labels", "{}"))
                .putExtra("label", prefs.getString("label", "") ?: "")
                .putExtra("charId", prefs.getString("charId", "") ?: "")
                .putExtra("charName", prefs.getString("charName", "角色") ?: "角色")
                .putExtra("avatar", prefs.getString("avatar", "") ?: "")
                .putExtra("password", prefs.getString("password", "") ?: "")
                .putExtra("sessionId", prefs.getString("sessionId", "") ?: "")
                .putExtra("style", prefs.getString("style", "{}") ?: "{}")
                .putExtra("expiresAt", expiresAt)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
            else context.startService(intent)
        }

        /** Restore an active lock after reboot without changing its password or expiry. */
        fun restore(context: Context) {
            val app = context.applicationContext
            val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            if (!prefs.getBoolean("running", false)) return
            val expiresAt = prefs.getLong("expiresAt", 0L)
            if (expiresAt <= System.currentTimeMillis()) {
                prefs.edit().putBoolean("running", false).putLong("expiresAt", 0L).remove("password").apply()
                return
            }
            val target = prefs.getString("target", "").orEmpty()
            if (target.isBlank() || isProtectedTarget(app, target)) return
            val intent = Intent(app, PlayfulAppLockService::class.java)
                .putExtra("target", target)
                .putExtra("targets", prefs.getString("targets", "[]").orEmpty())
                .putExtra("labels", prefs.getString("labels", "{}").orEmpty())
                .putExtra("label", prefs.getString("label", "").orEmpty())
                .putExtra("charId", prefs.getString("charId", "").orEmpty())
                .putExtra("charName", prefs.getString("charName", "").orEmpty())
                .putExtra("avatar", prefs.getString("avatar", "").orEmpty())
                .putExtra("style", prefs.getString("style", "{}").orEmpty())
                .putExtra("password", prefs.getString("password", "").orEmpty())
                .putExtra("sessionId", prefs.getString("sessionId", "").orEmpty())
                .putExtra("expiresAt", expiresAt)
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) app.startForegroundService(intent)
                else app.startService(intent)
            }
        }

        private fun hasUsageStatsAccess(context: Context): Boolean = runCatching {
            val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), context.packageName) == AppOpsManager.MODE_ALLOWED
        }.getOrDefault(false)

        private fun hasFreshAccessibilityHeartbeat(context: Context): Boolean {
            val perception = context.getSharedPreferences("native_background_perception", Context.MODE_PRIVATE)
            val updatedAt = perception.getLong("current_package_updated_at", 0L)
            return updatedAt > 0L && System.currentTimeMillis() - updatedAt <= 30_000L
                && !perception.getString("current_package", "").isNullOrBlank()
        }

        private fun isProtectedTarget(context: Context, target: String): Boolean {
            val normalized = target.trim().lowercase()
            val hardBlocked = setOf(
                context.packageName,
                "android",
                "com.android.systemui",
                "com.android.settings",
                "com.android.phone",
                "com.android.server.telecom",
                "com.android.providers.telephony",
                "com.google.android.dialer",
                "com.android.dialer",
            )
            if (normalized in hardBlocked || normalized.startsWith("com.android.inputmethod")) return true
            return try {
                val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                val homePackage = context.packageManager.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
                val dialPackage = context.packageManager.resolveActivity(Intent(Intent.ACTION_DIAL), PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
                val smsPackage = context.packageManager.resolveActivity(
                    Intent(Intent.ACTION_SENDTO, android.net.Uri.parse("smsto:")),
                    PackageManager.MATCH_DEFAULT_ONLY,
                )?.activityInfo?.packageName
                val imePackages = (context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager)
                    .enabledInputMethodList.map { it.packageName }
                target == homePackage || target == dialPackage || target == smsPackage || target in imePackages
            } catch (_: Throwable) { false }
        }

        private fun parseTargets(raw: String): List<String> = runCatching {
            val array = JSONArray(raw)
            (0 until array.length()).map { array.optString(it).trim() }.filter { it.isNotBlank() }.distinct().take(10)
        }.getOrDefault(emptyList())

        fun start(
            context: Context,
            target: String,
            label: String,
            charId: String,
            charName: String,
            avatar: String,
            styleJson: String = "{}",
            durationMinutes: Int = 30,
            sessionId: String = "",
        ): JSONObject = startTargets(
            context, listOf(target), mapOf(target to label), charId, charName, avatar,
            styleJson, durationMinutes, sessionId,
        )

        fun validateTargets(context: Context, targets: List<String>): JSONObject {
            val normalized = targets.map { it.trim() }.filter { it.isNotBlank() }.distinct().take(10)
            if (normalized.isEmpty()) return JSONObject().put("ok", false).put("reason", "没有选择应用")
            val invalid = normalized.firstOrNull { isProtectedTarget(context, it) }
            if (invalid != null) return JSONObject().put("ok", false).put("reason", "系统关键应用不能被角色锁定")
            val missing = normalized.firstOrNull { runCatching { context.packageManager.getApplicationInfo(it, 0) }.isFailure }
            if (missing != null) return JSONObject().put("ok", false).put("reason", "目标应用已不存在或未安装：" + missing)
            if (!hasUsageStatsAccess(context) && !hasFreshAccessibilityHeartbeat(context)) {
                return JSONObject().put("ok", false).put("reason", "缺少前台应用监测能力，请先开启使用情况访问或 Float 无障碍服务")
            }
            return JSONObject().put("ok", true)
        }

        fun startTargets(
            context: Context,
            targets: List<String>,
            labels: Map<String, String>,
            charId: String,
            charName: String,
            avatar: String,
            styleJson: String = "{}",
            durationMinutes: Int = 30,
            sessionId: String = "",
            expiresAtEpochMs: Long = 0L,
            /** 使用时长规则触发时只锁当前触发应用；允许用新目标替换同角色的旧锁。 */
            replaceExisting: Boolean = false,
        ): JSONObject {
            val normalized = targets.map { it.trim() }.filter { it.isNotBlank() }.distinct().take(10)
            if (normalized.isEmpty()) return JSONObject().put("ok", false).put("reason", "没有选择应用")
            val invalid = normalized.firstOrNull { isProtectedTarget(context, it) }
            if (invalid != null) return JSONObject().put("ok", false).put("reason", "系统关键应用不能被角色锁定")
            val missing = normalized.firstOrNull { runCatching { context.packageManager.getApplicationInfo(it, 0) }.isFailure }
            if (missing != null) return JSONObject().put("ok", false).put("reason", "目标应用已不存在或未安装：" + (labels[missing] ?: missing))
            if (!hasUsageStatsAccess(context) && !hasFreshAccessibilityHeartbeat(context)) {
                return JSONObject().put("ok", false).put("reason", "缺少前台应用监测能力，请先开启使用情况访问或 Float 无障碍服务")
            }
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val boundedMinutes = durationMinutes.coerceIn(1, 360)
            if (prefs.getBoolean("running", false) && prefs.getLong("expiresAt", 0L) > System.currentTimeMillis()) {
                val existingCharId = prefs.getString("charId", "") ?: ""
                val existingTargets = parseTargets(prefs.getString("targets", "[]") ?: "[]")
                    .ifEmpty { listOf(prefs.getString("target", "").orEmpty()).filter { it.isNotBlank() } }
                if (existingCharId != charId) {
                    return JSONObject().put("ok", false).put("reason", "已有角色应用限制正在生效，请先结束当前限制，避免覆盖另一项设置")
                }
                // 使用时长规则触发时只锁当前触发应用，需要替换旧目标；
                // 显式“锁多个应用”的工具调用才走合并，避免旧锁挡住新增目标。
                if (!replaceExisting) {
                val mergedTargets = (existingTargets + normalized).distinct().take(10)
                val mergedLabels = try { JSONObject(prefs.getString("labels", "{}") ?: "{}") } catch (_: Throwable) { JSONObject() }
                normalized.forEach { mergedLabels.put(it, labels[it] ?: it) }
                val mergedFirst = mergedTargets.first()
                val mergedExpiresAt = maxOf(
                    prefs.getLong("expiresAt", 0L),
                    System.currentTimeMillis() + boundedMinutes * 60_000L,
                )
                prefs.edit()
                    .putString("target", mergedFirst)
                    .putString("targets", JSONArray(mergedTargets).toString())
                    .putString("labels", mergedLabels.toString())
                    .putString("label", mergedLabels.optString(mergedFirst, labels[mergedFirst] ?: mergedFirst))
                    .putLong("expiresAt", mergedExpiresAt)
                    .apply()
                // 进程被系统回收后 prefs 里可能还留着 running=true，但服务已经不在。
                // 合并时顺带把服务拉起来，否则只更新了名单却没人弹锁页。
                val resume = Intent(context, PlayfulAppLockService::class.java)
                    .putExtra("target", mergedFirst)
                    .putExtra("targets", JSONArray(mergedTargets).toString())
                    .putExtra("labels", mergedLabels.toString())
                    .putExtra("label", mergedLabels.optString(mergedFirst, labels[mergedFirst] ?: mergedFirst))
                    .putExtra("charId", existingCharId)
                    .putExtra("charName", prefs.getString("charName", "角色") ?: "角色")
                    .putExtra("avatar", prefs.getString("avatar", "") ?: "")
                    .putExtra("password", prefs.getString("password", "") ?: "")
                    .putExtra("sessionId", prefs.getString("sessionId", "") ?: "")
                    .putExtra("style", prefs.getString("style", "{}") ?: "{}")
                    .putExtra("expiresAt", mergedExpiresAt)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(resume)
                else context.startService(resume)
                return JSONObject().put("ok", true).put("merged", true)
                }
            }
            val password = (100000 + random.nextInt(900000)).toString()
            val expiresAt = expiresAtEpochMs.takeIf { it > System.currentTimeMillis() }
                ?: (System.currentTimeMillis() + boundedMinutes * 60_000L)
            val first = normalized.first()
            val firstLabel = normalized.map { labels[it] ?: it }.joinToString("、")
            val targetsJson = JSONArray(normalized).toString()
            val labelsJson = JSONObject().apply { normalized.forEach { put(it, labels[it] ?: it) } }.toString()
            prefs.edit().putLong("passUntil", 0L).apply()
            val intent = Intent(context, PlayfulAppLockService::class.java)
                .putExtra("target", first)
                .putExtra("targets", targetsJson)
                .putExtra("labels", labelsJson)
                .putExtra("label", firstLabel)
                .putExtra("charId", charId)
                .putExtra("charName", charName)
                .putExtra("avatar", avatar)
                .putExtra("password", password)
                .putExtra("style", styleJson)
                .putExtra("expiresAt", expiresAt)
                .putExtra("sessionId", sessionId)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
            else context.startService(intent)
            return JSONObject().put("ok", true).put("expiresAt", expiresAt)
                .put("durationMinutes", ((expiresAt - System.currentTimeMillis()) / 60_000L).toInt())
                .put("targets", JSONArray(normalized))
        }

        fun stop(context: Context): JSONObject {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val now = System.currentTimeMillis()
            val wasRunning = prefs.getBoolean("running", false)
            val charId = prefs.getString("charId", "") ?: ""
            val expiresAt = prefs.getLong("expiresAt", 0L)
            val startedAt = prefs.getLong("startedAt", 0L)
            if (wasRunning && charId.isNotBlank()) {
                if (expiresAt > 0L && now >= expiresAt) {
                    val minutes = if (startedAt > 0L) ((expiresAt - startedAt) / 60_000L).toInt().coerceAtLeast(0) else 0
                    recordTrustEvent(context, "lock_complete", charId, minutes)
                } else {
                    recordTrustEvent(context, "lock_early", charId, 0)
                }
            }
            context.startService(Intent(context, PlayfulAppLockService::class.java).putExtra("action", "stop"))
            prefs.edit()
                .putBoolean("running", false)
                .putLong("expiresAt", 0L)
                .putLong("passUntil", 0L)
                .remove("password")
                .remove("startedAt")
                .apply()
            return JSONObject().put("ok", true)
        }

        private fun recordTrustEvent(context: Context, type: String, charId: String, minutes: Int) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val array = runCatching { JSONArray(prefs.getString("trust_pending_events", "[]") ?: "[]") }.getOrElse { JSONArray() }
            val event = JSONObject()
                .put("id", "evt_" + System.currentTimeMillis().toString(36) + "_" + (Math.random() * 1_000_000).toLong().toString(36))
                .put("type", type)
                .put("charId", charId)
                .put("minutes", minutes)
                .put("at", System.currentTimeMillis())
            array.put(event)
            val trimmed = JSONArray()
            for (i in maxOf(0, array.length() - 50) until array.length()) trimmed.put(array.opt(i))
            prefs.edit().putString("trust_pending_events", trimmed.toString()).apply()
        }

        fun consumeTrustEvents(context: Context): String {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val events = prefs.getString("trust_pending_events", "[]") ?: "[]"
            prefs.edit().remove("trust_pending_events").apply()
            return events
        }

        fun temporaryPass(context: Context, minutes: Int): JSONObject {
            val bounded = minutes.coerceIn(1, 5)
            context.startService(
                Intent(context, PlayfulAppLockService::class.java)
                    .putExtra("action", "temporary-pass")
                    .putExtra("minutes", bounded),
            )
            return JSONObject().put("ok", true).put("minutes", bounded)
        }

        /**
         * 角色锁的临时通行证此刻是否正在放行 pkg。专注看守锁拦截前先问这一句：
         * 一张通行证两把锁都认，到期后自动恢复为 false。
         */
        fun temporaryPassCovers(context: Context, pkg: String): Boolean {
            if (pkg.isBlank()) return false
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val passUntil = prefs.getLong("passUntil", 0L)
            if (!prefs.getBoolean("running", false) || passUntil <= System.currentTimeMillis()) return false
            if (pkg == prefs.getString("target", "")) return true
            return pkg in parseTargets(prefs.getString("targets", "[]") ?: "[]")
        }

        fun status(context: Context): JSONObject {
            val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val perception = context.getSharedPreferences("native_background_perception", Context.MODE_PRIVATE)
            val fallbackUpdatedAt = perception.getLong("current_package_updated_at", 0L)
            val fallbackPackage = if (fallbackUpdatedAt > 0L && System.currentTimeMillis() - fallbackUpdatedAt <= 30_000L)
                perception.getString("current_package", "") ?: "" else ""
            val usageAccess = hasUsageStatsAccess(context)
            val running = p.getBoolean("running", false) && p.getLong("expiresAt", 0L) > System.currentTimeMillis()
            return JSONObject()
                .put("ok", true)
                .put("running", running)
                .put("target", p.getString("target", "") ?: "")
                .put("label", p.getString("label", "") ?: "")
                .put("charId", p.getString("charId", "") ?: "")
                .put("charName", p.getString("charName", "") ?: "")
                .put("expiresAt", p.getLong("expiresAt", 0L))
                .put("startedAt", p.getLong("startedAt", 0L))
                .put("passUntil", p.getLong("passUntil", 0L))
                .put("usageStatsAccess", usageAccess)
                .put("accessibilityFallbackAvailable", fallbackPackage.isNotBlank())
                .put("monitoringAvailable", usageAccess || fallbackPackage.isNotBlank())
        }

        /** 仅由 Float 内置角色工具调用；自定义 App SDK 不暴露此接口。 */
        fun reveal(context: Context): String {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            if (!prefs.getBoolean("running", false)) return ""
            val expiresAt = prefs.getLong("expiresAt", 0L)
            if (expiresAt > 0L && expiresAt <= System.currentTimeMillis()) return ""
            return prefs.getString("password", "") ?: ""
        }
    }
}
