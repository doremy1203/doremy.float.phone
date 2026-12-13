package app.floatphone.shell

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * 原生现实桥捕获器：系统事件、离线回复和聊天室消息均在本机处理，不依赖云端等待。
 * Android 强制停止应用后会阻止广播/任务重启应用，不能绕过系统限制。
 */
object NativeRealityBridge {
    private const val PREFS = "native_reality_bridge"
    private const val KEY_EVENTS = "local_events"
    private const val KEY_LOG = "execution_log"
    private const val KEY_RULES = "rules_json"
    private const val KEY_CHAT_QUEUE = "pending_chat_messages"
    private const val KEY_WEB_EVENTS = "pending_web_events"
    private const val KEY_PROCESSED_EVENT_IDS = "processed_event_ids"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_DEVICE_ACTIONS_ENABLED = "device_actions_enabled"
    private const val KEY_ALLOWED_DEVICE_ACTIONS = "allowed_device_actions"
    private const val CHANNEL = "shell_messages"
    private const val MAX_ITEMS = 100

    /**
     * Device events that should always produce a local reaction immediately.
     * They are state changes, not content that needs a model to understand; waiting
     * for a cloud round-trip is what made charging feel like it was never noticed.
     */
    private val INSTANT_LOCAL_TYPES = setOf(
        "充电开始", "充电结束", "电量偏低", "电量变化",
        "连接到 WiFi", "网络断开", "屏幕点亮", "屏幕熄灭", "解锁手机", "收到通知", "环境光线",
    )

    fun isInstantLocalSignal(type: String): Boolean =
        type in INSTANT_LOCAL_TYPES || type.startsWith("网络切换到")

    /** True when at least one enabled, non-scheduled rule wants screen/keyguard signals. */
    fun wantsScreenSignals(context: Context): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_ENABLED, false)) return false
        val rules = readArray(prefs.getString(KEY_RULES, "[]"))
        return (0 until rules.length()).any { index ->
            val rule = rules.optJSONObject(index) ?: return@any false
            if (!rule.optBoolean("enabled", false) || rule.optJSONObject("schedule") != null) return@any false
            when (rule.optString("matchType", "").trim()) {
                "*", "屏幕点亮", "屏幕熄灭", "解锁手机" -> true
                else -> false
            }
        }
    }

    /** True when at least one enabled, non-scheduled rule wants notification content. */
    fun wantsNotificationSignals(context: Context): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_ENABLED, false)) return false
        val rules = readArray(prefs.getString(KEY_RULES, "[]"))
        return (0 until rules.length()).any { index ->
            val rule = rules.optJSONObject(index) ?: return@any false
            if (!rule.optBoolean("enabled", false) || rule.optJSONObject("schedule") != null) return@any false
            val matchType = rule.optString("matchType", "").trim()
            matchType == "*" || matchType == "收到通知"
        }
    }

    fun configure(context: Context, json: String): Boolean = try {
        val config = JSONObject(json)
        val app = context.applicationContext
        val enabled = config.optBoolean("enabled", false)
        val watchAmbientLight = enabled && config.optBoolean("watchAmbientLight", false)
        val rulesJson = config.optJSONArray("rules")?.toString() ?: "[]"
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        // 规则改了要重新评估：否则旧的 usageSignalTiers 会把新规则（例如从锁一个
        // 应用改成锁多个应用）挡在下一次阈值之前，用户看到的就是“规则改了也不锁”。
        if (prefs.getString(KEY_RULES, "[]") != rulesJson) {
            app.getSharedPreferences("native_background_perception", Context.MODE_PRIVATE).edit()
                .remove("usageSignalTiers")
                .remove("usageSignalDate")
                .apply()
            clearUsageEventHistory(app)
        }
        prefs.edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putBoolean(KEY_DEVICE_ACTIONS_ENABLED, config.optBoolean("deviceActionsEnabled", false))
            .putString(KEY_ALLOWED_DEVICE_ACTIONS, config.optJSONArray("allowedDeviceActions")?.toString() ?: "[]")
            .putString(KEY_RULES, rulesJson)
            .apply()
        val nativeRules = if (enabled) config.optJSONArray("rules") ?: JSONArray() else JSONArray()
        NativeRealityScheduleManager.configure(app, nativeRules)
        NativeRealityDelayManager.configure(app, nativeRules)
        NativeRealityStateMonitor.configure(app)
        val monitorIntent = Intent(app, AmbientLightMonitorService::class.java)
        runCatching {
            if (watchAmbientLight) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) app.startForegroundService(monitorIntent)
                else app.startService(monitorIntent)
            } else app.stopService(monitorIntent)
        }
        true
    } catch (_: Throwable) { false }

    /** Advance native cooldown only after the cloud actually confirms delivery. */
    fun markCloudDelivered(context: Context, type: String, payload: String) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val rules = readArray(prefs.getString(KEY_RULES, "[]"))
        val now = System.currentTimeMillis()
        val edit = prefs.edit()
        for (i in 0 until rules.length()) {
            val rule = rules.optJSONObject(i) ?: continue
            if (!rule.optBoolean("enabled", false) || !rule.optBoolean("requiresCloudAI", false)) continue
            if (rule.optJSONObject("schedule") != null) continue
            val matchType = rule.optString("matchType", "").trim()
            if (matchType != "*" && !matchType.equals(type, ignoreCase = true)) continue
            val filter = rule.optString("payloadFilter", "").trim()
            if (filter.isNotEmpty() && filter.split('|', ',').none {
                it.trim().isNotEmpty() && payload.contains(it.trim(), ignoreCase = true)
            }) continue
            val ruleId = rule.optString("id", rule.optString("name", "rule_$i"))
            edit.putLong("last_run_$ruleId", now)
        }
        edit.apply()
    }

    /** Transfer a WebView-created local delay into the persistent native AlarmManager queue. */
    fun scheduleDelayedFromWeb(
        context: Context,
        ruleId: String,
        type: String,
        payload: String,
        eventId: String,
        dueAt: Long,
    ): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_ENABLED, false)) return false
        val rules = readArray(prefs.getString(KEY_RULES, "[]"))
        val rule = (0 until rules.length()).mapNotNull { rules.optJSONObject(it) }
            .firstOrNull {
                it.optString("id") == ruleId
                    && it.optBoolean("enabled", false)
                    && it.optLong("delayMinutes", 0L) > 0L
                    && !it.optBoolean("requiresCloudAI", false)
            } ?: return false
        val taskId = NativeRealityDelayManager.enqueue(
            context,
            ruleId,
            type,
            payload,
            eventId,
            rule.optLong("delayMinutes", 1L),
            dueAt,
        ) ?: return false
        prefs.edit().putLong("last_run_$ruleId", System.currentTimeMillis()).apply()
        record(
            context,
            JSONObject().put("id", eventId).put("type", type).put("payload", payload),
            rule.optString("name", ruleId),
            "WebView 延迟任务已移交 Android 原生队列：$taskId",
        )
        return true
    }

    /** Cloud is reserved for rules whose configured response actually needs model generation. */
    fun requiresCloudAI(context: Context, type: String, payload: String): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_ENABLED, false)) return false
        val rules = readArray(prefs.getString(KEY_RULES, "[]"))
        val now = System.currentTimeMillis()
        for (i in 0 until rules.length()) {
            val rule = rules.optJSONObject(i) ?: continue
            if (!rule.optBoolean("enabled", false) || rule.optJSONObject("schedule") != null) continue
            if (!rule.optBoolean("requiresCloudAI", false)) continue
            val matchType = rule.optString("matchType", "").trim()
            if (matchType != "*" && !matchType.equals(type, ignoreCase = true)) continue
            val filter = rule.optString("payloadFilter", "").trim()
            if (filter.isNotEmpty() && filter.split('|', ',').none {
                it.trim().isNotEmpty() && payload.contains(it.trim(), ignoreCase = true)
            }) continue
            val ruleId = rule.optString("id", rule.optString("name", "rule_$i"))
            val cooldown = rule.optLong("cooldownMinutes", 0L).coerceIn(0L, 10080L)
            val lastRun = prefs.getLong("last_run_$ruleId", 0L)
            if (cooldown > 0 && now - lastRun < cooldown * 60_000L) continue
            return true
        }
        return false
    }

    @Synchronized
    fun capture(
        context: Context,
        type: String,
        payload: String,
        eventId: String? = null,
        onlyRuleId: String? = null,
        instantLocal: Boolean = isInstantLocalSignal(type),
    ): Boolean {
        val now = System.currentTimeMillis()
        val stableId = eventId?.takeIf { it.isNotBlank() } ?: "local_$now"
        val event = JSONObject().put("id", stableId).put("type", type)
            .put("payload", payload.take(1200)).put("createdAt", now)
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val processedIds = readArray(prefs.getString(KEY_PROCESSED_EVENT_IDS, "[]"))
        if ((0 until processedIds.length()).any { processedIds.optString(it) == stableId }) return false
        synchronized(this) {
            val queue = readArray(prefs.getString(KEY_EVENTS, "[]"))
            queue.put(event)
            trim(queue, MAX_ITEMS)
            prefs.edit().putString(KEY_EVENTS, queue.toString()).commit()
        }
        if (!prefs.getBoolean(KEY_ENABLED, false)) {
            record(context, event, null, "未执行：现实桥总开关关闭")
            rememberProcessedEvent(prefs, stableId)
            return false
        }
        val rules = readArray(prefs.getString(KEY_RULES, "[]"))
        val feedRules = JSONArray()
        val feedActions = JSONArray()
        var matched = false
        var notifiedAny = false
        // AI rules cannot run inside the native process; keep the event for the
        // WebView scheduler so the character still reacts when the page is alive
        // (or as soon as it comes back).
        var needsWebAi = false
        for (i in 0 until rules.length()) {
            val rule = rules.optJSONObject(i) ?: continue
            if (!rule.optBoolean("enabled", false)) continue
            val ruleId = rule.optString("id", rule.optString("name", "rule_$i"))
            if (onlyRuleId != null && ruleId != onlyRuleId) continue
            val scheduleRule = rule.optJSONObject("schedule")
            if (scheduleRule != null) {
                if (type != "__native_schedule__" || payload != rule.optString("id")) continue
            } else {
                val matchType = rule.optString("matchType", "").trim()
                if (matchType != "*" && !matchType.equals(type, ignoreCase = true)) continue
            }
            val filter = if (scheduleRule != null) "" else rule.optString("payloadFilter", "").trim()
            if (filter.isNotEmpty() && filter.split('|', ',').none {
                it.trim().isNotEmpty() && payload.contains(it.trim(), ignoreCase = true)
            }) continue
            val cooldown = rule.optLong("cooldownMinutes", 0L).coerceIn(0L, 10080L)
            val lastRun = prefs.getLong("last_run_$ruleId", 0L)
            if (onlyRuleId == null && cooldown > 0 && now - lastRun < cooldown * 60_000L) {
                record(context, event, rule.optString("name", ruleId), "未执行：仍在冷却期")
                continue
            }
            matched = true
            if (feedRules.length() < 8) feedRules.put(rule.optString("name", ruleId))
            val aiRule = rule.optBoolean("requiresCloudAI", false)
            // For state-change signals (charging, battery, network, screen, notifications)
            // run the offline library immediately even when the rule normally requests AI.
            // Otherwise the event sits in the cloud queue and the user sees nothing.
            val localExecution = !aiRule || instantLocal
            if (aiRule && !instantLocal) needsWebAi = true
            val delayMinutes = rule.optLong("delayMinutes", 0L).coerceIn(0L, 10080L)
            if (onlyRuleId == null && delayMinutes > 0L) {
                if (aiRule && !instantLocal) {
                    // AI 规则的延迟加工由 Web/云端链路处理；本机不重复排队。
                    record(context, event, rule.optString("name", ruleId), "AI 延迟规则交由云端链路处理")
                    continue
                }
                val taskId = NativeRealityDelayManager.enqueue(
                    context, ruleId, type, payload, stableId, delayMinutes,
                )
                if (taskId != null) {
                    if (localExecution) {
                        prefs.edit().putLong("last_run_$ruleId", now).apply()
                    }
                    record(context, event, rule.optString("name", ruleId), "已排入原生延迟队列：${delayMinutes} 分钟后执行")
                    continue
                }
                record(context, event, rule.optString("name", ruleId), "原生延迟队列写入失败，改为立即执行")
            }
            // 优先从预先写好的角色回复库抽取，确保断网时不临时请求模型。
            // 占位符语义：{signal}=完整可读状态，{payload}=原始数据，{type}=事件类型。
            // 未配置回复库时再尝试模板/通用兜底。
            val replies = rule.optJSONArray("offlineReplies") ?: JSONArray()
            val candidates = (0 until replies.length())
                .mapNotNull { replies.optString(it).trim().takeIf(String::isNotBlank) }
            val template = rule.optJSONObject("process")?.optString("template", "").orEmpty()
            val configuredAction = rule.optJSONObject("deviceAction")
            // AI 规则先在本机执行可执行的设备动作，但不抢先发离线台词；
            // 云端成功时只显示 AI 回复，云端失败后再由 postOfflineNotificationFallback 兜底。
            // 非 AI 的定时规则由本机执行；它的“信号”就是规则名，和网页定时器一致，
            // 这样离线台词库/{payload} 模板在定时场景里也能正常使用。
            val scheduledRule = scheduleRule != null
            val effectiveType = if (scheduledRule) rule.optString("name", ruleId) else type
            val effectivePayload = if (scheduledRule) rule.optString("name", "定时触发") else payload
            val selected = if (!localExecution) ""
                else if (candidates.isNotEmpty()) candidates[(System.currentTimeMillis() % candidates.size).toInt()]
                else template
            val normalizedSignal = normalizeSignal(effectiveType, effectivePayload)
            // AI rules must not speak the raw signal as a character line. `selected`
            // is empty for them and fillSignalTemplate("") would fall back to the
            // normalized signal, which then looked like the character said
            // "手机已经停止充电。" instead of the WebView writing a system aside.
            val replyMessage = if (!localExecution) ""
                else fillSignalTemplate(selected, effectiveType, effectivePayload, normalizedSignal).take(360)
            val actionResult = configuredAction?.let { executeBackgroundDeviceAction(context, prefs, it, effectivePayload) }.orEmpty()
            val visibleParts = listOf(actionResult, replyMessage).filter { it.isNotBlank() }
            val message = visibleParts.joinToString("\n").take(500)
            val title = rule.optString("characterName").ifBlank { rule.optString("name", "现实桥") }
            val shouldNotify = rule.optBoolean("notificationEnabled", true) && message.isNotBlank()
            val characterId = rule.optString("characterId").trim()
            val queuedChat = characterId.isNotBlank() && replyMessage.isNotBlank() && enqueueChatMessage(context,
                JSONObject().put("id", "native_bridge_" + event.optString("id") + "_" + ruleId)
                    .put("eventId", event.optString("id")).put("ruleId", ruleId)
                    .put("characterId", characterId).put("characterName", title)
                    .put("role", rule.optString("chatRole", "assistant"))
                    .put("historyRole", rule.optString("historyRole", ""))
                    .put("body", replyMessage).put("createdAt", now))
            // 前台由现有聊天室横幅提醒；后台才发 Android heads-up，避免同一消息双重通知。
            val notified = shouldNotify && ((MainActivity.isForeground && ShellBus.isWebAlive() && queuedChat) || postNotification(context, title, message, now, rule.optString("sessionId")))
            if (notified) notifiedAny = true
            // AI 规则的冷却由云端成功投递/本机离线兜底后推进；不能在「只登记本机触发」时提前锁住回退。
            if (localExecution) {
                prefs.edit().putLong("last_run_$ruleId", now).apply()
            }
            val result = when {
                !shouldNotify -> "已匹配；未配置可显示的离线回复，跳过原始事件通知"
                notified -> "已匹配；本机离线回复：$message；系统已接受通知提交"
                else -> "已匹配；本机回复：$message；通知未显示（请检查通知权限/系统渠道）"
            }
            if (feedActions.length() < 8) feedActions.put(result)
            record(context, event, rule.optString("name", ruleId), result)
        }
        if (!matched) feedActions.put("未匹配任何启用规则")
        event.put("rules", feedRules).put("actions", feedActions)
        updateSignalFeedEvent(prefs, stableId, event)
        if (!matched) record(context, event, null, "未执行：没有启用且匹配的本机规则")
        if (needsWebAi) appendWebEvent(context, event)
        rememberProcessedEvent(prefs, stableId)
        return notifiedAny
    }

    /** Persist a signal for the WebView scheduler to process AI rules. */
    private fun appendWebEvent(context: Context, event: JSONObject) {
        synchronized(this) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val queue = readArray(prefs.getString(KEY_WEB_EVENTS, "[]"))
            val id = event.optString("id")
            for (i in 0 until queue.length()) {
                if (queue.optJSONObject(i)?.optString("id") == id) return
            }
            queue.put(event)
            while (queue.length() > 50) queue.remove(0)
            prefs.edit().putString(KEY_WEB_EVENTS, queue.toString()).commit()
        }
    }

    fun pendingWebEvents(context: Context): String = synchronized(this) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        readArray(prefs.getString(KEY_WEB_EVENTS, "[]")).toString()
    }

    fun acknowledgeWebEvents(context: Context, idsJson: String): Boolean = runCatching {
        val ids = readArray(idsJson).let { array -> (0 until array.length()).map { array.optString(it) }.filter { it.isNotBlank() }.toSet() }
        if (ids.isEmpty()) return@runCatching true
        synchronized(this) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val queue = readArray(prefs.getString(KEY_WEB_EVENTS, "[]"))
            val next = JSONArray()
            for (i in 0 until queue.length()) {
                val item = queue.optJSONObject(i) ?: continue
                if (item.optString("id") !in ids) next.put(item)
            }
            prefs.edit().putString(KEY_WEB_EVENTS, next.toString()).commit()
        }
        true
    }.getOrDefault(false)

    /** Every native signal, including unmatched ones, for the user-visible signal feed. */
    fun pendingSignalFeed(context: Context): String = synchronized(this) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        readArray(prefs.getString(KEY_EVENTS, "[]")).toString()
    }

    fun acknowledgeSignalFeed(context: Context, idsJson: String): Boolean = runCatching {
        val ids = readArray(idsJson).let { array -> (0 until array.length()).map { array.optString(it) }.filter { it.isNotBlank() }.toSet() }
        if (ids.isEmpty()) return@runCatching true
        synchronized(this) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val queue = readArray(prefs.getString(KEY_EVENTS, "[]"))
            val next = JSONArray()
            for (i in 0 until queue.length()) {
                val item = queue.optJSONObject(i) ?: continue
                if (item.optString("id") !in ids) next.put(item)
            }
            prefs.edit().putString(KEY_EVENTS, next.toString()).commit()
        }
        true
    }.getOrDefault(false)

    private fun updateSignalFeedEvent(prefs: android.content.SharedPreferences, id: String, event: JSONObject) {
        val queue = readArray(prefs.getString(KEY_EVENTS, "[]"))
        val next = JSONArray()
        var found = false
        for (i in 0 until queue.length()) {
            val item = queue.optJSONObject(i) ?: continue
            if (item.optString("id") == id) {
                next.put(event)
                found = true
            } else {
                next.put(item)
            }
        }
        if (!found) {
            next.put(event)
            trim(next, MAX_ITEMS)
        }
        prefs.edit().putString(KEY_EVENTS, next.toString()).apply()
    }

    /** 本机事件离线回复：持久化聊天室消息并显示系统提醒，不重复执行设备动作。 */
    fun postOfflineNotificationFallback(context: Context, eventId: String, type: String, payload: String): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_ENABLED, false)) return false
        // While the app is open, the WebView replay owns AI rules: it writes the
        // system aside and generates the character reply. Posting the native
        // prewritten line too would make the character repeat the narration.
        if (MainActivity.isForeground) {
            record(
                context,
                JSONObject().put("id", eventId).put("type", type).put("payload", payload),
                null,
                "前台由网页生成旁白与回复，跳过本机离线台词",
            )
            return true
        }
        val rules = readArray(prefs.getString(KEY_RULES, "[]"))
        for (i in 0 until rules.length()) {
            val rule = rules.optJSONObject(i) ?: continue
            if (!rule.optBoolean("enabled", false)) continue
            val matchType = rule.optString("matchType", "").trim()
            if (matchType != "*" && !matchType.equals(type, ignoreCase = true)) continue
            val filter = rule.optString("payloadFilter", "").trim()
            if (filter.isNotEmpty() && filter.split("|", ",").none { it.trim().isNotEmpty() && payload.contains(it.trim(), ignoreCase = true) }) continue
            val ruleId = rule.optString("id", rule.optString("name", "rule_$i"))
            val now = System.currentTimeMillis()
            val cooldown = rule.optLong("cooldownMinutes", 0L).coerceIn(0L, 10080L)
            val lastRun = prefs.getLong("last_run_$ruleId", 0L)
            if (cooldown > 0 && now - lastRun < cooldown * 60_000L) {
                record(context, JSONObject().put("id", eventId).put("type", type).put("payload", payload),
                    rule.optString("name", ruleId), "本机规则仍在冷却期；本次仅去重归档")
                return true
            }
            val replies = rule.optJSONArray("offlineReplies") ?: JSONArray()
            val candidates = (0 until replies.length()).mapNotNull { replies.optString(it).trim().takeIf(String::isNotBlank) }
            val template = rule.optJSONObject("process")?.optString("template", "").orEmpty()
            val normalizedPayload = normalizeSignal(type, payload)
            val selectedReply = pickOfflineReply(prefs, ruleId, candidates)
                .ifBlank { if (rule.optBoolean("requiresCloudAI", false)) "" else template }
            val body = fillSignalTemplate(selectedReply, type, payload, normalizedPayload).take(360)
            if (body.isBlank() || !rule.optBoolean("notificationEnabled", true)) continue
            val title = rule.optString("characterName").ifBlank { rule.optString("name", "现实桥") }
            val characterId = rule.optString("characterId").trim()
            val queued = characterId.isNotBlank() && enqueueChatMessage(context,
                JSONObject().put("id", "native_bridge_" + eventId + "_" + rule.optString("id"))
                    .put("eventId", eventId).put("ruleId", rule.optString("id"))
                    .put("characterId", characterId).put("characterName", title)
                    .put("role", rule.optString("chatRole", "assistant"))
                    .put("historyRole", rule.optString("historyRole", ""))
                    .put("body", body).put("createdAt", System.currentTimeMillis()))
            // WebView 前台时交给聊天室横幅；退到后台才显示原生 heads-up 通知。
            val shown = (MainActivity.isForeground && queued) || postNotification(context, title, body, eventId.hashCode().toLong(), rule.optString("sessionId"))
            if (shown || queued) {
                prefs.edit().putLong("last_run_$ruleId", now).apply()
                record(context, JSONObject().put("id", eventId).put("type", type).put("payload", payload),
                    rule.optString("name"), "本机离线回复；已写入聊天室待处理队列")
            }
            return shown || queued
        }
        return false
    }
    /** 离线回复随机取一条（避免连续重复：跳过上次用过的那条）。 */
    private fun pickOfflineReply(prefs: android.content.SharedPreferences, ruleId: String, candidates: List<String>): String {
        if (candidates.isEmpty()) return ""
        if (candidates.size == 1) return candidates[0]
        val key = "last_reply_" + ruleId
        val last = prefs.getInt(key, -1)
        val pool = candidates.indices.filter { it != last }.ifEmpty { candidates.indices.toList() }
        val idx = pool.random()
        prefs.edit().putInt(key, idx).apply()
        return candidates[idx]
    }

    private fun enqueueChatMessage(context: Context, message: JSONObject): Boolean {
        val id = message.optString("id")
        if (id.isBlank()) return false
        synchronized(this) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val queue = readArray(prefs.getString(KEY_CHAT_QUEUE, "[]"))
            for (i in 0 until queue.length()) {
                if (queue.optJSONObject(i)?.optString("id") == id) return true
            }
            queue.put(message)
            trim(queue, MAX_ITEMS)
            return prefs.edit().putString(KEY_CHAT_QUEUE, queue.toString()).commit()
        }
    }

    fun pendingChatMessages(context: Context): String =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_CHAT_QUEUE, "[]") ?: "[]"

    fun acknowledgeChatMessages(context: Context, idsJson: String): Boolean = try {
        val ids = readArray(idsJson).let { array ->
            (0 until array.length()).map { array.optString(it) }.toSet()
        }
        synchronized(this) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val old = readArray(prefs.getString(KEY_CHAT_QUEUE, "[]"))
            val next = JSONArray()
            for (i in 0 until old.length()) {
                val item = old.optJSONObject(i) ?: continue
                if (item.optString("id") !in ids) next.put(item)
            }
            prefs.edit().putString(KEY_CHAT_QUEUE, next.toString()).commit()
        }
    } catch (_: Throwable) { false }

    /** Background rules use an explicit user-controlled allow-list and only native-supported actions. */
    private fun executeBackgroundDeviceAction(
        context: Context,
        prefs: android.content.SharedPreferences,
        action: JSONObject,
        payload: String,
    ): String {
        if (!prefs.getBoolean(KEY_DEVICE_ACTIONS_ENABLED, false)) return "未执行设备动作：设置中的「操作设备」总开关未开启"
        val name = action.optString("action", "").trim()
        val allowed = readArray(prefs.getString(KEY_ALLOWED_DEVICE_ACTIONS, "[]"))
        if ((0 until allowed.length()).none { allowed.optString(it) == name }) return "未执行设备动作：该动作未在设置中明确授权"
        val args = action.optJSONObject("args") ?: JSONObject()
        if (name == "appLock") {
            val filters = buildList {
                val array = args.optJSONArray("appFilters")
                if (array != null) {
                    for (index in 0 until array.length()) {
                        val value = array.optString(index, "").trim()
                        if (value.isNotEmpty()) add(value)
                    }
                }
                val single = args.optString("appFilter", "").trim()
                if (single.isNotEmpty()) {
                    single.split(',', '，', '、').map { it.trim() }.filter { it.isNotEmpty() }.forEach { add(it) }
                }
            }.distinct().take(10)
            val installed = context.packageManager.getInstalledApplications(0).mapNotNull { info ->
                val label = runCatching { context.packageManager.getApplicationLabel(info).toString() }.getOrDefault("")
                if (label.isBlank()) null else info.packageName to label
            }
            val resolved = filters.mapNotNull { filter ->
                installed
                    .filter { it.second.contains(filter, ignoreCase = true) || it.first.contains(filter, ignoreCase = true) }
                    .maxByOrNull { it.second.length }
            }.distinctBy { it.first }
            if (filters.isNotEmpty() && resolved.isEmpty()) {
                return "应用限制未执行：找不到应用「${filters.joinToString("、")}」"
            }
            // 没有指定应用时退回旧逻辑：从使用时长事件里识别当前应用。
            val targets = if (resolved.isEmpty()) {
                val app = installed
                    .filter { payload.contains(it.second, ignoreCase = true) || payload.contains(it.first, ignoreCase = true) }
                    .maxByOrNull { it.second.length }
                    ?: return "应用限制未执行：没有从使用时长事件中识别到目标应用，请把规则关键词填写为准确的应用名"
                listOf(app)
            } else {
                // 规则可能列了多个应用用于监控，但这次是哪个应用的使用时长超时，就只锁哪个；
                // 不能因为星布谷地超时把没到时间的小红书也锁上。
                val triggered = resolved.filter {
                    payload.contains(it.second, ignoreCase = true) || payload.contains(it.first, ignoreCase = true)
                }
                if (triggered.isEmpty()) return "应用限制未执行：使用时长事件与规则中的应用不匹配"
                triggered
            }
            val labels = targets.associate { it.first to it.second }
            val result = PlayfulAppLockService.startTargets(
                context.applicationContext,
                targets.map { it.first },
                labels,
                args.optString("characterId", ""),
                args.optString("characterName", "角色"),
                "",
                args.optJSONObject("style")?.toString() ?: "{}",
                args.optInt("durationMinutes", 30).coerceIn(1, 360),
                args.optString("sessionId", ""),
                replaceExisting = true,
            )
            val names = targets.joinToString("、") { it.second }
            return if (result.optBoolean("ok", false)) {
                "设备动作已执行：已为「${names}」开启角色应用限制"
            } else {
                "应用限制启动失败：" + result.optString("reason", "手机未能启动原生应用限制服务")
            }
        }
        val bridge = DeviceActionBridge(context.applicationContext)
        val result = when (name) {
            "torch" -> {
                val rawOn = args.opt("on")
                val on = rawOn == true || rawOn?.toString().equals("true", ignoreCase = true) || rawOn?.toString() == "1"
                bridge.setTorch(on)
            }
            "volume" -> bridge.setVolume(
                args.optString("stream", "media"),
                args.optString("mode", args.optString("action", "up")),
                args.optInt("level", 0),
            )
            "brightness" -> bridge.setBrightness(args.optInt("level", 50))
            "dnd" -> {
                val rawOn = args.opt("on")
                val on = rawOn == true || rawOn?.toString().equals("true", ignoreCase = true) || rawOn?.toString() == "1"
                bridge.setDnd(on, args.optLong("untilEpochMs", 0L))
            }
            "media" -> bridge.mediaControl(args.optString("mode", args.optString("action", "play")))
            else -> return "未执行设备动作：该动作暂不支持原生后台自动执行"
        }
        if (!result.optBoolean("ok", false)) {
            return "设备动作失败：" + result.optString("reason", "设备未能执行该动作")
        }
        return when (name) {
            "torch" -> if (result.optBoolean("on", false)) "设备动作已执行：已自动打开手电筒" else "设备动作已执行：已自动关闭手电筒"
            "volume" -> "设备动作已执行：系统音量已调整"
            "brightness" -> "设备动作已执行：屏幕亮度已调整"
            "dnd" -> if (result.optBoolean("on", false)) "设备动作已执行：已开启勿扰模式" else "设备动作已执行：已恢复勿扰模式"
            "media" -> if (result.optBoolean("confirmed", false)) "设备动作已执行：播放器已确认媒体操作"
                else "媒体操作指令已发送，但播放器未确认是否生效"
            else -> "设备动作已执行"
        }
    }

    fun recentLog(context: Context): String =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_LOG, "[]") ?: "[]"

    private fun postNotification(context: Context, title: String, body: String, id: Long, sessionId: String): Boolean = try {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(NotificationChannel(
                CHANNEL, "角色消息", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "角色发来的聊天消息"
            })
        }
        val channelDisabled = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE
        if (channelDisabled || !NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            false
        } else {
            val sid = sessionId.trim()
            val openIntent = Intent(context, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                if (sid.isNotEmpty()) putExtra(
                    MainActivity.EXTRA_OPEN_URL,
                    MainActivity.SITE_URL.trimEnd('/') + "/#open-chat=" + android.net.Uri.encode(sid),
                )
            }
            val openApp = PendingIntent.getActivity(
                context, if (sid.isNotEmpty()) sid.hashCode() else 7101, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val builder = NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(title.take(80)).setContentText(body.take(180))
                .setStyle(NotificationCompat.BigTextStyle().bigText(body.take(500)))
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(openApp).setAutoCancel(true)
            if (sid.isNotEmpty()) {
                val remoteInput = RemoteInput.Builder(NotificationReplyReceiver.KEY_REPLY_TEXT)
                    .setLabel("回复").build()
                val replyIntent = Intent(context, NotificationReplyReceiver::class.java).apply {
                    action = NotificationReplyReceiver.ACTION_REPLY
                    putExtra(NotificationReplyReceiver.EXTRA_SESSION_ID, sid)
                }
                val replyPending = PendingIntent.getBroadcast(
                    context, 7200 xor sid.hashCode() xor id.toInt(), replyIntent,
                    PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
                builder.addAction(
                    NotificationCompat.Action.Builder(R.drawable.ic_stat, "回复", replyPending)
                        .addRemoteInput(remoteInput)
                        .setAllowGeneratedReplies(true)
                        .build(),
                )
            }
            manager.notify((id % Int.MAX_VALUE).toInt(), builder.build())
            true
        }
    } catch (_: Throwable) { false }

    /**
     * 离线回复占位符：
     *   {signal}  完整可读状态，例如「手机电量偏低，目前约 20%。」
     *   {payload} 原始数据，例如「20%」「抖音 90 分钟」
     * 没有占位符、或回复本身就是原始 payload 时回退到可读状态，避免裸 JSON/数字直接进聊天。
     */
    private fun fillSignalTemplate(template: String, type: String, payload: String, normalized: String): String {
        val raw = payload.trim()
        val text = template
            .replace("{signal}", normalized)
            .replace("{payload}", raw)
            .replace("{type}", type.trim())
        return if (text.isBlank() || text.trim() == raw) normalized else text
    }

    /** Keep offline delivery semantically aligned with the web signal normalizer. */
    private fun normalizeSignal(type: String, payload: String): String {
        val typeText = type.trim().ifBlank { "设备状态" }
        val raw = payload.trim()
        fun ensure(text: String): String = if (Regex("[。！？.!?]$").containsMatchIn(text)) text else text + "。"
        val percent = Regex("(?:电量\\s*)?(\\d{1,3})\\s*%").find(raw)?.groupValues?.getOrNull(1)?.toIntOrNull()
        if (typeText.contains("电量") && percent != null) {
            val value = percent.coerceIn(0, 100)
            return when {
                typeText.contains("偏低") -> "手机电量偏低，目前约 ${value}%。"
                typeText.contains("变化") -> "手机电量现在是 ${value}%。"
                else -> "手机电量目前为 ${value}%。"
            }
        }
        if (typeText.contains("充电开始")) return "手机已经接上电源，开始充电了。"
        if (typeText.contains("充电结束")) return "手机已经停止充电。"
        if (typeText.contains("WiFi") || typeText.contains("Wi-Fi")) return "手机已连接 Wi-Fi。"
        if (typeText.contains("移动网络")) return "手机切换到了移动网络。"
        if (typeText.contains("回到手机")) {
            val away = raw.replace(Regex("^离开了?\\s*"), "").trim()
            return if (away.isNotBlank()) "你离开了 $away，现在回来了。" else "你回到了小手机。"
        }
        if (typeText.contains("深夜还醒着")) {
            return if (raw.isBlank()) "现在已经很晚了，早点休息吧。" else ensure(raw).replace(Regex("[。！？.!?]$"), "") + "，早点休息吧。"
        }
        if (typeText.contains("久坐不动")) {
            return if (raw.isBlank()) "你坐得太久了，起来活动一下吧。" else ensure(raw).replace(Regex("[。！？.!?]$"), "") + "，起来活动一下吧。"
        }
        if (typeText.contains("睡醒了")) return if (raw.isBlank()) "你醒了。" else "你${raw.removePrefix("你")}，醒了。"
        if (typeText.contains("到达新位置")) {
            if (raw.isBlank()) return "你换了个地方。"
            return if (Regex("^(从|到|离开)").containsMatchIn(raw)) "你" + ensure(raw) else "你到了" + ensure(raw)
        }
        if (typeText.contains("今天第一次打开")) return if (raw.isBlank()) "你今天第一次打开小手机。" else ensure(raw)
        if (typeText.contains("很久没聊天")) return if (raw.isBlank()) "你们有一阵没聊天了。" else "你们" + ensure(raw)
        if (typeText.contains("环境光线")) {
            val lux = Regex("光照\\s*(\\d+)\\s*lux", RegexOption.IGNORE_CASE).find(raw)?.groupValues?.getOrNull(1)
            if (Regex("很暗|较暗|有点暗|暗").containsMatchIn(raw)) {
                return if (lux != null) "环境很暗（约 $lux lux）。" else "环境很暗。"
            }
            return if (lux != null) "环境亮度约 $lux lux。" else "环境光线发生了变化。"
        }
        if (typeText == "收到通知") return if (raw.isBlank()) "手机收到一条通知。" else ensure(raw)
        if (typeText == "屏幕点亮") return "手机屏幕亮了。"
        if (typeText == "屏幕熄灭") return "手机屏幕熄灭了。"
        if (typeText == "解锁手机") return "你解锁了手机。"
        if (typeText.contains("长时间使用") || typeText.contains("应用用太久")) {
            return if (raw.isBlank()) "注意到你使用手机有一段时间了，记得适当休息。" else ensure(raw)
        }
        if (raw.isBlank()) return "检测到${typeText}。"
        if (raw.startsWith("{") || raw.startsWith("[")) return "收到一条${typeText}信号。"
        return if (Regex("[。！？.!?]$").containsMatchIn(raw) || raw.length > 12) ensure(raw)
        else "${typeText}：${raw.take(120)}。"
    }

    /** Persist a bounded idempotency window so cloud retries or repeated native callbacks cannot re-run actions. */
    /** 重新评估使用时长时，清掉旧的 usage_* 事件去重记录；否则同一档位会因
     *  “已处理”被永久跳过，规则改了或服务重连后仍然不锁。 */
    fun clearUsageEventHistory(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val ids = readArray(prefs.getString(KEY_PROCESSED_EVENT_IDS, "[]"))
        val next = JSONArray()
        for (i in 0 until ids.length()) {
            val id = ids.optString(i)
            if (!id.startsWith("usage_")) next.put(id)
        }
        prefs.edit().putString(KEY_PROCESSED_EVENT_IDS, next.toString()).apply()
    }

    private fun rememberProcessedEvent(prefs: android.content.SharedPreferences, eventId: String) {
        if (eventId.isBlank()) return
        val ids = readArray(prefs.getString(KEY_PROCESSED_EVENT_IDS, "[]"))
        if ((0 until ids.length()).none { ids.optString(it) == eventId }) ids.put(eventId)
        trim(ids, 300)
        prefs.edit().putString(KEY_PROCESSED_EVENT_IDS, ids.toString()).commit()
    }

    private fun record(context: Context, event: JSONObject, rule: String?, result: String) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        synchronized(this) {
            val log = readArray(prefs.getString(KEY_LOG, "[]"))
            log.put(JSONObject().put("eventId", event.optString("id"))
                .put("type", event.optString("type")).put("payload", event.optString("payload"))
                .put("rule", rule ?: "").put("result", result).put("at", System.currentTimeMillis()))
            trim(log, MAX_ITEMS)
            prefs.edit().putString(KEY_LOG, log.toString()).apply()
        }
    }

    private fun readArray(raw: String?): JSONArray = try { JSONArray(raw ?: "[]") }
        catch (_: Throwable) { JSONArray() }

    private fun trim(array: JSONArray, max: Int) {
        while (array.length() > max) array.remove(0)
    }
}

/** 捕获无需用户内容权限的系统电源事件。 */
class NativeRealityBridgeReceiver : android.content.BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        when (intent?.action) {
            Intent.ACTION_POWER_CONNECTED ->
                CallControlService.enqueueExternalEvent(context, "充电开始", "手机开始充电", "native_charge_start_${System.currentTimeMillis()}")
            Intent.ACTION_POWER_DISCONNECTED ->
                CallControlService.enqueueExternalEvent(context, "充电结束", "手机停止充电", "native_charge_end_${System.currentTimeMillis()}")
            Intent.ACTION_SCREEN_ON ->
                CallControlService.enqueueExternalEvent(context, "屏幕点亮", "", "native_screen_on_${System.currentTimeMillis()}")
            Intent.ACTION_SCREEN_OFF ->
                CallControlService.enqueueExternalEvent(context, "屏幕熄灭", "", "native_screen_off_${System.currentTimeMillis()}")
            Intent.ACTION_USER_PRESENT ->
                CallControlService.enqueueExternalEvent(context, "解锁手机", "", "native_screen_unlock_${System.currentTimeMillis()}")
            Intent.ACTION_BATTERY_LOW -> {
                // The realtime monitor owns thresholding when the user enabled it;
                // otherwise this legacy broadcast keeps old battery rules working.
                val settings = context.getSharedPreferences("native_background_perception", Context.MODE_PRIVATE)
                val monitorOwnsIt = settings.getBoolean("enabled", false) && settings.getBoolean("batteryEnabled", false)
                if (!monitorOwnsIt) {
                    CallControlService.enqueueExternalEvent(context, "电量偏低", "手机电量偏低", "native_battery_low_${System.currentTimeMillis()}")
                }
            }
        }
    }
}
