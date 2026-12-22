package app.floatphone.shell

import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Path
import android.graphics.LinearGradient
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.util.Base64
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Native dual-pet host. Pets stay where the user leaves them; edge attraction is
 * deliberately conditional and only runs when a pet is released close to an edge.
 *
 * Every pet is two stacked windows with the same footprint: a padded one that
 * draws the sprite (and whatever leaves its box: a swung hammer, the body shift
 * while holding hands) but takes no touches, and a transparent, sprite-sized one
 * that only takes touches. Nothing drawn is ever cut off, and the padding around
 * a pet still passes taps through to the apps below.
 *
 * Config changes refresh the pets in place. Earlier versions removed and re-added
 * the windows on every mood change, which snapped a held pair back to the screen
 * centre and made the jelly link look like it was flying around.
 */
class DualPetOverlayService : Service() {
    companion object {
        private const val PREFS = "dual_pet_native_host"
        private const val KEY_ENABLED = "enabled"
        private const val KEY_CONFIG = "config"
        private const val KEY_EVENTS = "pending_events"
        private const val CHANNEL = "dual_pet_keepalive"
        private const val NOTIFICATION_ID = 7312

        /** Sprite box in dp before the user scale; SPRITE_MARGIN_DP of room on every side. */
        private const val SPRITE_DP = 96f
        private const val SPRITE_MARGIN_DP = 40f
        private const val KISS_STAGE_DP = 128f
        private const val KISS_PAD_DP = 84f

        /** Mirrors lib/dual-pet-mood.ts: mood lost once this many idle minutes passed. */
        private val MOOD_IDLE_DECAY = listOf(30 to 3, 60 to 5, 120 to 8, 240 to 12, 480 to 18, 1440 to 25, 2880 to 32, 4320 to 38)
        private const val MOOD_FLOOR = 5
        private const val MOOD_START = 50

        /** Fallback copy of the default line library, used while the page is not running. */
        private val DEFAULT_LINES: Map<String, List<String>> = mapOf(
            "tap.neutral" to listOf("嗯？怎么啦？", "我在呢。", "要不要过来陪我？"),
            "tap.happy" to listOf("嘿嘿，喜欢你。", "今天也想黏着你。", "再陪我一会儿嘛。"),
            "tap.sad" to listOf("是不是我哪里做得不好？", "我有一点点难过。", "可以抱抱我吗？"),
            "tap.angry" to listOf("哼，我还没消气呢。", "你先听我说嘛。", "现在才知道来找我？"),
            "tap.shy" to listOf("别一直看我啦……", "你这样我会害羞的。", "再靠近一点点？"),
            "tap.tired" to listOf("今天有点累，想靠着你。", "让我歇一会儿嘛。", "陪着我一下，不说话也行。"),
            "tap.hurt" to listOf("我其实有点委屈。", "你还愿意理我吗？", "刚才那样，我真的会难过。"),
            "near" to listOf("再靠近一点嘛…", "过来一点嘛。", "我想你离我近一点。"),
            "hold" to listOf("手给你牵。", "这样就不算一个人啦。", "牵久一点也可以哦。"),
            "kiss" to listOf("唔……偷袭不算数。", "再、再亲一下也可以。", "心跳好快，都怪你。"),
            "hug" to listOf("再抱紧一点。", "这样就不冷啦。", "不许松手哦。"),
            "bonk" to listOf("好痛！干嘛敲我！", "呜……敲傻了啦。", "再敲真的要生气了。"),
            "decline" to listOf("好吧……我等你消气。", "那我先站远一点。", "对不起，我等着你。"),
            "auto.hug" to listOf("忍不住，想抱一下。", "今天想黏你久一点。", "借我靠一会儿。"),
            "auto.kiss" to listOf("偷偷亲一下。", "嘿嘿，盖个章。", "这样你就是我的啦。"),
            "mood.happy" to listOf("今天心情超好！", "见到你什么烦恼都没了。", "想唱歌，想转圈圈～"),
            "mood.neutral" to listOf("心情好多了，谢谢你。", "缓过来了，我没事啦。", "嗯，现在平静一点了。"),
            "mood.tired" to listOf("有点提不起劲……", "你忙的话，我等你。"),
            "mood.sad" to listOf("你这么久都没来找我……", "我还以为你把我忘了。", "能不能陪我说说话？"),
            "mood.angry" to listOf("哼，我不想理你了。", "再不来，我真的要生气了。", "你欠我一个解释。"),
            "comfort" to listOf("怎么啦？谁欺负你了？", "别难过，我在这儿。", "要不我抱抱你？"),
            "apology" to listOf("对不起嘛，别生气了好不好？", "是我不好，原谅我这一次嘛。", "你不理我，我心里很慌。"),
            "makeup" to listOf("嘿嘿，和好啦。", "那我们说好了，不吵架了。", "太好了，你理我了。"),
            "separate" to listOf("不要分开嘛……", "别走那么远呀。", "手还给你，但心不许放。"),
        )

        private fun bandRank(mood: String) = when (mood) { "happy" -> 4; "neutral" -> 3; "tired" -> 2; "sad" -> 1; else -> 0 }

        fun setDesiredEnabled(context: Context, enabled: Boolean) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_ENABLED, enabled).apply()
            if (enabled) start(context) else stop(context)
        }
        fun updateConfig(context: Context, json: String) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val current = runCatching { JSONObject(prefs.getString(KEY_CONFIG, "{}") ?: "{}") }.getOrDefault(JSONObject())
            val incoming = runCatching { JSONObject(json.take(1_500_000)) }.getOrNull() ?: return
            val visualKeys = listOf("userLabel", "roleLabel", "scale", "opacity", "collapseActionEnabled", "collapsed", "userMood", "roleMood", "userBaseMood", "roleRestMood", "userMoodUntil", "roleMoodUntil", "showApology", "phase", "phaseAt", "action", "interactionPosition", "roleCharacterId", "roleAvatarData", "userAvatarData", "roleAvatarBox", "userAvatarBox", "userAppearance", "roleAppearance", "roleBodyShift", "userBodyShift", "holdingOverlap", "contactOverlap", "handHoldAllowed", "propColor", "actionCgData", "roleKissAvatar", "userKissAvatar", "hugLayers", "followWhileHolding", "moodValue", "moodUpdatedAt", "moodBand", "lines", "speech", "actionPeck", "actionPeckAt", "actionPeckCycleMs")
            // Stored but never worth waking the overlay for on their own.
            // userTapAction/characterName/characterAvatar are read at tap time;
            // they must still be persisted or the whitelist drops them and the
            // overlay falls back to the default tap action forever.
            val silentKeys = listOf("configUpdatedAt", "userTapAction", "characterName", "characterAvatar")
            var changed = false
            visualKeys.forEach { key ->
                if (current.opt(key)?.toString() != incoming.opt(key)?.toString()) changed = true
                if (incoming.has(key)) current.put(key, incoming.opt(key))
            }
            silentKeys.forEach { key -> if (incoming.has(key)) current.put(key, incoming.opt(key)) }
            prefs.edit().putString(KEY_CONFIG, current.toString()).apply()
            configCache = current
            if (changed && prefs.getBoolean(KEY_ENABLED, false)) {
                runCatching { context.startService(Intent(context, DualPetOverlayService::class.java).setAction("update")) }
            }
        }
        fun restoreIfEnabled(context: Context) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            if (prefs.getBoolean(KEY_ENABLED, false) && Settings.canDrawOverlays(context)) start(context)
        }
        fun start(context: Context): Boolean {
            if (!Settings.canDrawOverlays(context)) return false
            return runCatching {
                val intent = Intent(context, DualPetOverlayService::class.java)
                if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
                true
            }.getOrDefault(false)
        }
        fun getConfigJson(context: Context): String = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_CONFIG, "{}") ?: "{}"
        /** Read without deleting. Events remain durable until WebView confirms processing. */
        fun getPendingEvents(context: Context): String =
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_EVENTS, "[]") ?: "[]"

        /** Remove only events explicitly acknowledged by the WebView after dispatch. */
        fun acknowledgePendingEvents(context: Context, idsJson: String): Boolean = runCatching {
            val ids = JSONArray(idsJson)
            val acknowledged = HashSet<String>()
            for (index in 0 until ids.length()) ids.optString(index).takeIf { it.isNotBlank() }?.let(acknowledged::add)
            if (acknowledged.isEmpty()) return@runCatching true
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val current = JSONArray(prefs.getString(KEY_EVENTS, "[]") ?: "[]")
            val remaining = JSONArray()
            for (index in 0 until current.length()) {
                val event = current.optJSONObject(index) ?: continue
                if (!acknowledged.contains(event.optString("id"))) remaining.put(event)
            }
            prefs.edit().putString(KEY_EVENTS, remaining.toString()).commit()
        }.getOrDefault(false)
        fun stop(context: Context) { runCatching { context.stopService(Intent(context, DualPetOverlayService::class.java)) } }
        /** Hide the overlay while the in-app appearance editor is open so its
         *  system windows cannot intercept taps meant for the form controls. */
        fun setEditorSuppressed(context: Context, suppressed: Boolean) {
            if (!running) return
            runCatching {
                context.startService(Intent(context, DualPetOverlayService::class.java).setAction(if (suppressed) "suppress" else "resume"))
            }
        }
        @Volatile private var running = false
        fun isRunning(): Boolean = running
        /** The parsed config, shared with the running service; the config carries
         *  sprite data URLs and is not worth re-parsing on every tick. */
        @Volatile private var configCache: JSONObject? = null
    }

    private val main = Handler(Looper.getMainLooper())
    private lateinit var wm: WindowManager
    private var userView: PetAvatarView? = null
    private var roleView: PetAvatarView? = null
    private var userParams: WindowManager.LayoutParams? = null
    private var roleParams: WindowManager.LayoutParams? = null
    private var userArtParams: WindowManager.LayoutParams? = null
    private var roleArtParams: WindowManager.LayoutParams? = null
    private var menuView: android.view.View? = null
    private var menuWho: String? = null
    private var menuWidth = 0
    private var menuHeight = 0
    private var userComposerView: LinearLayout? = null
    private var userComposerInput: EditText? = null
    private var userComposerImage: String? = null
    private var recallOrb: TextView? = null
    private var speechView: FrameLayout? = null
    private var speechHideTask: Runnable? = null
    private var lastSpeechId = ""
    private var apologyView: LinearLayout? = null
    private var scale = 1f
    private var opacity = 1f
    private var dragOwner: String? = null
    private var nearNotified = false
    private var dragStartX = 0f
    private var dragStartY = 0f
    private var dragOriginX = 0
    private var dragOriginY = 0
    /** While following, the other pet's start position moves with the same delta. */
    private var otherOriginX = 0
    private var otherOriginY = 0
    private var followDrag = false
    private var wasHolding = false
    private var longPressed = false
    private var longPressTask: Runnable? = null
    private var editorSuppressed = false
    private var heartView: DualPetHeartLinkView? = null
    /** The user pet's hammer, in its own window above both pets. */
    private var hammerView: DualPetHammerView? = null
    private var customCgView: ImageView? = null
    private var customCgData = ""
    private var kissStageView: DualPetKissStageView? = null
    private var kissTouch: View? = null
    private var hugStageView: DualPetHugStageView? = null
    private var hugTouch: View? = null
    private var roleHandX = .6388f
    private var userHandX = .2168f
    private var heartHandY = .80f
    private var heartRoleShift = 0f
    private var heartUserShift = 0f
    /** With this on, dragging one pet while holding hands moves the other too. */
    private var followHolding = false
    private var brokenHeartUntil = 0L
    private var interacting = false
    /** Phase and action of the current pose; the hand-holding slide depends on both. */
    private var currentPhase = "idle"
    private var currentAction = ""
    private var roleMoodUntil = 0L
    private var userMoodUntil = 0L
    /** Drawn part of each sprite, in its 384px canvas. Only this part of the sprite
     *  box answers touches; the transparent margin around a pet passes them through. */
    private var roleBox: Rect? = null
    private var userBox: Rect? = null
    /** Top-left of each pet's sprite box on screen. The touch window is only the
     *  drawn part of that box, so its own corner is somewhere inside the box. */
    private var roleSpriteX = 0
    private var roleSpriteY = 0
    private var userSpriteX = 0
    private var userSpriteY = 0
    /** Overlap the pair was last laid out with, and a new one still waiting for a drag to end. */
    private var pairOverlap = 0
    private var respacePending = false
    private var pairAnimator: ValueAnimator? = null
    /** Pending phase-transition tasks of the current pet action. Starting another
     *  action cancels these so an old 亲亲/爆锤 can never cut the new one short. */
    private val actionTasks = mutableListOf<Runnable>()
    /** While a link is on screen its ends are re-glued to the hands every frame:
     *  the hands bob, and swing while the pair holds hands. */
    private val linkTicker: Runnable = object : Runnable {
        override fun run() {
            if (!running || heartView == null || heartView?.mode == "off") return
            runCatching { updateHeartLink() }
            main.postDelayed(this, 45L)
        }
    }

    /** Once a second: let temporary reactions expire and, only while the page is
     *  gone, age the mood value the same way lib/dual-pet-mood.ts would. */
    private val moodTicker: Runnable = object : Runnable {
        override fun run() {
            if (!running) return
            runCatching { expireReactions(); ageMoodWithoutPage() }
            main.postDelayed(this, 1000L)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null
    override fun onCreate() {
        super.onCreate()
        running = true
        wm = getSystemService(WINDOW_SERVICE) as WindowManager
        createChannel()
        startForeground(NOTIFICATION_ID, notification())
        main.post { showPets() }
        main.postDelayed(moodTicker, 1000L)
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // A page heartbeat, or the system restarting a sticky service, must not
        // bring a switched-off overlay back: only switching it on does.
        if (!getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean(KEY_ENABLED, false)) {
            removePets()
            stopSelf()
            return START_NOT_STICKY
        }
        when (intent?.action) {
            "suppress" -> { editorSuppressed = true; main.post { removePets() } }
            "resume" -> { editorSuppressed = false; main.post { showPets() } }
            "update" -> main.post { refreshPets() }
        }
        if (!editorSuppressed && (intent == null || userView == null || roleView == null)) main.post { showPets() }
        return START_STICKY
    }
    override fun onDestroy() { running = false; main.removeCallbacks(moodTicker); cancelActionTasks(); removePets(); super.onDestroy() }

    private fun dp(value: Float) = (value * resources.displayMetrics.density).roundToInt()
    private fun spriteSide() = dp(SPRITE_DP * scale)
    private fun spriteMargin() = dp(SPRITE_MARGIN_DP * scale)

    private fun readConfig(): JSONObject {
        configCache?.let { return it }
        val raw = getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_CONFIG, "").orEmpty()
        val parsed = runCatching { JSONObject(raw) }.getOrDefault(JSONObject())
        configCache = parsed
        return parsed
    }
    private fun saveConfig(config: JSONObject) {
        configCache = config
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_CONFIG, config.toString()).apply()
    }
    /** `text` carries what the overlay already said out loud (a tap's line), so
     *  the page can write the same words into the chat record. */
    private fun emitEvent(who: String, choice: String, text: String? = null, image: String? = null) {
        val event = JSONObject().put("id", System.currentTimeMillis().toString() + "-" + (0..999999).random())
            .put("who", who).put("choice", choice).put("at", System.currentTimeMillis())
        if (text != null) event.put("text", text)
        if (image != null) event.put("image", image)
        val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
        val queue = runCatching { JSONArray(prefs.getString(KEY_EVENTS, "[]")) }.getOrDefault(JSONArray())
        queue.put(event)
        while (queue.length() > 100) queue.remove(0)
        prefs.edit().putString(KEY_EVENTS, queue.toString()).apply()
        val detail = event.toString()
        ShellBus.evalJs("window.dispatchEvent(new CustomEvent('floatphone-dual-pet-native-choice',{detail:JSON.parse(${JSONObject.quote(detail)})}))")
    }

    /** A random line of the user's library for a trigger; the page keeps the saved copy in the config. */
    private fun line(category: String): String {
        // The page keeps the user's library as config.lines, keyed by trigger.
        val custom = readConfig().optJSONObject("lines")?.optJSONArray(category)?.let { array ->
            (0 until array.length()).map { array.optString(it) }.filter { it.isNotBlank() }
        }
        val pool = custom?.takeIf { it.isNotEmpty() } ?: DEFAULT_LINES[category].orEmpty()
        return pool.randomOrNull() ?: ""
    }

    private fun decayedMood(config: JSONObject): Int {
        val minutes = (System.currentTimeMillis() - config.optLong("moodUpdatedAt", System.currentTimeMillis())) / 60000.0
        var loss = 0
        for ((after, amount) in MOOD_IDLE_DECAY) if (minutes >= after) loss = amount
        return max(MOOD_FLOOR, min(100, config.optInt("moodValue", MOOD_START) - loss))
    }
    private fun restingMood(value: Int): String = when {
        value >= 70 -> "happy"
        value >= 45 -> "neutral"
        value >= 30 -> "tired"
        value >= 15 -> "sad"
        else -> "angry"
    }
    /** The role's baseline: remorseful while the user is angry, otherwise the mood band. */
    private fun nativeRest(config: JSONObject): String {
        val userBase = config.optString("userBaseMood", "neutral")
        return if (userBase == "angry" || userBase == "hurt") "sad" else restingMood(decayedMood(config))
    }

    private fun removePets() {
        userView?.let { runCatching { wm.removeView(it) } }
        roleView?.let { runCatching { wm.removeView(it) } }
        menuView?.let { runCatching { wm.removeView(it) } }
        userComposerView?.let { runCatching { wm.removeView(it) } }
        recallOrb?.let { runCatching { wm.removeView(it) } }
        speechHideTask?.let(main::removeCallbacks); speechHideTask = null
        speechView?.let { runCatching { wm.removeView(it) } }
        heartView?.let { runCatching { wm.removeView(it) } }
        hammerView?.let { runCatching { wm.removeView(it) } }
        customCgView?.let { runCatching { wm.removeView(it) } }
        kissStageView?.let { runCatching { wm.removeView(it) } }
        kissTouch?.let { runCatching { wm.removeView(it) } }
        hugStageView?.let { runCatching { wm.removeView(it) } }
        hugTouch?.let { runCatching { wm.removeView(it) } }
        apologyView?.let { runCatching { wm.removeView(it) } }
        main.removeCallbacks(linkTicker); pairAnimator?.cancel(); pairAnimator = null
        respacePending = false; pairOverlap = 0
        apologyView = null; speechView = null; heartView = null; hammerView = null; customCgView = null; customCgData = ""; kissStageView = null; kissTouch = null; hugStageView = null; hugTouch = null; recallOrb = null; menuView = null; menuWho = null; userComposerView = null; userComposerInput = null; userComposerImage = null
        userView = null; roleView = null; userParams = null; roleParams = null; userArtParams = null; roleArtParams = null
        roleMoodUntil = 0L; userMoodUntil = 0L
    }

    private fun applyScalars(config: JSONObject) {
        scale = config.optDouble("scale", 1.0).toFloat().coerceIn(.75f, 1.35f)
        opacity = config.optDouble("opacity", 1.0).toFloat().coerceIn(.35f, 1f)
        heartRoleShift = config.optDouble("roleBodyShift", 0.0).toFloat()
        heartUserShift = config.optDouble("userBodyShift", 0.0).toFloat()
        followHolding = config.optBoolean("followWhileHolding", false)
        config.optJSONObject("roleHandAnchor")?.let { roleHandX = it.optDouble("x", roleHandX.toDouble()).toFloat(); heartHandY = it.optDouble("y", heartHandY.toDouble()).toFloat() }
        config.optJSONObject("userHandAnchor")?.let { userHandX = it.optDouble("x", userHandX.toDouble()).toFloat() }
        config.optJSONObject("roleAvatarBox")?.let { spriteBoxOf(it)?.let { box -> roleBox = box } }
        config.optJSONObject("userAvatarBox")?.let { spriteBoxOf(it)?.let { box -> userBox = box } }
        currentPhase = config.optString("phase", "idle")
        currentAction = config.optString("action", "")
        interacting = currentPhase in setOf("approach", "interaction", "holding", "resisting")
        roleMoodUntil = config.optLong("roleMoodUntil", 0L)
        userMoodUntil = config.optLong("userMoodUntil", 0L)
    }

    /** How far this pet's artwork slides toward the other while the hands touch,
     *  in window pixels, positive to the right. Matches PetAvatarView's draw. */
    private fun shiftPx(who: String): Float {
        val touching = currentPhase == "holding" || currentPhase == "resisting"
            || (currentPhase == "approach" && currentAction == "hand")
        if (!touching) return 0f
        val side = spriteSide().toFloat()
        return (if (who == "role") heartRoleShift else heartUserShift) / 96f * side
    }

    /** How far the two sprite boxes overlap while in contact, in window pixels. */
    private fun contactOverlap(config: JSONObject): Int {
        val px = when {
            config.optString("action", "") == "hand" -> config.optDouble("holdingOverlap", 6.0)
            config.has("contactOverlap") -> config.optDouble("contactOverlap", 0.0)
            else -> 30.0
        }
        return dp((if (px > 0) px else 0.0).toFloat() * scale)
    }

    private fun propColorOf(config: JSONObject): Int =
        runCatching { Color.parseColor(config.optString("propColor", "#9aa0aa")) }.getOrDefault(0xFF9AA0AA.toInt())

    /** Moves a pet. Its one window covers exactly the drawn body plus whatever
     *  the artwork slides over while the hands touch; the view draws the sprite
     *  relative to the window corner. */
    private fun placePet(who: String, spriteX: Int, spriteY: Int) {
        val art = if (who == "user") userView else roleView
        val lp = if (who == "user") userParams else roleParams
        if (who == "user") { userSpriteX = spriteX; userSpriteY = spriteY } else { roleSpriteX = spriteX; roleSpriteY = spriteY }
        if (art == null || lp == null) return
        val body = bodyRect(who)
        val shift = shiftPx(who)
        val padStart = max(0f, -shift).roundToInt()
        val padEnd = max(0f, shift).roundToInt()
        val x = spriteX + body.left - padStart
        val y = spriteY + body.top
        lp.x = x; lp.y = y
        lp.width = body.width() + padStart + padEnd
        lp.height = body.height()
        // The sprite box sits inside the window: its origin is where the box is
        // relative to the window corner, so it is the window's offset negated.
        art.setOrigin((spriteX - x).toFloat(), (spriteY - y).toFloat())
        runCatching { wm.updateViewLayout(art, lp) }
        repositionMenu()
    }

    /** The sprite box's top-left corner on screen. */
    private fun petX(who: String) = if (who == "user") userSpriteX else roleSpriteX
    private fun petY(who: String) = if (who == "user") userSpriteY else roleSpriteY

    /** The drawn body grew or shrank inside its sprite box: re-place the window. */
    private fun retouch(who: String) {
        placePet(who, petX(who), petY(who))
    }

    /** In window pixels, where inside the sprite box the drawn body is. Unknown: the whole box. */
    private fun bodyRect(who: String): Rect {
        val side = spriteSide()
        val box = (if (who == "role") roleBox else userBox) ?: return Rect(0, 0, side, side)
        val slack = dp(5f * scale)
        val left = (box.left / 384f * side).toInt() - slack
        val top = (box.top / 384f * side).toInt() - slack
        val right = (box.right / 384f * side).toInt() + slack
        val bottom = (box.bottom / 384f * side).toInt() + slack
        return Rect(left.coerceAtLeast(0), top.coerceAtLeast(0), right.coerceAtMost(side), bottom.coerceAtMost(side))
    }

    /** The page reports which part of the 384px sprite canvas is drawn. */
    private fun spriteBoxOf(value: JSONObject): Rect? {
        val x = value.optDouble("x", Double.NaN); val y = value.optDouble("y", Double.NaN)
        val w = value.optDouble("w", Double.NaN); val h = value.optDouble("h", Double.NaN)
        if (x.isNaN() || y.isNaN() || w.isNaN() || h.isNaN() || w <= 0.0 || h <= 0.0) return null
        return Rect(x.roundToInt(), y.roundToInt(), (x + w).roundToInt().coerceAtMost(384), (y + h).roundToInt().coerceAtMost(384))
    }

    /** Padded so nothing drawn outside the sprite box is clipped; never touchable. */
    /** The pet's window: it draws the sprite AND takes its touches. A touchable
     *  window is not a pass-through overlay, so the system keeps alpha 1 here —
     *  pass-through overlays are capped at 80% opacity by Android, which is what
     *  kept the pets slightly see-through however the setting was moved. */
    private fun petParams(who: String, spriteX: Int, spriteY: Int): WindowManager.LayoutParams {
        val body = bodyRect(who)
        val shift = shiftPx(who)
        val padStart = max(0f, -shift).roundToInt()
        val padEnd = max(0f, shift).roundToInt()
        return WindowManager.LayoutParams(
            body.width() + padStart + padEnd, body.height(), WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = spriteX + body.left - padStart
            y = spriteY + body.top
            alpha = 1f
        }
    }

    /** Config-driven refresh. While both pets are on screen it updates them in
     *  place, so a mood change never moves them. */
    private fun refreshPets() {
        if (editorSuppressed) return
        val config = readConfig()
        showSpeech(config)
        // Collapsed to the recall orb: nothing to refresh there.
        if (config.optBoolean("collapsed", false)) { if (recallOrb == null) showRecallOrb(); return }
        val phase = config.optString("phase", "idle")
        val action = config.optString("action", "")
        val position = config.optString("interactionPosition", "auto")
        val actionCg = config.optString("actionCgData", "")
        if (actionCg.startsWith("data:image/") && phase in setOf("approach", "interaction", "argument")) {
            if (customCgView == null || customCgData != actionCg) { removePets(); showCustomActionCg(actionCg, position) }
            return
        }
        val roleKiss = config.optString("roleKissAvatar", "")
        val userKiss = config.optString("userKissAvatar", "")
        if (action == "kiss" && phase in setOf("approach", "interaction") && roleKiss.startsWith("data:image/") && userKiss.startsWith("data:image/")) {
            if (kissStageView == null) { removePets(); showKissStage(roleKiss, userKiss, position) }
            kissStageView?.setPeck(config.optBoolean("actionPeck", false), config.optLong("actionPeckAt", 0L), config.optLong("actionPeckCycleMs", 600L))
            return
        }
        // The built-in hug pose: its layers interleave, so the stage draws them
        // in the page's order instead of two flattened sprites.
        val hugLayers = config.optJSONArray("hugLayers")
        if (action == "hug" && phase in setOf("approach", "interaction") && hugLayers != null && hugLayers.length() > 0) {
            if (hugStageView == null) { removePets(); showHugStage(hugLayers, position) }
            hugStageView?.setPeck(config.optBoolean("actionPeck", false), config.optLong("actionPeckAt", 0L), config.optLong("actionPeckCycleMs", 600L))
            return
        }
        val wasInContact = interacting
        val oldScale = scale
        val oldRoleBox = roleBox
        val oldUserBox = userBox
        val oldOverlap = pairOverlap
        applyScalars(config)
        if (userView == null || roleView == null || abs(oldScale - scale) > .001f) { removePets(); showPets(); return }
        if (oldRoleBox != roleBox || oldUserBox != userBox) {
            // The drawn body moved inside its box, so what takes touches moves with it.
            retouch("role")
            retouch("user")
        }
        val propColor = propColorOf(config)
        val roleAvatar = config.optString("roleAvatarData", "")
        val userAvatar = config.optString("userAvatarData", "")
        roleView?.update(config.optString("roleMood", "neutral"), roleAvatar, phase, action, heartRoleShift, propColor, opacity)
        userView?.update(config.optString("userMood", "neutral"), userAvatar, phase, action, heartUserShift, propColor, opacity)
        // The artwork slides inside its box while the hands touch; the window follows.
        if (roleView != null && roleParams != null) placePet("role", petX("role"), petY("role"))
        if (userView != null && userParams != null) placePet("user", petX("user"), petY("user"))
        syncHeartLink()
        syncHammer(config)
        syncApologyPrompt(config)
        // Coming together is a movement; everything else stays exactly where it is.
        if (!wasInContact && interacting) {
            // If the pair is already close, or follow mode is enabled, interact where
            // the user left them instead of pulling them to the screen's default spot.
            main.postDelayed({ animatePetsTogether(keepPlace = shouldKeepInteractionPlace()) }, 60L)
        } else if (interacting && contactOverlap(config) != oldOverlap) {
            // Still together, but the pose changed: a hug ends in holding hands. The
            // spacing follows the new pose, as it does in the page, instead of
            // leaving the two overlapped the way the hug needed them to be.
            if (dragOwner != null) respacePending = true
            else main.postDelayed({ if (dragOwner == null) animatePetsTogether(keepPlace = true) else respacePending = true }, 60L)
        }
    }

    private fun showSpeech(config: JSONObject) {
        val speech = config.optJSONObject("speech") ?: return
        val id = speech.optString("id")
        val text = speech.optString("text")
        if (id.isEmpty() || id == lastSpeechId) return
        lastSpeechId = id
        if (text.isNotBlank()) showSpeechBubble(text)
    }

    private fun showKissStage(roleData: String, userData: String, position: String): Boolean {
        val stage = DualPetKissStageView(
            this, roleData, userData, opacity,
            onSeparate = {
                // Pulled far enough apart: back to the normal pets, with the role in tears.
                cancelActionTasks()
                val now = System.currentTimeMillis()
                val current = readConfig().put("phase", "idle").put("action", JSONObject.NULL).put("phaseAt", now)
                    .put("roleMood", "sad").put("roleMoodUntil", now + 10000L)
                saveConfig(current)
                emitEvent("native", "separate")
                main.post { refreshPets() }
            },
            onLongPress = { x, y -> showMenu("role", x, y) },
        )
        if (!stage.ready) return false
        val screen = resources.displayMetrics
        val size = dp(KISS_STAGE_DP * scale)
        val stageX = interactionStageX(size)
        // The drawn pair leaves ~10% empty canvas under the feet; lift the stage so they stand on the pets' line.
        val stageY = interactionStageY(size, position, 7)
        stage.stageLeft = stageX; stage.stageTop = stageY; stage.stageSide = size
        // Fixed touch box around the pair: enough room to drag one ~80dp apart before the
        // kiss ends; the window is never resized/moved, so sprite positions never shift.
        // Swipes starting anywhere outside this box reach the page underneath.
        val margin = dp(90f)
        val winX = (stageX - margin).coerceAtLeast(0)
        val winY = (stageY - margin).coerceAtLeast(0)
        val winW = (stageX + size + margin).coerceAtMost(screen.widthPixels) - winX
        val winH = (stageY + size + margin).coerceAtMost(screen.heightPixels) - winY
        stage.windowLeft = winX; stage.windowTop = winY
        val artLp = WindowManager.LayoutParams(winW, winH, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT).apply { gravity = Gravity.TOP or Gravity.START; x = winX; y = winY; alpha = 1f }
        return runCatching {
            stage.setOnTouchListener { _, event -> stage.onTouchEvent(event); true }
            wm.addView(stage, artLp)
            kissStageView = stage
            true
        }.getOrDefault(false)
    }

    private fun showHugStage(layers: JSONArray, position: String): Boolean {
        val stage = DualPetHugStageView(
            this, layers, opacity,
            onSeparate = {
                // Pulled far enough apart: back to the normal pets, with the role in tears.
                cancelActionTasks()
                val now = System.currentTimeMillis()
                val current = readConfig().put("phase", "idle").put("action", JSONObject.NULL).put("phaseAt", now)
                    .put("roleMood", "sad").put("roleMoodUntil", now + 10000L)
                saveConfig(current)
                emitEvent("native", "separate")
                main.post { refreshPets() }
            },
            onLongPress = { x, y -> showMenu("role", x, y) },
        )
        if (!stage.ready) return false
        val screen = resources.displayMetrics
        val size = dp(KISS_STAGE_DP * scale)
        val stageX = interactionStageX(size)
        val stageY = interactionStageY(size, position, 7)
        stage.stageLeft = stageX; stage.stageTop = stageY; stage.stageSide = size
        // Same fixed touch box as the kiss stage: no resizing, so no sprite shift/flash.
        val margin = dp(90f)
        val winX = (stageX - margin).coerceAtLeast(0)
        val winY = (stageY - margin).coerceAtLeast(0)
        val winW = (stageX + size + margin).coerceAtMost(screen.widthPixels) - winX
        val winH = (stageY + size + margin).coerceAtMost(screen.heightPixels) - winY
        stage.windowLeft = winX; stage.windowTop = winY
        val artLp = WindowManager.LayoutParams(winW, winH, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT).apply { gravity = Gravity.TOP or Gravity.START; x = winX; y = winY; alpha = 1f }
        return runCatching {
            stage.setOnTouchListener { _, event -> stage.onTouchEvent(event); true }
            wm.addView(stage, artLp)
            hugStageView = stage
            true
        }.getOrDefault(false)
    }

    private fun showCustomActionCg(dataUrl: String, position: String) {
        val encoded = dataUrl.substringAfter(",", "")
        if (encoded.isBlank()) return
        val bitmap = runCatching {
            val bytes = Base64.decode(encoded, Base64.DEFAULT)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        }.getOrNull() ?: return
        val screen = resources.displayMetrics
        val maxWidth = (screen.widthPixels - dp(20f)).coerceAtLeast(dp(120f))
        val maxHeight = dp(150f) * scale
        val fit = minOf(maxWidth / bitmap.width.toFloat(), maxHeight / bitmap.height.toFloat())
        val width = (bitmap.width * fit).roundToInt().coerceAtLeast(dp(60f))
        val height = (bitmap.height * fit).roundToInt().coerceAtLeast(dp(40f))
        val keepPlace = shouldKeepInteractionPlace()
        val x = if (keepPlace) {
            (petX("user") + spriteSide() / 2 - width / 2).coerceIn(0, (screen.widthPixels - width).coerceAtLeast(0))
        } else ((screen.widthPixels - width) / 2).coerceAtLeast(0)
        val defaultY = if (position == "bottom") (screen.heightPixels - height - dp(20f)).coerceAtLeast(0) else dp(22f)
        val y = if (keepPlace) {
            val userY = petY("user") + spriteSide() / 2 - height / 2
            userY.coerceIn(0, (screen.heightPixels - height).coerceAtLeast(0))
        } else defaultY
        val view = ImageView(this).apply {
            setImageBitmap(bitmap)
            scaleType = ImageView.ScaleType.FIT_CENTER
            setBackgroundColor(Color.TRANSPARENT)
        }
        // Long-press the custom CG to open the role action menu again, so the
        // same kiss/bonk can be repeated without waiting for the picture to end.
        attachLongPressMenu(view, "role")
        val params = WindowManager.LayoutParams(width, height, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT).apply { gravity = Gravity.TOP or Gravity.START; this.x = x; this.y = y; alpha = 1f }
        runCatching { wm.addView(view, params); customCgView = view; customCgData = dataUrl }
    }

    /** Long-press helper for non-draggable stage windows: opens the role menu. */
    private fun attachLongPressMenu(view: View, who: String) {
        var downX = 0f; var downY = 0f
        var task: Runnable? = null
        view.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.rawX; downY = event.rawY
                    task?.let(main::removeCallbacks)
                    val pressX = event.rawX; val pressY = event.rawY
                    task = Runnable { task = null; showMenu(who, pressX, pressY) }.also { main.postDelayed(it, 520L) }
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    if (abs(event.rawX - downX) + abs(event.rawY - downY) > dp(10f)) {
                        task?.let(main::removeCallbacks); task = null
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    task?.let(main::removeCallbacks); task = null
                    true
                }
                else -> true
            }
        }
    }

    /** Full-screen, non-touchable window underneath both pets. It is created before
     *  them so the link is drawn behind the sprites, and simply draws nothing while idle. */
    private fun ensureHeartLink(mode: String) {
        val view = heartView
        if (view == null) {
            val created = DualPetHeartLinkView(this)
            // Covers the whole screen, status bar included, so its corners are the
            // screen's and the hands' screen coordinates can be drawn as they are.
            val params = WindowManager.LayoutParams(
                resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT,
            ).apply { gravity = Gravity.TOP or Gravity.START; x = 0; y = 0; alpha = 1f }
            created.mode = mode
            runCatching { wm.addView(created, params); heartView = created }
        } else if (view.mode != mode) {
            view.mode = mode
        }
        updateHeartLink()
        main.removeCallbacks(linkTicker)
        if (heartView?.mode != "off") main.postDelayed(linkTicker, 45L)
    }

    private fun syncHeartLink() {
        ensureHeartLink(when {
            brokenHeartUntil > System.currentTimeMillis() -> "broken"
            interacting -> "holding"
            else -> "off"
        })
    }

    /** Glue the link's ends to the hands. Each end is its own pet's hand: where its
     *  window is, where the hand sits in the sprite, and the bob and swing the pet
     *  is drawn with right now. Left and right follow the screen, not who the pet is. */
    private fun updateHeartLink() {
        val view = heartView ?: return
        val role = roleArtParams ?: return
        val user = userArtParams ?: return
        val roleHand = roleView?.handPoint(roleHandX.coerceIn(0f, 1f), heartHandY.coerceIn(0f, 1f)) ?: return
        val userHand = userView?.handPoint(userHandX.coerceIn(0f, 1f), heartHandY.coerceIn(0f, 1f)) ?: return
        val roleX = role.x + roleHand[0]; val roleY = role.y + roleHand[1]
        val userX = user.x + userHand[0]; val userY = user.y + userHand[1]
        if (roleX <= userX) view.setLink(roleX, roleY, userX, userY) else view.setLink(userX, userY, roleX, roleY)
    }

    /** Swung over the role's head, the hammer must not end up behind the role
     *  sprite (the role is stacked above the user) or clipped by the user's window.
     *  So it gets a window of its own, on top; the grip is read from the user pet's
     *  own transform every frame, exactly like the jelly link's ends. */
    private fun syncHammer(config: JSONObject) {
        val bonking = config.optString("action") == "bonk"
            && config.optString("phase") in setOf("approach", "argument")
            && userView != null && userArtParams != null
            && customCgView == null && kissStageView == null
        if (!bonking) {
            hammerView?.let { runCatching { wm.removeView(it) } }
            hammerView = null
            return
        }
        var view = hammerView
        if (view == null) {
            val anchor = anchor@{
                val user = userView ?: return@anchor null
                val art = userArtParams ?: return@anchor null
                val hand = user.handPoint(userHandX.coerceIn(0f, 1f), .80f)
                floatArrayOf(art.x + hand[0], art.y + hand[1], user.drawnRotation(), spriteSide().toFloat())
            }
            val created = DualPetHammerView(this, anchor)
            val params = WindowManager.LayoutParams(
                resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT,
            ).apply { gravity = Gravity.TOP or Gravity.START; x = 0; y = 0; alpha = 1f }
            runCatching { wm.addView(created, params); hammerView = created }
            view = hammerView
        }
        view?.opacity = opacity
        view?.propColor = propColorOf(config)
    }

    private fun showBrokenHeartLink() {
        brokenHeartUntil = System.currentTimeMillis() + 6500L
        syncHeartLink()
        main.postDelayed({
            if (brokenHeartUntil > 0L && brokenHeartUntil <= System.currentTimeMillis()) {
                brokenHeartUntil = 0L
                syncHeartLink()
            }
        }, 6600L)
    }

    private fun showSpeechBubble(text: String) {
        roleParams ?: return
        if (text.isBlank()) return
        speechHideTask?.let(main::removeCallbacks)
        speechView?.let { runCatching { wm.removeView(it) } }
        val root = FrameLayout(this).apply { setPadding(0, 0, 0, dp(8f)) }
        val bubble = TextView(this).apply {
            this.text = text; gravity = Gravity.CENTER; textSize = 12f
            setTextColor(0xFF755365.toInt()); setPadding(dp(11f), dp(7f), dp(11f), dp(7f))
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(0xF9FFFAFD.toInt()); cornerRadius = dp(15f).toFloat(); setStroke(dp(1f), 0xFFF2C5D8.toInt())
            }
        }
        root.addView(bubble, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        val tail = TextView(this).apply { this.text = "▼"; textSize = 10f; gravity = Gravity.CENTER; setTextColor(0xFFF2C5D8.toInt()) }
        root.addView(tail, FrameLayout.LayoutParams(dp(18f), dp(12f), Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL))
        val width = dp(200f)
        root.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        val height = root.measuredHeight.coerceAtLeast(dp(44f))
        val screen = resources.displayMetrics
        val x = (petX("role") + spriteSide() / 2 - width / 2).coerceIn(0, (screen.widthPixels - width).coerceAtLeast(0))
        val y = (petY("role") - height).coerceAtLeast(0)
        val lp = WindowManager.LayoutParams(width, height, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT)
            .apply { gravity = Gravity.TOP or Gravity.START; this.x = x; this.y = y; alpha = 1f }
        runCatching { wm.addView(root, lp); speechView = root }
        speechHideTask = Runnable { speechView?.let { runCatching { wm.removeView(it) } }; speechView = null; speechHideTask = null }
            .also { main.postDelayed(it, 3200L) }
    }

    private fun showRecallOrb() {
        if (recallOrb != null || !Settings.canDrawOverlays(this)) return
        val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
        val lp = WindowManager.LayoutParams(dp(46f), dp(46f), WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.START
            x = prefs.getInt("orb_x", dp(12f)).coerceIn(0, (resources.displayMetrics.widthPixels - dp(46f)).coerceAtLeast(0))
            y = prefs.getInt("orb_y", resources.displayMetrics.heightPixels - dp(220f))
        }
        val orb = TextView(this).apply {
            text = "♡"; gravity = Gravity.CENTER; textSize = 25f
            setTextColor(0xFFD77DA5.toInt())
            background = android.graphics.drawable.GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(0x66FFBFD8.toInt()); setStroke(dp(1f), 0x99F4BFD4.toInt())
            }
            elevation = dp(6f).toFloat()
            var downX = 0f; var downY = 0f
            var startX = 0; var startY = 0
            var moved = false
            var longTask: Runnable? = null
            setOnTouchListener { _, event ->
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        downX = event.rawX; downY = event.rawY
                        startX = lp.x; startY = lp.y; moved = false
                        longTask = Runnable {
                            val config = readConfig().put("collapsed", false)
                            saveConfig(config)
                            recallOrb?.let { runCatching { wm.removeView(it) } }
                            recallOrb = null
                            showPets()
                        }.also { main.postDelayed(it, 650L) }
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = event.rawX - downX; val dy = event.rawY - downY
                        if (abs(dx) + abs(dy) > dp(8f)) {
                            moved = true
                            longTask?.let(main::removeCallbacks); longTask = null
                        }
                        if (moved) {
                            lp.x = (startX + dx).roundToInt().coerceIn(0, (resources.displayMetrics.widthPixels - lp.width).coerceAtLeast(0))
                            lp.y = (startY + dy).roundToInt().coerceIn(0, (resources.displayMetrics.heightPixels - lp.height).coerceAtLeast(0))
                            runCatching { wm.updateViewLayout(this, lp) }
                        }
                        true
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        longTask?.let(main::removeCallbacks); longTask = null
                        if (moved) {
                            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putInt("orb_x", lp.x).putInt("orb_y", lp.y).apply()
                        }
                        true
                    }
                    else -> true
                }
            }
        }
        runCatching { wm.addView(orb, lp); recallOrb = orb }
    }

    /** Creates the pet windows. Positions are the sprite box's on-screen top-left. */
    private fun showPets() {
        if (editorSuppressed || customCgView != null || kissStageView != null || hugStageView != null || userView != null || roleView != null || !Settings.canDrawOverlays(this)) return
        val config = readConfig()
        if (config.optBoolean("collapsed", false)) { showRecallOrb(); return }
        applyScalars(config)
        val action = config.optString("action", "")
        val metrics = resources.displayMetrics
        val width = metrics.widthPixels; val height = metrics.heightPixels
        val side = spriteSide()
        val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
        val roleSpriteX: Int; val userSpriteX: Int; val roleSpriteY: Int; val userSpriteY: Int
        if (interacting) {
            val overlap = contactOverlap(config)
            pairOverlap = overlap
            val position = config.optString("interactionPosition", "auto")
            val keepPlace = position == "auto" || config.optBoolean("followWhileHolding", false)
            if (keepPlace) {
                // 自动/原地互动以用户小人为锚点：用户留在原处，角色走到 TA 身旁。
                val userX = prefs.getInt("user_x", (width - side - dp(10f)).coerceAtLeast(0)).coerceIn(0, (width - side).coerceAtLeast(0))
                val roleBefore = prefs.getInt("role_x", dp(10f)).coerceIn(0, (width - side).coerceAtLeast(0))
                roleSpriteX = userAnchoredRoleX(userX, roleBefore, side, overlap, width)
                userSpriteX = userX
                val roleY = prefs.getInt("role_y", prefs.getInt("idle_y", (height - side - dp(22f)).coerceAtLeast(0))).coerceIn(0, (height - side).coerceAtLeast(0))
                val userY = prefs.getInt("user_y", roleY).coerceIn(0, (height - side).coerceAtLeast(0))
                roleSpriteY = userY
                userSpriteY = userY
            } else {
                roleSpriteX = (width / 2 - side + overlap / 2).coerceAtLeast(0)
                userSpriteX = (width / 2 - overlap / 2).coerceAtMost(width - side)
                roleSpriteY = if (position == "bottom") (height - side - dp(20f)).coerceAtLeast(0) else dp(22f)
                userSpriteY = roleSpriteY
            }
        } else {
            pairOverlap = 0
            // Default order: role on the left, user on the right. Persisted manual
            // positions take precedence, so a central placement is never pulled away.
            roleSpriteX = prefs.getInt("role_x", dp(10f)).coerceIn(0, (width - side).coerceAtLeast(0))
            userSpriteX = prefs.getInt("user_x", (width - side - dp(10f)).coerceAtLeast(0)).coerceIn(0, (width - side).coerceAtLeast(0))
            roleSpriteY = prefs.getInt("role_y", prefs.getInt("idle_y", (height - side - dp(22f)).coerceAtLeast(0))).coerceIn(0, (height - side).coerceAtLeast(0))
            userSpriteY = prefs.getInt("user_y", roleSpriteY).coerceIn(0, (height - side).coerceAtLeast(0))
        }
        roleParams = petParams("role", roleSpriteX, roleSpriteY)
        userParams = petParams("user", userSpriteX, userSpriteY)
        roleArtParams = roleParams
        userArtParams = userParams
        this.roleSpriteX = roleSpriteX; this.roleSpriteY = roleSpriteY
        this.userSpriteX = userSpriteX; this.userSpriteY = userSpriteY
        syncHeartLink()
        val propColor = propColorOf(config)
        val phase = config.optString("phase", "idle")
        // Link underneath, then the user pet, then the role pet on top, so the
        // character is never hidden behind the user's sprite.
        val userOriginX = (userSpriteX - userParams!!.x).toFloat()
        val userOriginY = (userSpriteY - userParams!!.y).toFloat()
        val roleOriginX = (roleSpriteX - roleParams!!.x).toFloat()
        val roleOriginY = (roleSpriteY - roleParams!!.y).toFloat()
        userView = PetAvatarView(this, "user", config.optString("userMood", "neutral"), "", config.optString("userAvatarData", ""), config.optJSONObject("userAppearance") ?: JSONObject(), opacity, phase, action, heartUserShift, propColor, userOriginX, userOriginY, side, userHandX).also { view ->
            view.setOnTouchListener { _, event -> handleTouch(event, "user") }
            runCatching { wm.addView(view, userParams!!) }.onFailure { userView = null }
        }
        roleView = PetAvatarView(this, "role", config.optString("roleMood", "neutral"), "", config.optString("roleAvatarData", ""), config.optJSONObject("roleAppearance") ?: JSONObject(), opacity, phase, action, heartRoleShift, propColor, roleOriginX, roleOriginY, side, roleHandX).also { view ->
            view.setOnTouchListener { _, event -> handleTouch(event, "role") }
            runCatching { wm.addView(view, roleParams!!) }.onFailure { roleView = null }
        }
        syncApologyPrompt(config)
        syncHammer(config)
        updateHeartLink()
    }

    private fun handleTouch(event: MotionEvent, who: String): Boolean {
        if ((if (who == "user") userParams else roleParams) == null) return false
        val side = spriteSide()
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                dragOwner = who; dragStartX = event.rawX; dragStartY = event.rawY
                dragOriginX = petX(who); dragOriginY = petY(who)
                wasHolding = readConfig().optString("phase") == "holding"
                val otherWho = if (who == "user") "role" else "user"
                otherOriginX = petX(otherWho); otherOriginY = petY(otherWho)
                followDrag = wasHolding && readConfig().optBoolean("followWhileHolding", false)
                nearNotified = false
                longPressed = false
                longPressTask = Runnable { if (dragOwner == who) { longPressed = true; showMenu(who) } }.also { main.postDelayed(it, 520L) }
            }
            MotionEvent.ACTION_MOVE -> {
                if (dragOwner != who) return false
                val dx = event.rawX - dragStartX; val dy = event.rawY - dragStartY
                if (abs(dx) + abs(dy) > dp(6f)) longPressTask?.let(main::removeCallbacks)
                if (abs(dx) + abs(dy) <= dp(6f) || longPressed) return false
                // Drag is always free, including while holding: the jelly link simply stretches.
                val maxX = (resources.displayMetrics.widthPixels - side).coerceAtLeast(0)
                val maxY = (resources.displayMetrics.heightPixels - side).coerceAtLeast(0)
                val x = (dragOriginX + dx).roundToInt().coerceIn(0, maxX)
                val y = (dragOriginY + dy).roundToInt().coerceIn(0, maxY)
                placePet(who, x, y)
                if (followDrag) {
                    // The partner keeps the pair's shape and moves with the same delta.
                    placePet(
                        if (who == "user") "role" else "user",
                        (otherOriginX + dx).roundToInt().coerceIn(0, maxX),
                        (otherOriginY + dy).roundToInt().coerceIn(0, maxY),
                    )
                    brokenHeartUntil = 0L
                    updateHeartLink()
                } else if (wasHolding) {
                    brokenHeartUntil = 0L
                    ensureHeartLink("stretching")
                } else updateHeartLink()
                val other = if (who == "user") roleParams else userParams
                if (other != null && !followDrag) {
                    val gap = abs(x - petX(if (who == "user") "role" else "user"))
                    if (gap <= dp(200f) && gap > dp(98f * scale) && !nearNotified) {
                        nearNotified = true
                        showSpeechBubble(line("near"))
                    } else if (gap > dp(240f)) {
                        nearNotified = false
                    }
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                longPressTask?.let(main::removeCallbacks); longPressTask = null
                if (dragOwner != who) return false
                val dx = event.rawX - dragStartX
                if (!longPressed && (abs(dx) > dp(6f) || abs(event.rawY - dragStartY) > dp(6f))) {
                    // Keep the exact drag release position. Dragging while holding
                    // separates the pair instead of snapping the pet back.
                    val edgeZone = dp(26f)
                    val maxX = (resources.displayMetrics.widthPixels - side).coerceAtLeast(0)
                    val releasedX = petX(who).coerceIn(0, maxX)
                    val snappedX = when {
                        releasedX <= edgeZone -> 0
                        maxX - releasedX <= edgeZone -> maxX
                        else -> releasedX
                    }
                    val releaseY = petY(who).coerceIn(0, (resources.displayMetrics.heightPixels - side).coerceAtLeast(0))
                    val key = if (who == "user") "user_x" else "role_x"
                    val yKey = if (who == "user") "user_y" else "role_y"
                    animatePetTo(who, snappedX, releaseY)
                    getSharedPreferences(PREFS, MODE_PRIVATE).edit().putInt(key, snappedX).putInt(yKey, releaseY).apply()
                    if (followDrag) {
                        // The partner moved with the drag; remember where it ended up too.
                        val otherWho = if (who == "user") "role" else "user"
                        val otherKey = if (otherWho == "user") "user_x" else "role_x"
                        val otherYKey = if (otherWho == "user") "user_y" else "role_y"
                        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                            .putInt(otherKey, petX(otherWho)).putInt(otherYKey, petY(otherWho)).apply()
                    }
                    var pulledApart = false
                    if (wasHolding && followDrag) {
                        // Following keeps the pair held together wherever it was dropped.
                        readConfig().put("phase", "holding").put("action", "hand").put("phaseAt", System.currentTimeMillis())
                            .also(::saveConfig)
                        applyScalars(readConfig())
                        syncHeartLink()
                    } else if (wasHolding) {
                        val other = if (who == "user") roleParams else userParams
                        val gap = if (other == null) Int.MAX_VALUE else abs(snappedX - petX(if (who == "user") "role" else "user"))
                        if (gap > dp(86f * scale)) {
                            val now = System.currentTimeMillis()
                            val config = readConfig().put("phase", "idle").put("action", JSONObject.NULL).put("phaseAt", now)
                                .put("roleMood", "sad").put("roleMoodUntil", now + 10000L).also(::saveConfig)
                            // The pets and the link follow at once, whether or not the page is listening.
                            applyScalars(config)
                            refreshPets()
                            emitEvent("native", "separate")
                            showBrokenHeartLink()
                            pulledApart = true
                        }
                    }
                    // Pulled apart, the pair must not hold hands again in the same breath.
                    if (!pulledApart) detectContact()
                    // Dropped while still holding: go back to the pose's tangent point
                    // instead of keeping whatever overlap the drag left behind.
                    if (!pulledApart && wasHolding && !followDrag) {
                        main.postDelayed({ if (dragOwner == null && interacting) animatePetsTogether(keepPlace = true) }, 40L)
                    }
                    if (respacePending) {
                        respacePending = false
                        main.postDelayed({ if (dragOwner == null) animatePetsTogether(keepPlace = true) }, 230L)
                    }
                } else if (!longPressed) {
                    if (who == "role") {
                        // Plain taps are presentation-only: the WebView selects a local
                        // bubble-library line. No frequency counter and no LLM request.
                        emitEvent("native", "tap")
                    } else {
                        when (readConfig().optString("userTapAction", "message")) {
                            "float" -> {
                                val intent = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                                runCatching { startActivity(intent) }
                            }
                            "screenshot" -> showUserComposer(true)
                            else -> showUserComposer(false)
                        }
                    }
                }
                dragOwner = null
                nearNotified = false
            }
        }
        return true
    }

    private fun animatePetTo(who: String, targetX: Int, targetY: Int) {
        (if (who == "user") userParams else roleParams) ?: return
        val fromX = petX(who); val fromY = petY(who)
        ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 210L
            interpolator = android.view.animation.OvershootInterpolator(0.72f)
            addUpdateListener { animator ->
                val t = animator.animatedValue as Float
                placePet(who, (fromX + (targetX - fromX) * t).roundToInt(), (fromY + (targetY - fromY) * t).roundToInt())
                updateHeartLink()
            }
            start()
        }
    }

    private fun shouldKeepInteractionPlace(): Boolean {
        val config = readConfig()
        // 自动模式永远以用户小人为锚点原地互动，不再要求先靠在一起/牵手/开跟随。
        if (config.optString("interactionPosition", "auto") == "auto") return true
        if (config.optBoolean("followWhileHolding", false)) return true
        // Stored pet coordinates survive removePets(), so this also works when a
        // kiss/hug/custom stage replaces the normal pet windows in the same frame.
        return abs(petX("role") - petX("user")) <= dp(200f * scale)
    }

    /** 角色在用户小人身旁的位置：优先保持当前左右关系，贴边放不下时换到另一侧。 */
    private fun userAnchoredRoleX(userX: Int, preferredRoleX: Int, side: Int, overlap: Int, width: Int): Int {
        val maxX = (width - side).coerceAtLeast(0)
        val canLeft = userX >= side - overlap
        val canRight = userX <= maxX - (side - overlap)
        val preferLeft = preferredRoleX <= userX
        val placeLeft = if (preferLeft) (canLeft || !canRight) else !canRight
        val target = if (placeLeft) userX - side + overlap else userX + side - overlap
        return target.coerceIn(0, maxX)
    }

    /** 互动舞台的横向位置：原地互动时对准用户小人中心，其他情况仍居中。 */
    private fun interactionStageX(size: Int): Int {
        val screen = resources.displayMetrics
        if (!shouldKeepInteractionPlace()) return ((screen.widthPixels - size) / 2).coerceAtLeast(0)
        val center = petX("user") + spriteSide() / 2
        return (center - size / 2).coerceIn(0, (screen.widthPixels - size).coerceAtLeast(0))
    }

    /** Where an interaction stage should sit vertically. When keeping place,
     *  keep the stage at the user's pet height instead of jumping to the top/bottom. */
    private fun interactionStageY(size: Int, position: String, offset: Int): Int {
        val screen = resources.displayMetrics
        val fallback = if (position == "bottom") (screen.heightPixels - size - dp(offset.toFloat())).coerceAtLeast(0)
        else dp(if (offset > 0) offset.toFloat() else 9f)
        if (!shouldKeepInteractionPlace()) return fallback
        val userY = petY("user")
        return userY.coerceIn(0, (screen.heightPixels - size).coerceAtLeast(0))
    }

    /** Slides both pets to where they should be; the link follows while they move. */
    private fun slidePair(roleX: Int, roleY: Int, userX: Int, userY: Int, durationMs: Long, easing: android.animation.TimeInterpolator) {
        roleParams ?: return
        userParams ?: return
        pairAnimator?.cancel()
        val startRoleX = petX("role"); val startRoleY = petY("role")
        val startUserX = petX("user"); val startUserY = petY("user")
        pairAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = durationMs
            interpolator = easing
            addUpdateListener { animator ->
                val t = animator.animatedValue as Float
                placePet("role", (startRoleX + (roleX - startRoleX) * t).roundToInt(), (startRoleY + (roleY - startRoleY) * t).roundToInt())
                placePet("user", (startUserX + (userX - startUserX) * t).roundToInt(), (startUserY + (userY - startUserY) * t).roundToInt())
                updateHeartLink()
            }
            start()
        }
    }

    /** Slides the pair together. With `keepPlace` the user stays exactly where it
     *  is and the role walks up beside it; otherwise at the configured spot. */
    private fun animatePetsTogether(keepPlace: Boolean = false) {
        val role = roleParams; val user = userParams
        if (user == null || role == null || userView == null || roleView == null) { removePets(); showPets(); return }
        val screen = resources.displayMetrics
        val config = readConfig()
        val side = spriteSide()
        val overlap = contactOverlap(config)
        pairOverlap = overlap
        val maxX = (screen.widthPixels - side).coerceAtLeast(0)
        val targetUserX: Int
        val targetRoleX: Int
        if (keepPlace) {
            targetUserX = petX("user").coerceIn(0, maxX)
            targetRoleX = userAnchoredRoleX(targetUserX, petX("role"), side, overlap, screen.widthPixels)
        } else {
            val centerX = screen.widthPixels / 2
            targetRoleX = (centerX - side + overlap / 2).coerceIn(0, maxX)
            targetUserX = (centerX - overlap / 2).coerceIn(0, maxX)
        }
        val targetY = if (keepPlace) petY("user").coerceIn(0, (screen.heightPixels - side).coerceAtLeast(0))
            else if (config.optString("interactionPosition", "auto") == "bottom") (screen.heightPixels - side - dp(20f)).coerceAtLeast(0) else dp(22f)
        slidePair(targetRoleX, targetY, targetUserX, targetY, 460L, DecelerateInterpolator(1.35f))
    }

    private fun detectContact() {
        userParams ?: return; roleParams ?: return
        val gap = abs(petX("user") - petX("role"))
        if (gap <= dp(94f * scale)) {
            val config = readConfig()
            if (!config.optBoolean("handHoldAllowed", true)) return
            if (config.optString("phase") !in setOf("holding", "interaction")) {
                val now = System.currentTimeMillis()
                config.put("phase", "holding").put("action", "hand").put("phaseAt", now)
                    .put("roleMood", "shy").put("roleMoodUntil", now + 5000L)
                    .put("userMood", "shy").put("userMoodUntil", now + 5000L)
                saveConfig(config)
                emitEvent("native", "hand")
                applyScalars(config)
                syncHeartLink()
                animatePetsTogether(keepPlace = true)
            }
        }
    }

    /** The make-up offer: two buttons above the role, like the in-page prompt. */
    private fun syncApologyPrompt(config: JSONObject) {
        val show = config.optString("phase", "idle") == "apology" && config.optBoolean("showApology", false)
        if (!show) {
            apologyView?.let { runCatching { wm.removeView(it) } }
            apologyView = null
            return
        }
        if (apologyView != null || roleParams == null) return
        val screen = resources.displayMetrics
        val width = minOf(dp(232f), (screen.widthPixels - dp(20f)).coerceAtLeast(dp(120f)))
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(10f), dp(10f), dp(10f), dp(10f))
            elevation = dp(12f).toFloat()
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(0xFAFFFCFF.toInt()); cornerRadius = dp(18f).toFloat(); setStroke(dp(1f), 0xFFF2C5D8.toInt())
            }
        }
        root.addView(TextView(this).apply {
            text = line("apology"); textSize = 12f; gravity = Gravity.CENTER
            setTextColor(0xFF755365.toInt()); setPadding(0, 0, 0, dp(8f))
        })
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        for ((label, choice) in listOf("接受和好" to "accept", "再等等" to "wait")) {
            row.addView(TextView(this).apply {
                text = label; gravity = Gravity.CENTER; textSize = 12f
                setTextColor(0xFF7A5B70.toInt()); setPadding(dp(14f), dp(7f), dp(14f), dp(7f))
                background = android.graphics.drawable.GradientDrawable().apply { setColor(0xFFF6EDF4.toInt()); cornerRadius = dp(12f).toFloat() }
                setOnClickListener { applyChoice("user", choice) }
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(5f), 0, dp(5f), 0) })
        }
        root.addView(row, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        root.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        val height = root.measuredHeight.coerceAtLeast(dp(72f))
        roleParams ?: return
        val x = (petX("role") + spriteSide() / 2 - width / 2).coerceIn(0, (screen.widthPixels - width).coerceAtLeast(0))
        val y = (petY("role") - height - dp(6f)).coerceAtLeast(0)
        val lp = WindowManager.LayoutParams(width, height, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT)
            .apply { gravity = Gravity.TOP or Gravity.START; this.x = x; this.y = y }
        runCatching { wm.addView(root, lp); apologyView = root }
    }

    private fun closeMenu() {
        menuView?.let { runCatching { wm.removeView(it) } }
        menuView = null
        menuWho = null
    }

    /** Anchor the panel to the pet it belongs to, above it when there is room,
     *  otherwise below, always fully on screen. */
    private fun menuAnchor(who: String, width: Int, height: Int): Pair<Int, Int> {
        val screen = resources.displayMetrics
        val centerX = petX(who) + spriteSide() / 2
        val x = (centerX - width / 2).coerceIn(dp(4f), (screen.widthPixels - width - dp(4f)).coerceAtLeast(dp(4f)))
        val above = petY(who) - height - dp(8f)
        val below = petY(who) + spriteSide() + dp(8f)
        val maxY = (screen.heightPixels - height - dp(8f)).coerceAtLeast(dp(8f))
        val y = if (above >= dp(8f)) above.coerceIn(dp(8f), maxY) else below.coerceIn(dp(8f), maxY)
        return x to y
    }

    /** Anchor the menu near the finger when it was opened by a long-press on a
     *  kiss / hug stage or custom illustration (which have no pet windows). */
    private fun menuAnchorAt(centerX: Int, pressY: Int, width: Int, height: Int): Pair<Int, Int> {
        val screen = resources.displayMetrics
        val margin = dp(4f)
        val x = (centerX - width / 2).coerceIn(margin, (screen.widthPixels - width - margin).coerceAtLeast(margin))
        val maxY = (screen.heightPixels - height - margin).coerceAtLeast(margin)
        val above = pressY - height - dp(10f)
        val y = if (above >= margin) above.coerceIn(margin, maxY)
        else (pressY + dp(24f)).coerceIn(margin, maxY)
        return x to y
    }

    /** Called whenever a pet window moves; keeps an open panel attached to it. */
    private fun repositionMenu() {
        val view = menuView ?: return
        val who = menuWho ?: return
        val lp = view.layoutParams as? WindowManager.LayoutParams ?: return
        val (x, y) = menuAnchor(who, menuWidth, menuHeight)
        if (lp.x == x && lp.y == y) return
        lp.x = x; lp.y = y
        runCatching { wm.updateViewLayout(view, lp) }
    }

    private fun closeUserComposer() {
        userComposerView?.let { runCatching { wm.removeView(it) } }
        userComposerView = null
        userComposerInput = null
        userComposerImage = null
    }

    /** Tap on the user's own pet: message composer, screenshot+message, or open Float. */
    private fun showUserComposer(withScreenshot: Boolean) {
        closeUserComposer()
        if (!withScreenshot) {
            showUserComposerCard(null)
            return
        }
        // Reuse the existing check-in (查岗) overlay: it takes the screenshot,
        // lets the user approve it and add a note, then sends it to the character
        // through the already-tested check-in pipeline.
        if (!ScreenshotBridge.isAccessibilityOn()) {
            showSpeechBubble("截屏需要先开启 float DEV 的无障碍服务")
            showUserComposerCard(null)
            return
        }
        val config = readConfig()
        val characterId = config.optString("roleCharacterId", "").trim()
        if (characterId.isBlank()) {
            showSpeechBubble("还没有绑定角色")
            showUserComposerCard(null)
            return
        }
        CheckInService.show(
            this,
            characterId,
            config.optString("characterName", "角色"),
            config.optString("characterAvatar", ""),
            // 这条是**用户主动**发给桌宠绑定的角色，不是角色发起的定时查岗。
            // 来源必须标成 SOURCE_USER：只有这条路径会把结果另存为
            // pendingUserShot 并由网页的 startUserShotBridge 写进聊天室；
            // 标成默认的 SOURCE_CHECK_IN 时事件只有定时查岗的 Promise 在等，
            // 桌宠页面拿不到，表现就是「确认了但聊天室没消息」（用户实报）。
            CheckInService.SOURCE_USER,
        )
    }

    private fun showUserComposerCard(imageDataUrl: String?) {
        closeUserComposer()
        userComposerImage = imageDataUrl
        val screen = resources.displayMetrics
        val width = minOf(screen.widthPixels - dp(24f), dp(360f))
        val padding = dp(12f)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(padding, padding, padding, padding)
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(0xFAFFFCFF.toInt()); cornerRadius = dp(18f).toFloat(); setStroke(dp(1f), 0x66D9C5D7.toInt())
            }
            elevation = dp(12f).toFloat()
        }
        root.addView(TextView(this).apply {
            text = "给角色发消息"
            textSize = 12f
            setTextColor(0xFF755365.toInt())
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            gravity = Gravity.CENTER
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(26f)))
        if (imageDataUrl != null) {
            val comma = imageDataUrl.indexOf(',')
            val bitmap = runCatching {
                val bytes = Base64.decode(imageDataUrl.substring(comma + 1), Base64.DEFAULT)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            }.getOrNull()
            if (bitmap != null) {
                root.addView(ImageView(this).apply {
                    setImageBitmap(bitmap)
                    scaleType = ImageView.ScaleType.CENTER_CROP
                    background = android.graphics.drawable.GradientDrawable().apply {
                        setColor(0xFFFAF5FB.toInt()); cornerRadius = dp(12f).toFloat()
                    }
                }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(92f)).apply { bottomMargin = dp(8f) })
            }
        }
        val input = EditText(this).apply {
            hint = "说点什么…"
            textSize = 14f
            setTextColor(0xFF514457.toInt())
            setHintTextColor(0xFFA994A4.toInt())
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            setSingleLine(true)
            imeOptions = EditorInfo.IME_ACTION_SEND
            setPadding(dp(10f), dp(7f), dp(10f), dp(7f))
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(0xFFFAF5FB.toInt()); cornerRadius = dp(12f).toFloat(); setStroke(dp(1f), 0x33C7A9C9)
            }
        }
        root.addView(input, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        val send = TextView(this).apply {
            text = "发送"
            gravity = Gravity.CENTER
            textSize = 13f
            setTextColor(Color.WHITE)
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(0xFF9A83C6.toInt()); cornerRadius = dp(12f).toFloat()
            }
        }
        val sendNow = {
            val text = input.text.toString().trim()
            val image = userComposerImage
            if (text.isNotEmpty() || image != null) {
                emitEvent("user", "user-message", text.takeIf { it.isNotEmpty() }, image)
            }
            closeUserComposer()
        }
        send.setOnClickListener { sendNow() }
        input.setOnEditorActionListener { _, actionId, event ->
            if (actionId == EditorInfo.IME_ACTION_SEND || (event != null && event.keyCode == android.view.KeyEvent.KEYCODE_ENTER && event.action == android.view.KeyEvent.ACTION_DOWN)) {
                sendNow()
                true
            } else false
        }
        val cancel = TextView(this).apply {
            text = "取消"
            gravity = Gravity.CENTER
            textSize = 13f
            setTextColor(0xFF8A7288.toInt())
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(0x00FFFFFF); cornerRadius = dp(12f).toFloat(); setStroke(dp(1f), 0x33C7A9C9)
            }
            setOnClickListener { closeUserComposer() }
        }
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        row.addView(cancel, LinearLayout.LayoutParams(0, dp(40f), 1f).apply { setMargins(0, dp(8f), dp(4f), 0) })
        row.addView(send, LinearLayout.LayoutParams(0, dp(40f), 1f).apply { setMargins(dp(4f), dp(8f), 0, 0) })
        root.addView(row, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        val estimatedHeight = dp(if (imageDataUrl != null) 250f else 150f)
        val (x, abovePetY) = menuAnchor("user", width, estimatedHeight)
        // The keyboard will cover the bottom half; keep the composer above it.
        val y = min(abovePetY, (screen.heightPixels / 2 - estimatedHeight / 2).coerceAtLeast(dp(16f)))
        val lp = WindowManager.LayoutParams(
            width, WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            this.x = x; this.y = y
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
        }
        runCatching { wm.addView(root, lp) }
        userComposerView = root
        userComposerInput = input
        input.requestFocus()
        main.postDelayed({
            val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            imm?.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT)
        }, 150L)
    }

    private fun showMenu(who: String, pressX: Float? = null, pressY: Float? = null) {
        closeMenu()
        closeUserComposer()
        val hasPet = (if (who == "role") roleParams else userParams) != null
        val hasStage = customCgView != null || kissStageView != null || hugStageView != null
        if (!hasPet && !hasStage) return
        val config = readConfig()
        val phase = config.optString("phase")
        val userBase = config.optString("userBaseMood", "neutral")
        val handAllowed = config.optBoolean("handHoldAllowed", true)
        val actions = when {
            who == "role" -> listOf(
                Triple("🫱", "牵手", "hand"), Triple("💋", "亲亲", "kiss"), Triple("🤗", "抱抱", "hug"),
                Triple("👊", "爆锤", "bonk"),
                Triple("🔗", if (config.optBoolean("followWhileHolding", false)) "跟随：开" else "跟随：关", "follow"),
            ) + if (readConfig().optBoolean("collapseActionEnabled", true)) listOf(Triple("♡", "收起桌宠", "collapse")) else emptyList()
            // While the user is angry the pet's menu offers to make up, not just expressions.
            phase == "apology" -> listOf(Triple("💗", "接受和好", "accept"), Triple("⏳", "再等等", "wait"))
            else -> (if (userBase == "angry" || userBase == "hurt") listOf(Triple("💗", "接受和好", "accept")) else emptyList()) + listOf(
                Triple("٩(ˊᗜˋ*)و", "开心", "happy"), Triple("｡•́︿•̀｡", "难过", "sad"),
                Triple("o(≧口≦)o", "生气", "angry"), Triple("⁄(⁄ ⁄•⁄ω⁄•⁄ ⁄)⁄", "害羞", "shy"),
                Triple("－_－", "疲惫", "tired"), Triple("•ᴗ•", "平静", "neutral"),
            )
        }
        val title = if (who == "role") "角色动作" else if (phase == "apology") "和好" else "我的表情"
        val screen = resources.displayMetrics
        val columns = 2
        val rows = (actions.size + columns - 1) / columns
        val width = minOf(dp(300f), screen.widthPixels - dp(20f))
        val buttonHeight = dp(46f)
        val gap = dp(7f)
        val padding = dp(10f)
        val titleHeight = dp(28f)
        val cancelHeight = buttonHeight
        val height = padding * 2 + titleHeight + rows * buttonHeight + (rows - 1) * gap + gap + cancelHeight
        val (x, y) = if (pressX != null && pressY != null) menuAnchorAt(pressX.toInt(), pressY.toInt(), width, height)
            else menuAnchor(who, width, height)
        menuWho = who
        menuWidth = width
        menuHeight = height
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(padding, padding, padding, padding)
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(0xFAFFFCFF.toInt()); cornerRadius = dp(20f).toFloat(); setStroke(dp(1f), 0x66D9C5D7.toInt())
            }
            elevation = dp(12f).toFloat()
        }
        root.addView(TextView(this).apply {
            text = title; gravity = Gravity.CENTER; textSize = 12f
            setTextColor(0xFF755365.toInt()); setTypeface(typeface, android.graphics.Typeface.BOLD)
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, titleHeight))
        actions.chunked(columns).forEach { rowItems ->
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            rowItems.forEach { item ->
                val disabled = item.third == "hand" && !handAllowed
                val button = TextView(this).apply {
                    text = if (disabled) "${item.first}  牵手不可用" else "${item.first}  ${item.second}"
                    gravity = Gravity.CENTER; textSize = 11f
                    setTextColor(Color.rgb(81, 68, 95))
                    alpha = if (disabled) .4f else 1f
                    isEnabled = !disabled
                    background = android.graphics.drawable.GradientDrawable().apply {
                        setColor(0xFFFAF5FB.toInt()); cornerRadius = dp(13f).toFloat(); setStroke(dp(1f), 0x33C7A9C9)
                    }
                    setOnClickListener {
                        if (disabled) return@setOnClickListener
                        applyChoice(who, item.third)
                        menuView?.let { runCatching { wm.removeView(it) } }; menuView = null
                    }
                }
                val params = LinearLayout.LayoutParams(0, buttonHeight, 1f).apply { setMargins(gap / 2, gap / 2, gap / 2, gap / 2) }
                row.addView(button, params)
            }
            if (rowItems.size < columns) row.addView(android.view.View(this), LinearLayout.LayoutParams(0, buttonHeight, 1f))
            root.addView(row, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, buttonHeight + gap))
        }
        root.addView(TextView(this).apply {
            text = "取消"
            gravity = Gravity.CENTER
            textSize = 12f
            setTextColor(0xFF8A7288.toInt())
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(0x00FFFFFF); cornerRadius = dp(13f).toFloat(); setStroke(dp(1f), 0x33C7A9C9)
            }
            setOnClickListener { closeMenu() }
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, cancelHeight).apply { topMargin = gap })
        val lp = WindowManager.LayoutParams(width, height, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT)
            .apply { gravity = Gravity.TOP or Gravity.START; this.x = x; this.y = y }
        runCatching { wm.addView(root, lp); menuView = root }
    }

    /** A phase change made by the overlay itself: stamp it so the page can tell
     *  whose change is newer, then refresh in place. */
    private fun advancePhase(config: JSONObject) {
        config.put("phaseAt", System.currentTimeMillis())
        saveConfig(config)
        refreshPets()
    }

    private fun cancelActionTasks() {
        actionTasks.forEach { main.removeCallbacks(it) }
        actionTasks.clear()
    }

    private fun postAction(delay: Long, task: Runnable) {
        actionTasks += task
        main.postDelayed(task, delay)
    }

    private fun applyChoice(who: String, choice: String) {
        val config = readConfig()
        val now = System.currentTimeMillis()
        // A manual choice from the overlay ends any running tool peck combo.
        config.put("actionPeck", false).put("actionPeckAt", 0L)
        if (who == "role" && choice == "collapse") {
            cancelActionTasks()
            config.put("collapsed", true)
            saveConfig(config)
            removePets()
            showRecallOrb()
            return
        }
        if (who == "role" && choice == "follow") {
            val on = !config.optBoolean("followWhileHolding", false)
            config.put("followWhileHolding", on)
            saveConfig(config)
            applyScalars(config)
            refreshPets()
            emitEvent(who, choice, if (on) "on" else "off")
            return
        }
        if (who == "role" && choice == "hand" && !config.optBoolean("handHoldAllowed", true)) return
        // Any new choice supersedes the previous action's pending phase changes.
        cancelActionTasks()
        if (who == "user") {
            when (choice) {
                "accept" -> config.put("phase", "interaction").put("phaseAt", now).put("action", "makeup")
                    .put("userBaseMood", "happy").put("userMood", "happy").put("userMoodUntil", now + 8000L)
                    .put("roleMood", "happy").put("roleMoodUntil", now + 9000L).put("showApology", false)
                "wait" -> config.put("phase", "idle").put("phaseAt", now).put("action", JSONObject.NULL).put("showApology", false)
                    .put("roleMood", "sad").put("roleMoodUntil", now + 8000L)
                else -> {
                    val wasUpset = config.optString("userBaseMood", "neutral") in setOf("angry", "hurt")
                    config.put("userMood", choice).put("userMoodUntil", 0L).put("userBaseMood", choice)
                    if (choice == "angry") {
                        // An angry user is owed an apology right away, before the page has reacted.
                        config.put("phase", "apology").put("phaseAt", now).put("action", "makeup")
                            .put("showApology", true).put("roleMood", "sad").put("roleMoodUntil", now + 60000L)
                    } else if (wasUpset) {
                        config.put("roleMood", "happy").put("roleMoodUntil", now + 8000L)
                        if (config.optString("phase") == "apology") config.put("phase", "idle").put("phaseAt", now).put("action", JSONObject.NULL).put("showApology", false)
                    } else if ((choice == "sad" || choice == "hurt") && config.optString("phase") == "idle") {
                        config.put("roleMood", "sad").put("roleMoodUntil", now + 8000L)
                    }
                    config.put("roleRestMood", nativeRest(config))
                }
            }
        } else {
            config.put("action", choice).put("phase", "approach").put("phaseAt", now).put("showApology", false)
            when (choice) {
                "hand", "kiss", "hug" -> config
                    .put("roleMood", if (choice == "kiss") "shy" else "happy").put("roleMoodUntil", now + 6500L)
                    .put("userMood", if (choice == "kiss" || choice == "hand") "shy" else "happy").put("userMoodUntil", now + if (choice == "hand") 10500L else 6500L)
                "bonk" -> config
                    .put("roleMood", "hurt").put("roleMoodUntil", now + 2300L)
                    .put("userMood", "angry").put("userMoodUntil", now + 6500L)
            }
        }
        saveConfig(config)
        refreshPets()
        emitEvent(who, choice)
        if (who == "role" && choice in setOf("hand", "kiss", "hug")) {
            postAction(if (choice == "hand") 560L else 520L, Runnable {
                val next = readConfig()
                if (next.optString("phase") == "approach" && next.optString("action") == choice) {
                    // Holding hands also reads as "shy" for a moment; every other action shows its pose first.
                    if (choice == "hand") next.put("phase", "holding").put("roleMood", "shy") else next.put("phase", "interaction")
                    advancePhase(next)
                }
            })
            if (choice != "hand") postAction(2380L, Runnable {
                val next = readConfig()
                if (next.optString("phase") == "interaction" && next.optString("action") == choice) {
                    next.put("phase", "holding").put("action", "hand")
                    advancePhase(next)
                }
            })
        }
        if (who == "role" && choice == "bonk") {
            postAction(500L, Runnable {
                val next = readConfig()
                if (next.optString("phase") == "approach" && next.optString("action") == choice) { next.put("phase", "argument"); advancePhase(next) }
            })
            postAction(2300L, Runnable {
                val next = readConfig()
                if (next.optString("phase") == "argument" && next.optString("action") == choice) {
                    next.put("phase", "apology").put("action", "makeup").put("showApology", true)
                        .put("roleMood", "sad").put("roleMoodUntil", System.currentTimeMillis() + 60000L)
                    advancePhase(next)
                    showSpeechBubble(line("apology"))
                }
            })
        }
        if (who == "user" && choice == "accept") {
            postAction(1700L, Runnable {
                val next = readConfig()
                if (next.optString("phase") == "interaction") { next.put("phase", "holding").put("action", "hand"); advancePhase(next) }
            })
        }
    }

    /** Temporary reactions fall back on their own, exactly like the page's timestamps. */
    private fun expireReactions() {
        val now = System.currentTimeMillis()
        val roleActive = roleMoodUntil > 0L && now >= roleMoodUntil
        val userActive = userMoodUntil > 0L && now >= userMoodUntil
        if (!roleActive && !userActive) return
        val config = readConfig()
        var changed = false
        if (roleActive) {
            roleMoodUntil = 0L
            val rest = config.optString("roleRestMood", nativeRest(config))
            if (config.optString("roleMood") != rest) { config.put("roleMood", rest); changed = true }
        }
        if (userActive) {
            userMoodUntil = 0L
            val base = config.optString("userBaseMood", "neutral")
            if (config.optString("userMood") != base) { config.put("userMood", base); changed = true }
        }
        config.put("roleMoodUntil", roleMoodUntil).put("userMoodUntil", userMoodUntil)
        saveConfig(config)
        if (changed) {
            val phase = config.optString("phase", "idle")
            val action = config.optString("action", "")
            val propColor = propColorOf(config)
            roleView?.update(config.optString("roleMood"), config.optString("roleAvatarData", ""), phase, action, heartRoleShift, propColor)
            userView?.update(config.optString("userMood"), config.optString("userAvatarData", ""), phase, action, heartUserShift, propColor)
        }
    }

    /** The page owns the mood value and keeps `configUpdatedAt` fresh while it
     *  runs. Only after it has been silent for a while does the overlay age the
     *  mood by itself, so the right expression shows after a night away. */
    private fun ageMoodWithoutPage() {
        val now = System.currentTimeMillis()
        val config = readConfig()
        val pushedAt = config.optLong("configUpdatedAt", 0L)
        if (pushedAt <= 0L || now - pushedAt < 120_000L) return
        if (!config.has("moodValue") || !config.has("moodUpdatedAt")) return
        if (roleMoodUntil > now) return
        val rest = nativeRest(config)
        val previous = config.optString("roleRestMood", rest)
        if (rest == previous) return
        config.put("roleRestMood", rest).put("roleMood", rest)
        saveConfig(config)
        roleView?.update(rest, config.optString("roleAvatarData", ""), config.optString("phase", "idle"), config.optString("action", ""), heartRoleShift, propColorOf(config))
        // Same rule as lib/dual-pet-mood.ts moodAnnouncement: speak when the mood
        // drops into tired/sad/angry, or rises into happy.
        val spoken = when {
            bandRank(rest) < bandRank(previous) && rest != "happy" && rest != "neutral" -> "mood.$rest"
            rest == "happy" && bandRank(previous) < bandRank("happy") -> "mood.happy"
            else -> null
        }
        if (spoken != null) showSpeechBubble(line(spoken))
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, "桌宠后台运行", NotificationManager.IMPORTANCE_MIN).apply {
                description = "桌宠开启时维持 Float Phone 后台服务与系统悬浮窗"; setShowBadge(false)
            })
    }
    private fun notification(): Notification {
        val open = PendingIntent.getActivity(this, 7313, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Float Phone 桌宠运行中").setContentText("后台服务已启动，两个桌宠会保持显示")
            .setOngoing(true).setContentIntent(open).setPriority(NotificationCompat.PRIORITY_MIN).build()
    }
}

/** Decodes a data URL; large sources are sampled down so the overlay stays light. */
private fun decodeDataUrl(dataUrl: String): Bitmap? = runCatching {
    val encoded = dataUrl.substringAfter(",", "")
    if (encoded.isBlank()) null else {
        val bytes = Base64.decode(encoded, Base64.DEFAULT)
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (bounds.outWidth / sample > 512 || bounds.outHeight / sample > 512) sample *= 2
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.ARGB_8888
        })
    }
}.getOrNull()

/** Decoded overlay bitmaps kept across births: a hug decodes seven layers, and
 *  the same bytes come back on every hug. Sixteen sprites at most. */
private object OverlayBitmapCache {
    private val entries = java.util.LinkedHashMap<String, Bitmap>()
    fun get(key: String): Bitmap? = synchronized(entries) { entries[key] }
    fun put(key: String, bitmap: Bitmap) = synchronized(entries) {
        if (entries.size >= 16) {
            val iterator = entries.entries.iterator()
            if (iterator.hasNext()) { iterator.next(); iterator.remove() }
        }
        entries[key] = bitmap
    }
}

/** 角色工具连击时从两人之间冒出的粉色小爱心，随 600ms 的啄米周期上浮淡出。 */
private fun drawStagePeckHearts(canvas: Canvas, cx: Float, baseY: Float, side: Float, paint: Paint, path: Path, startedAt: Long, cycleMs: Long) {
    val cycle = if (cycleMs > 0L) cycleMs else 600L
    val elapsed = (System.currentTimeMillis() - startedAt).coerceAtLeast(0L)
    val phase = (elapsed % cycle).toFloat() / cycle.toFloat()
    val unit = side * 0.085f
    for (i in 0 until 4) {
        val t = (phase + i * 0.15f) % 1f
        if (t > 0.78f) continue
        val k = t / 0.78f
        val alpha = (sin(Math.PI * k).toFloat().coerceIn(0f, 1f) * 240f).roundToInt()
        if (alpha <= 0) continue
        val x = cx + when (i) {
            0 -> -unit * (1.4f + k * 0.9f)
            1 -> unit * (1.3f + k * 0.8f)
            2 -> -unit * 0.35f * k
            else -> unit * 0.45f * k
        }
        val y = baseY - unit * (0.4f + k * (2.1f + i * 0.22f))
        val s = unit * (0.5f + i * 0.06f) * (0.65f + 0.45f * sin(Math.PI * k).toFloat())
        paint.color = when (i) {
            0 -> 0xFFF26A9C.toInt()
            1 -> 0xFFFF8FB8.toInt()
            2 -> 0xFFEF5B93.toInt()
            else -> 0xFFF9A5C4.toInt()
        }
        paint.alpha = alpha
        drawStageHeart(canvas, x, y, s, path, paint)
    }
}

private fun drawStageHeart(canvas: Canvas, cx: Float, cy: Float, s: Float, path: Path, paint: Paint) {
    path.reset()
    path.moveTo(cx, cy + s * 0.9f)
    path.cubicTo(cx - s * 1.6f, cy - s * 0.05f, cx - s * 0.95f, cy - s * 1.25f, cx, cy - s * 0.38f)
    path.cubicTo(cx + s * 0.95f, cy - s * 1.25f, cx + s * 1.6f, cy - s * 0.05f, cx, cy + s * 0.9f)
    path.close()
    canvas.drawPath(path, paint)
}

/** Interactive built-in hug stage. The PSD's layers interleave between the two
 *  people (the role's back arm over the user's clothes, the user's hair over
 *  everything), so the whole stack is drawn in its own order; each layer moves
 *  with the side it belongs to, so either of them can still be dragged apart. */
private class DualPetHugStageView(
    context: Context,
    layersData: JSONArray,
    opacity: Float,
    private val onSeparate: () -> Unit,
    private val onLongPress: (Float, Float) -> Unit,
) : View(context) {
    private class Layer(val side: Int, val bitmap: Bitmap)
    private val layers: List<Layer> = buildList {
        for (index in 0 until layersData.length()) {
            val item = layersData.optJSONObject(index) ?: continue
            val data = item.optString("data")
            if (!data.startsWith("data:image/")) continue
            val bitmap = OverlayBitmapCache.get(data)
                ?: decodeDataUrl(data)?.also { OverlayBitmapCache.put(data, it) }
                ?: continue
            add(Layer(if (item.optString("side") == "user") 1 else 0, bitmap))
        }
    }
    val ready: Boolean get() = layers.isNotEmpty()
    private val offsets = arrayOf(floatArrayOf(0f, 0f), floatArrayOf(0f, 0f))
    private var active = -1
    private var downX = 0f
    private var downY = 0f
    private var originX = 0f
    private var originY = 0f
    private var downRawX = 0f
    private var downRawY = 0f
    private var lastRawX = 0f
    private var lastRawY = 0f
    /** Long-press opens the role action menu (for repeating 亲亲/抱抱/爆锤 without waiting). */
    private val longPressTask = Runnable {
        active = -1
        offsets[0][0] = 0f; offsets[0][1] = 0f; offsets[1][0] = 0f; offsets[1][1] = 0f
        invalidate()
        onLongPress(lastRawX, lastRawY)
    }
    /** Where the stage box sits on screen; set by the host before the view is attached. */
    var stageLeft = 0
    var stageTop = 0
    var stageSide = 0
    /** Top-left of this view's bounded window on screen; drawing uses view-local coords. */
    var windowLeft = 0
    var windowTop = 0
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply { alpha = (255 * opacity).roundToInt() }
    /** 角色工具连击：保持在拥抱舞台里，两个小人周期性拉开一点再贴回去。 */
    private val peckGapPx = 6f * context.resources.displayMetrics.density
    private var peckActive = false
    private var peckStartedAt = 0L
    private var peckCycleMs = 600L
    private var peckOffsetX = 0f
    private val peckHeartPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val peckHeartPath = Path()
    private val peckTicker = object : Runnable {
        override fun run() {
            if (!peckActive) return
            val elapsed = (System.currentTimeMillis() - peckStartedAt).coerceAtLeast(0L)
            val phase = (elapsed % peckCycleMs).toFloat() / peckCycleMs.toFloat()
            peckOffsetX = sin(Math.PI * phase).toFloat().coerceAtLeast(0f) * peckGapPx
            invalidate()
            postOnAnimation(this)
        }
    }

    fun setPeck(active: Boolean, startedAt: Long, cycleMs: Long) {
        val cycle = if (cycleMs > 0L) cycleMs else 600L
        if (peckActive == active && peckStartedAt == startedAt && peckCycleMs == cycle) return
        peckActive = active; peckStartedAt = startedAt; peckCycleMs = cycle
        removeCallbacks(peckTicker)
        peckOffsetX = 0f
        if (active) postOnAnimation(peckTicker) else invalidate()
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(longPressTask)
        removeCallbacks(peckTicker)
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val left = (stageLeft - windowLeft).toFloat()
        val top = (stageTop - windowTop).toFloat()
        val side = stageSide.toFloat()
        for (layer in layers) {
            val peckDx = if (layer.side == 0) -peckOffsetX else peckOffsetX
            val dx = offsets[layer.side][0] + peckDx
            val dy = offsets[layer.side][1]
            canvas.drawBitmap(layer.bitmap, null, RectF(left + dx, top + dy, left + side + dx, top + side + dy), paint)
        }
        if (peckActive) drawStagePeckHearts(canvas, left + side / 2f, top + side * 0.34f, side, peckHeartPaint, peckHeartPath, peckStartedAt, peckCycleMs)
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        val reachX = resources.displayMetrics.widthPixels.toFloat()
        val reachY = resources.displayMetrics.heightPixels.toFloat()
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                // Grab whichever of the two sprites is nearer the finger (view-local x).
                val baseLeft = (stageLeft - windowLeft).toFloat()
                val center0 = baseLeft + offsets[0][0] + stageSide / 2f
                val center1 = baseLeft + offsets[1][0] + stageSide / 2f
                active = if (abs(event.x - center0) <= abs(event.x - center1)) 0 else 1
                downX = event.rawX; downY = event.rawY
                downRawX = event.rawX; downRawY = event.rawY
                lastRawX = event.rawX; lastRawY = event.rawY
                originX = offsets[active][0]; originY = offsets[active][1]
                removeCallbacks(longPressTask)
                postDelayed(longPressTask, 520L)
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                lastRawX = event.rawX; lastRawY = event.rawY
                if (kotlin.math.hypot(event.rawX - downRawX, event.rawY - downRawY) > dp(10f)) removeCallbacks(longPressTask)
                if (active < 0) return false
                offsets[active][0] = (originX + event.rawX - downX).coerceIn(-reachX, reachX)
                offsets[active][1] = (originY + event.rawY - downY).coerceIn(-reachY, reachY)
                // End the kiss as soon as the pull passes the threshold: the sprite stays
                // inside the fixed window (margin 90dp > 80dp + peck offset), so no box edge shows.
                if (kotlin.math.hypot(offsets[active][0], offsets[active][1]) > dp(80f)) {
                    active = -1
                    peckActive = false
                    removeCallbacks(peckTicker)
                    visibility = View.INVISIBLE
                    onSeparate()
                    return true
                }
                invalidate()
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                removeCallbacks(longPressTask)
                if (active < 0) return true
                val far = kotlin.math.hypot(offsets[active][0], offsets[active][1]) > dp(80f)
                if (far) {
                    active = -1
                    peckActive = false
                    removeCallbacks(peckTicker)
                    visibility = View.INVISIBLE
                    onSeparate()
                } else {
                    offsets[active][0] = 0f; offsets[active][1] = 0f
                    invalidate()
                    active = -1
                }
                return true
            }
        }
        return true
    }

    private fun dp(value: Float) = (value * resources.displayMetrics.density).roundToInt()
}

/** Interactive built-in kiss stage: A and B share one coordinate canvas, so any
 *  variant pair is aligned. Two transparent half-width zones drag either sprite;
 *  pulling one far enough ends the kiss and restores the normal pets. The window
 *  is padded around the stage so a dragged sprite is never cut off at an edge. */
private class DualPetKissStageView(
    context: Context,
    roleData: String,
    userData: String,
    opacity: Float,
    private val onSeparate: () -> Unit,
    private val onLongPress: (Float, Float) -> Unit,
) : View(context) {
    private val roleBitmap = decodeDataUrl(roleData)
    private val userBitmap = decodeDataUrl(userData)
    val ready: Boolean get() = roleBitmap != null && userBitmap != null
    private val offsets = arrayOf(floatArrayOf(0f, 0f), floatArrayOf(0f, 0f))
    private var active = -1
    private var downX = 0f
    private var downY = 0f
    private var originX = 0f
    private var originY = 0f
    private var downRawX = 0f
    private var downRawY = 0f
    private var lastRawX = 0f
    private var lastRawY = 0f
    /** Long-press opens the role action menu (for repeating 亲亲/抱抱/爆锤 without waiting). */
    private val longPressTask = Runnable {
        active = -1
        offsets[0][0] = 0f; offsets[0][1] = 0f; offsets[1][0] = 0f; offsets[1][1] = 0f
        invalidate()
        onLongPress(lastRawX, lastRawY)
    }
    /** Where the stage box sits on screen; set by the host before the view is attached. */
    var stageLeft = 0
    var stageTop = 0
    var stageSide = 0
    /** Top-left of this view's bounded window on screen; drawing uses view-local coords. */
    var windowLeft = 0
    var windowTop = 0
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply { alpha = (255 * opacity).roundToInt() }
    /** 角色工具连击：保持在亲亲舞台里，两个小人周期性拉开一点再贴回去。 */
    private val peckGapPx = 6f * context.resources.displayMetrics.density
    private var peckActive = false
    private var peckStartedAt = 0L
    private var peckCycleMs = 600L
    private var peckOffsetX = 0f
    private val peckHeartPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val peckHeartPath = Path()
    private val peckTicker = object : Runnable {
        override fun run() {
            if (!peckActive) return
            val elapsed = (System.currentTimeMillis() - peckStartedAt).coerceAtLeast(0L)
            val phase = (elapsed % peckCycleMs).toFloat() / peckCycleMs.toFloat()
            peckOffsetX = sin(Math.PI * phase).toFloat().coerceAtLeast(0f) * peckGapPx
            invalidate()
            postOnAnimation(this)
        }
    }

    fun setPeck(active: Boolean, startedAt: Long, cycleMs: Long) {
        val cycle = if (cycleMs > 0L) cycleMs else 600L
        if (peckActive == active && peckStartedAt == startedAt && peckCycleMs == cycle) return
        peckActive = active; peckStartedAt = startedAt; peckCycleMs = cycle
        removeCallbacks(peckTicker)
        peckOffsetX = 0f
        if (active) postOnAnimation(peckTicker) else invalidate()
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(longPressTask)
        removeCallbacks(peckTicker)
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val left = (stageLeft - windowLeft).toFloat()
        val top = (stageTop - windowTop).toFloat()
        val side = stageSide.toFloat()
        val roleDx = offsets[0][0] - peckOffsetX
        val userDx = offsets[1][0] + peckOffsetX
        roleBitmap?.let { canvas.drawBitmap(it, null, RectF(left + roleDx, top + offsets[0][1], left + side + roleDx, top + side + offsets[0][1]), paint) }
        userBitmap?.let { canvas.drawBitmap(it, null, RectF(left + userDx, top + offsets[1][1], left + side + userDx, top + side + offsets[1][1]), paint) }
        if (peckActive) drawStagePeckHearts(canvas, left + side / 2f, top + side * 0.34f, side, peckHeartPaint, peckHeartPath, peckStartedAt, peckCycleMs)
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        val reachX = resources.displayMetrics.widthPixels.toFloat()
        val reachY = resources.displayMetrics.heightPixels.toFloat()
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                // Grab whichever of the two sprites is nearer the finger (view-local x).
                val baseLeft = (stageLeft - windowLeft).toFloat()
                val center0 = baseLeft + offsets[0][0] + stageSide / 2f
                val center1 = baseLeft + offsets[1][0] + stageSide / 2f
                active = if (abs(event.x - center0) <= abs(event.x - center1)) 0 else 1
                downX = event.rawX; downY = event.rawY
                downRawX = event.rawX; downRawY = event.rawY
                lastRawX = event.rawX; lastRawY = event.rawY
                originX = offsets[active][0]; originY = offsets[active][1]
                removeCallbacks(longPressTask)
                postDelayed(longPressTask, 520L)
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                lastRawX = event.rawX; lastRawY = event.rawY
                if (kotlin.math.hypot(event.rawX - downRawX, event.rawY - downRawY) > dp(10f)) removeCallbacks(longPressTask)
                if (active < 0) return false
                offsets[active][0] = (originX + event.rawX - downX).coerceIn(-reachX, reachX)
                offsets[active][1] = (originY + event.rawY - downY).coerceIn(-reachY, reachY)
                // End the kiss as soon as the pull passes the threshold: the sprite stays
                // inside the fixed window (margin 90dp > 80dp + peck offset), so no box edge shows.
                if (kotlin.math.hypot(offsets[active][0], offsets[active][1]) > dp(80f)) {
                    active = -1
                    peckActive = false
                    removeCallbacks(peckTicker)
                    visibility = View.INVISIBLE
                    onSeparate()
                    return true
                }
                invalidate()
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                removeCallbacks(longPressTask)
                if (active < 0) return true
                val far = kotlin.math.hypot(offsets[active][0], offsets[active][1]) > dp(80f)
                if (far) {
                    active = -1
                    peckActive = false
                    removeCallbacks(peckTicker)
                    visibility = View.INVISIBLE
                    onSeparate()
                } else {
                    offsets[active][0] = 0f; offsets[active][1] = 0f
                    invalidate()
                    active = -1
                }
                return true
            }
        }
        return true
    }

    private fun dp(value: Float) = (value * resources.displayMetrics.density).roundToInt()
}

/** Transparent, non-touchable overlay underneath the pets: a glossy jelly string
 *  whose two ends are glued to the pets' hands. The ends never leave the hands;
 *  only the middle sags and wobbles, more so while the hands are being pulled apart. */
private class DualPetHeartLinkView(context: Context) : View(context) {
    private val density = resources.displayMetrics.density
    private val segments = 16
    private val points = FloatArray(2 * (segments + 1))
    private val pointsB = FloatArray(2 * (segments + 1))
    private val tube = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
    }
    private val halo = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
        color = 0x4FF3AEC8.toInt()
    }
    private val gloss = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; color = 0xB8FFFFFF.toInt()
    }
    private val cap = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val capShine = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = 0xD9FFFFFF.toInt() }
    private val heartOutline = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE; textAlign = Paint.Align.CENTER; textSize = 16f * density
        typeface = Typeface.DEFAULT_BOLD; style = Paint.Style.STROKE; strokeWidth = 3.2f * density; strokeJoin = Paint.Join.ROUND
    }
    private val heart = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFE879A4.toInt(); textAlign = Paint.Align.CENTER; textSize = 16f * density; typeface = Typeface.DEFAULT_BOLD
    }
    /** "off" draws nothing; the window simply stays underneath the pets. */
    var mode = "off"
    private var leftX = 0f
    private var leftY = 0f
    private var rightX = 0f
    private var rightY = 0f
    private var energy = 0f
    private var lastDist = -1f
    private val origin = IntArray(2)

    /** Both ends in screen coordinates. Each is its own pet's hand, so they may sit at different heights. */
    fun setLink(ax: Float, ay: Float, bx: Float, by: Float) {
        leftX = ax; leftY = ay; rightX = bx; rightY = by
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (mode == "off") return
        val time = System.currentTimeMillis() / 1000f
        val phase = time * 2.4f
        // The ends arrive as screen coordinates, so they are shifted into this
        // window's own corner. A window that is not at the screen's top-left would
        // otherwise have the whole link drawn beside the hands.
        getLocationOnScreen(origin)
        val ax = leftX - origin[0]
        val ay = leftY - origin[1]
        var bx = rightX - origin[0]
        val by = rightY - origin[1]
        val dx = bx - ax
        val dy = by - ay
        var dist = hypot(dx, dy)
        if (dist < 1f) { dist = 1f; if (dx == 0f && dy == 0f) bx = ax + 1f }
        val ux = (bx - ax) / dist
        val uy = dy / dist
        val nx = -uy
        val ny = ux
        energy = if (lastDist < 0f) 0f else min(9f, energy * .86f + abs(dist - lastDist) * .45f)
        lastDist = dist
        // Thins as the hands are pulled apart, like real jelly.
        val width = (if (mode == "broken") 4.6f else min(9.5f, max(3.6f, 9.5f - dist / density * .022f))) * density
        var heartX = (ax + bx) / 2f
        var heartY = (ay + by) / 2f
        if (mode == "broken") {
            // Both halves stay attached to their hand and hang down.
            val droop = (14f + sin(time * 2.2f) * 1.5f) * density
            val reach = min(120f * density, max(18f * density, dist * .34f))
            val edge = 0xFFEBD5DF.toInt()
            val core = 0xFFC99BB0.toInt()
            strand(canvas, halfPath(ax, ay, ux * reach, uy * reach, droop, phase, points), width, edge, core, 2.1f, ax, ay, bx, by)
            strand(canvas, halfPath(bx, by, -ux * reach, -uy * reach, droop, phase, pointsB), width, edge, core, 2.1f, ax, ay, bx, by)
            cap.color = core
            canvas.drawCircle(ax + ux * reach, ay + uy * reach + droop, width * .5f, cap)
            canvas.drawCircle(bx - ux * reach, by - uy * reach + droop, width * .5f, cap)
            heartY -= (10f - sin(time * 2.4f) * 2f) * density
        } else {
            val sag = min(9f * density, dist * .10f)
            val amplitude = (1.3f + energy * .55f) * density * min(1f, dist / (60f * density))
            for (index in 0..segments) {
                val t = index / segments.toFloat()
                val envelope = sin(Math.PI * t).toFloat()
                val offset = sag * 4f * t * (1f - t) + amplitude * sin(t * 2.2f * Math.PI - phase).toFloat() * envelope
                points[2 * index] = ax + dx * t + nx * offset
                points[2 * index + 1] = ay + dy * t + ny * offset
            }
            strand(canvas, pathThrough(points), width, 0xFFF9CFE0.toInt(), 0xFFEE86AE.toInt(), 2.3f, ax, ay, bx, by)
            heartY += sag
        }
        // Hand ends: a rounded blob so the string visibly grips each hand.
        cap.color = Color.WHITE
        cap.shader = tube.shader
        canvas.drawCircle(ax, ay, width * .62f, cap)
        canvas.drawCircle(bx, by, width * .62f, cap)
        cap.shader = null
        canvas.drawCircle(ax - width * .16f, ay - width * .2f, width * .2f, capShine)
        canvas.drawCircle(bx - width * .16f, by - width * .2f, width * .2f, capShine)
        // The charm rides the middle of the string.
        val charmY = heartY - 5f * density
        canvas.drawText("♥", heartX, charmY, heartOutline)
        canvas.drawText("♥", heartX, charmY, heart)
        // Keep the wobble alive only while there is something to show.
        postInvalidateDelayed(45L)
    }

    /** One glossy strand: soft halo, coloured body, and a highlight along its top edge. */
    private fun strand(canvas: Canvas, shape: Path, width: Float, edge: Int, core: Int, haloScale: Float, ax: Float, ay: Float, bx: Float, by: Float) {
        halo.strokeWidth = width * haloScale
        canvas.drawPath(shape, halo)
        tube.shader = LinearGradient(ax, ay, bx, by, intArrayOf(edge, core, edge), floatArrayOf(0f, .5f, 1f), Shader.TileMode.CLAMP)
        tube.strokeWidth = width
        canvas.drawPath(shape, tube)
        canvas.save()
        canvas.translate(0f, -width * .2f)
        gloss.strokeWidth = width * .3f
        canvas.drawPath(shape, gloss)
        canvas.restore()
    }

    /** One broken half: it leaves its own hand towards the other and droops. */
    private fun halfPath(fromX: Float, fromY: Float, spanX: Float, spanY: Float, droop: Float, phase: Float, out: FloatArray): Path {
        for (index in 0..segments) {
            val t = index / segments.toFloat()
            out[2 * index] = fromX + spanX * t
            out[2 * index + 1] = fromY + spanY * t + droop * t * t + sin(phase * .6f + t * 3f) * t * 1.6f * density
        }
        return pathThrough(out)
    }

    /** Smooth centreline through the sampled points. */
    private fun pathThrough(sampled: FloatArray): Path {
        val shape = Path()
        shape.moveTo(sampled[0], sampled[1])
        for (index in 1 until segments) {
            val x = sampled[2 * index]; val y = sampled[2 * index + 1]
            shape.quadTo(x, y, (x + sampled[2 * index + 2]) / 2f, (y + sampled[2 * index + 3]) / 2f)
        }
        shape.lineTo(sampled[2 * segments], sampled[2 * segments + 1])
        return shape
    }
}

/** The user pet's hammer on its own layer. The grip, the angle and the sprite
 *  size come from the user pet as it is drawn right now, so the swing follows the
 *  hand even while the two pets bob and sway. */
private class DualPetHammerView(
    context: Context,
    /** [x, y, rotation, side] in screen coordinates, read fresh every frame. */
    private val anchor: () -> FloatArray?,
) : View(context) {
    private val bitmap: Bitmap? = runCatching { BitmapFactory.decodeResource(resources, R.drawable.dual_pet_hammer) }.getOrNull()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val startedAt = android.os.SystemClock.uptimeMillis()
    var opacity = 1f
    var propColor = 0xFF9AA0AA.toInt()
    private val ticker = object : Runnable {
        override fun run() {
            invalidate()
            postDelayed(this, 32L)
        }
    }

    init { post(ticker) }

    override fun onDetachedFromWindow() {
        removeCallbacks(ticker)
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val bitmap = bitmap ?: return
        val point = anchor() ?: return
        val side = point[3]
        val sinceStart = android.os.SystemClock.uptimeMillis() - startedAt
        // The swing starts once the pair has mostly slid together.
        val swing = ((sinceStart - 380L) / 720f).coerceIn(0f, 1f)
        val eased = 1f - (1f - swing) * (1f - swing)
        val hammerH = side * .62f
        val hammerW = hammerH * bitmap.width / bitmap.height.toFloat()
        canvas.save()
        canvas.translate(point[0], point[1])
        canvas.rotate(point[2] + 20f - 78f * eased)
        paint.reset(); paint.isAntiAlias = true; paint.isFilterBitmap = true
        paint.alpha = (255 * opacity).roundToInt()
        paint.colorFilter = PorterDuffColorFilter(propColor, PorterDuff.Mode.MULTIPLY)
        canvas.drawBitmap(bitmap, null, RectF(-hammerW / 2f, -hammerH * .82f, hammerW / 2f, hammerH * .18f), paint)
        canvas.restore()
    }
}

/**
 * Procedural native pet animator. It draws the composed character sprite inside
 * the sprite box of a padded window, and layers motion (translate/rotate only, so
 * the drawn character is never squashed or stretched), the prop, expression marks
 * and soft contact effects over the bitmap.
 */
private class PetAvatarView(
    context: Context,
    private val who: String,
    mood: String,
    private val label: String,
    avatarData: String,
    private val appearance: JSONObject,
    opacity: Float,
    petPhase: String,
    action: String,
    bodyShift: Float,
    propColor: Int,
    /** Where the sprite box sits inside the window, and where this pet's hand sits in it. */
    private var boxX: Float,
    private var boxY: Float,
    val side: Int,
    private var handX: Float,
) : View(context) {
    private val density = resources.displayMetrics.density
    private var mood: String = mood
    private var avatar: Bitmap? = decodeDataUrl(avatarData)
    private var avatarSource: String = avatarData
    private var opacity: Float = opacity
    private var petPhase: String = petPhase
    private var action: String = action
    private var bodyShift: Float = bodyShift
    private var propColor: Int = propColor
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    // Matches the uploaded line-art palette; only used for the procedural fallback.
    private val bodyColor = Color.rgb(246, 238, 225)
    private val skinColor = Color.rgb(247, 217, 196)
    private val accentColor = if (who == "role") Color.rgb(145, 112, 184) else Color.rgb(211, 126, 151)
    private val startedAt = android.os.SystemClock.uptimeMillis()
    /** [dx, dy, rotation] of the last frame drawn; handPoint() is asked between frames. */
    private val lastMotion = FloatArray(3)
    private var actionStartedAt = startedAt
    private val animator = object : Runnable {
        override fun run() {
            invalidate()
            // Idle is deliberately cheaper; interactions get smoother 30fps motion.
            postDelayed(this, if (petPhase == "idle") 72L else 32L)
        }
    }

    init {
        post(animator)
        contentDescription = label
        isClickable = true
    }

    /** In-place refresh: the window, and therefore the pet's position, is never touched. */
    fun update(nextMood: String, nextAvatar: String, nextPhase: String, nextAction: String, nextShift: Float, nextPropColor: Int, nextOpacity: Float = opacity) {
        if (nextAvatar != avatarSource) { avatar = decodeDataUrl(nextAvatar); avatarSource = nextAvatar }
        if (nextPhase != petPhase || nextAction != action) actionStartedAt = android.os.SystemClock.uptimeMillis()
        mood = nextMood; petPhase = nextPhase; action = nextAction; bodyShift = nextShift; propColor = nextPropColor
        // A pet that is already on screen follows the transparency setting from now on.
        opacity = nextOpacity
        invalidate()
    }

    /** The rotation the sprite is being drawn with right now, in degrees. */
    fun drawnRotation(): Float = lastMotion[2]

    /** Where the sprite box's top-left sits inside this window. */
    fun setOrigin(x: Float, y: Float) {
        if (boxX == x && boxY == y) return
        boxX = x; boxY = y
        invalidate()
    }

    /** Hands touching: the artwork slides inside its box so they meet at the tangent point. */
    private fun inContact() = petPhase == "holding" || petPhase == "resisting" || (petPhase == "approach" && action == "hand")

    /** Where a point of the sprite box (fractions of its side) is being drawn right
     *  now, in this window's coordinates. It is the very transform onDraw applies,
     *  so the jelly link can be glued to a hand that bobs and swings. */
    fun handPoint(x: Float, y: Float): FloatArray {
        val w = side.toFloat()
        val shift = if (inContact()) bodyShift / 96f * w else 0f
        val px = x * w + shift - w / 2f
        val pivotY = w * .02f
        val py = y * w - w * .48f - pivotY
        val angle = Math.toRadians(lastMotion[2].toDouble())
        val cosAngle = cos(angle).toFloat()
        val sinAngle = sin(angle).toFloat()
        return floatArrayOf(
            boxX + w / 2f + lastMotion[0] + px * cosAngle - py * sinAngle,
            boxY + w * .48f + lastMotion[1] + pivotY + px * sinAngle + py * cosAngle,
        )
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(animator)
        super.onDetachedFromWindow()
    }

    private fun text(canvas: Canvas, value: String, x: Float, y: Float, size: Float, color: Int, alpha: Int = 255) {
        paint.reset()
        paint.isAntiAlias = true
        paint.color = color
        paint.alpha = (alpha * opacity).roundToInt().coerceIn(0, 255)
        paint.textAlign = Paint.Align.CENTER
        paint.textSize = size
        paint.typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        canvas.drawText(value, x, y, paint)
    }

    private fun drawHeart(canvas: Canvas, x: Float, y: Float, size: Float, alpha: Int) {
        text(canvas, "♥", x, y, size, 0xFFE88EAE.toInt(), alpha)
    }

    private fun color(key: String, fallback: Int): Int = runCatching {
        Color.parseColor(appearance.optString(key, ""))
    }.getOrDefault(fallback)

    /** Big-head, tiny-body native chibi renderer. Face parts are drawn independently. */
    private fun drawChibi(canvas: Canvas, cx: Float, cy: Float, w: Float, h: Float, elapsed: Float, armLift: Float, blush: Boolean) {
        val skin = color("skinColor", skinColor)
        val hair = color("hairColor", accentColor)
        val outfit = color("topColor", bodyColor)
        val pants = color("bottomColor", 0xFF596783.toInt())
        val eyes = color("eyeColor", 0xFF493B38.toInt())
        val shoes = color("shoeColor", 0xFFF5EEE5.toInt())
        val bodyStyle = appearance.optString("body", "soft")
        val bottomStyle = appearance.optString("bottom", "pants")
        val shoeStyle = appearance.optString("shoes", "sneakers")
        val topStyle = appearance.optString("top", "hoodie")
        val hairStyle = appearance.optString("hair", "short")
        val accessory = appearance.optString("accessory", "none")
        val eyeStyle = appearance.optString("eye", "round")
        val bodySave = canvas.save()
        // Small body occupies only the lower quarter of the square avatar.
        paint.reset(); paint.isAntiAlias = true; paint.color = outfit
        val torsoLeft = if (bodyStyle == "slim") .42f else if (bodyStyle == "round") .36f else .39f
        val torsoRight = if (bodyStyle == "slim") .58f else if (bodyStyle == "round") .64f else .61f
        canvas.drawRoundRect(RectF(w * torsoLeft, h * .69f, w * torsoRight, h * .91f), w * if (bodyStyle == "round") .13f else .10f, w * .10f, paint)
        if (topStyle in setOf("hoodie","jacket","sports","cardigan")) {
            paint.style = Paint.Style.STROKE; paint.strokeWidth = 1.4f * density; paint.color = 0x99FFFFFF.toInt()
            canvas.drawArc(RectF(w * .42f, h * .67f, w * .58f, h * .78f), 180f, 180f, false, paint)
        }
        if (topStyle == "suit" || topStyle == "shirt" || topStyle == "uniform" || topStyle == "vest") {
            paint.style = Paint.Style.STROKE; paint.strokeWidth = 1.1f * density; paint.color = 0xCCFFFFFF.toInt()
            canvas.drawLine(w * .46f, h * .70f, w * .50f, h * .77f, paint)
            canvas.drawLine(w * .54f, h * .70f, w * .50f, h * .77f, paint)
            canvas.drawLine(w * .50f, h * .77f, w * .50f, h * .89f, paint)
            paint.style = Paint.Style.FILL
        }
        if (bottomStyle == "skirt" || topStyle == "dress") {
            paint.color = if (topStyle == "dress") outfit else pants
            val skirt = Path().apply {
                moveTo(w * .39f, h * .84f); quadTo(w * .50f, h * .88f, w * .61f, h * .84f)
                lineTo(w * .69f, h * .95f); quadTo(w * .50f, h * .98f, w * .31f, h * .95f); close()
            }
            canvas.drawPath(skirt, paint)
        } else {
            paint.color = pants
            val legTop = if (bottomStyle == "shorts") .86f else .86f
            val legBottom = if (bottomStyle == "shorts") .91f else .95f
            canvas.drawRoundRect(RectF(w * .40f, h * legTop, w * .49f, h * legBottom), w * .035f, w * .035f, paint)
            canvas.drawRoundRect(RectF(w * .51f, h * legTop, w * .60f, h * legBottom), w * .035f, w * .035f, paint)
        }
        paint.color = shoes
        val shoeTop = if (shoeStyle == "boots") .89f else .93f
        canvas.drawRoundRect(RectF(w * .37f, h * shoeTop, w * .49f, h * .975f), w * .025f, w * .025f, paint)
        canvas.drawRoundRect(RectF(w * .51f, h * shoeTop, w * .63f, h * .975f), w * .025f, w * .025f, paint)
        if (shoeStyle == "maryjane" || shoeStyle == "loafers") {
            paint.color = 0x8849352F.toInt(); paint.strokeWidth = 1f * density; paint.style = Paint.Style.STROKE
            canvas.drawLine(w * .40f, h * .94f, w * .46f, h * .94f, paint)
            canvas.drawLine(w * .54f, h * .94f, w * .60f, h * .94f, paint)
            paint.style = Paint.Style.FILL
        }
        paint.color = skin
        paint.strokeWidth = 4.5f * density; paint.strokeCap = Paint.Cap.ROUND; paint.style = Paint.Style.STROKE
        canvas.drawLine(w * .40f, h * .74f, w * (.33f - .04f * armLift), h * (.83f - .10f * armLift), paint)
        canvas.drawLine(w * .60f, h * .74f, w * (.67f + .04f * armLift), h * (.83f - .10f * armLift), paint)
        paint.style = Paint.Style.FILL
        canvas.restoreToCount(bodySave)

        // Head has its own transform: tilt/anticipation no longer rotates the whole character.
        val headSave = canvas.save()
        val tilt = when (petPhase) {
            "apology" -> if (who == "role") 9f else -4f
            "interaction" -> if (action == "kiss") -6f else 0f
            "holding" -> if (who == "role") -2.5f else 2.5f
            "resisting" -> if (who == "role") -10f else 10f
            else -> kotlin.math.sin(elapsed * 1.4f) * 1.2f
        }
        canvas.rotate(tilt, cx, h * .42f)
        paint.reset(); paint.isAntiAlias = true; paint.color = hair
        when {
            hairStyle in setOf("long","wavy-long","wolf","hime","braids") -> {
                canvas.drawRoundRect(RectF(w * .12f, h * .25f, w * .29f, h * .84f), w * .08f, w * .08f, paint)
                canvas.drawRoundRect(RectF(w * .71f, h * .25f, w * .88f, h * .84f), w * .08f, w * .08f, paint)
                if (hairStyle == "wavy-long" || hairStyle == "wolf") {
                    canvas.drawCircle(w * .16f, h * .78f, w * .07f, paint)
                    canvas.drawCircle(w * .84f, h * .78f, w * .07f, paint)
                }
            }
            hairStyle == "twin" -> {
                canvas.drawCircle(w * .13f, h * .35f, w * .105f, paint)
                canvas.drawCircle(w * .87f, h * .35f, w * .105f, paint)
            }
            hairStyle == "high-ponytail" -> {
                canvas.drawOval(RectF(w * .65f, h * .02f, w * .94f, h * .32f), paint)
                canvas.drawCircle(w * .78f, h * .22f, w * .10f, paint)
            }
            hairStyle == "low-ponytail" -> canvas.drawOval(RectF(w * .72f, h * .35f, w * .96f, h * .67f), paint)
            hairStyle == "bun" -> canvas.drawCircle(w * .72f, h * .10f, w * .13f, paint)
            hairStyle == "curly" -> {
                for (i in 0..8) canvas.drawCircle(w * (.17f + i * .082f), h * .20f + if (i % 2 == 0) -w * .035f else 0f, w * .10f, paint)
            }
            hairStyle == "braids" -> {
                for (i in 0..3) {
                    canvas.drawCircle(w * .18f, h * (.52f + i * .09f), w * .055f, paint)
                    canvas.drawCircle(w * .82f, h * (.52f + i * .09f), w * .055f, paint)
                }
            }
        }
        // Oversized rounded face.
        paint.color = skin
        canvas.drawOval(RectF(w * .15f, h * .12f, w * .85f, h * .77f), paint)
        // Hair cap and separated fringe silhouette.
        paint.color = hair
        canvas.drawOval(RectF(w * .13f, h * .07f, w * .87f, h * .43f), paint)
        val fringe = Path().apply {
            when (hairStyle) {
                "american-spike" -> {
                    moveTo(w * .15f, h * .37f); lineTo(w * .22f, h * .19f); lineTo(w * .31f, h * .29f)
                    lineTo(w * .39f, h * .08f); lineTo(w * .47f, h * .27f); lineTo(w * .56f, h * .10f)
                    lineTo(w * .62f, h * .29f); lineTo(w * .77f, h * .16f); lineTo(w * .73f, h * .34f)
                    lineTo(w * .86f, h * .23f); lineTo(w * .84f, h * .39f)
                    quadTo(w * .68f, h * .30f, w * .58f, h * .39f); lineTo(w * .48f, h * .31f)
                    lineTo(w * .37f, h * .40f); lineTo(w * .27f, h * .33f); close()
                }
                "side-part" -> {
                    moveTo(w * .15f, h * .37f); quadTo(w * .18f, h * .08f, w * .52f, h * .09f)
                    quadTo(w * .79f, h * .08f, w * .86f, h * .37f); quadTo(w * .66f, h * .32f, w * .58f, h * .18f)
                    quadTo(w * .49f, h * .37f, w * .15f, h * .41f); close()
                }
                "curtain" -> {
                    moveTo(w * .15f, h * .37f); quadTo(w * .19f, h * .08f, w * .50f, h * .09f)
                    quadTo(w * .81f, h * .08f, w * .85f, h * .37f); quadTo(w * .70f, h * .31f, w * .58f, h * .34f)
                    quadTo(w * .54f, h * .49f, w * .50f, h * .48f); quadTo(w * .46f, h * .35f, w * .41f, h * .34f)
                    quadTo(w * .27f, h * .31f, w * .15f, h * .41f); close()
                }
                "comma" -> {
                    moveTo(w * .16f, h * .38f); quadTo(w * .18f, h * .09f, w * .51f, h * .09f)
                    quadTo(w * .83f, h * .10f, w * .85f, h * .39f); quadTo(w * .72f, h * .29f, w * .64f, h * .34f)
                    quadTo(w * .62f, h * .48f, w * .49f, h * .46f); quadTo(w * .61f, h * .34f, w * .50f, h * .28f)
                    quadTo(w * .32f, h * .23f, w * .16f, h * .42f); close()
                }
                "textured-crop", "micro-fringe" -> {
                    moveTo(w * .16f, h * .38f); quadTo(w * .20f, h * .09f, w * .50f, h * .09f)
                    quadTo(w * .81f, h * .09f, w * .85f, h * .38f); quadTo(w * .74f, h * .29f, w * .65f, h * .36f)
                    lineTo(w * .57f, h * .28f); lineTo(w * .50f, h * .36f); lineTo(w * .42f, h * .28f)
                    lineTo(w * .34f, h * .37f); quadTo(w * .25f, h * .30f, w * .16f, h * .41f); close()
                }
                else -> {
                    moveTo(w * .16f, h * .34f); quadTo(w * .25f, h * .13f, w * .43f, h * .25f)
                    quadTo(w * .51f, h * .13f, w * .62f, h * .25f); quadTo(w * .76f, h * .16f, w * .84f, h * .36f)
                    quadTo(w * .68f, h * .29f, w * .58f, h * .37f); quadTo(w * .44f, h * .29f, w * .33f, h * .38f)
                    close()
                }
            }
        }
        canvas.drawPath(fringe, paint)
        if (hairStyle in setOf("bob","short-bob","hime")) {
            canvas.drawRoundRect(RectF(w * .14f, h * .32f, w * .25f, h * .63f), w * .06f, w * .06f, paint)
            canvas.drawRoundRect(RectF(w * .75f, h * .32f, w * .86f, h * .63f), w * .06f, w * .06f, paint)
        }
        // Brows.
        paint.reset(); paint.isAntiAlias = true; paint.color = hair; paint.style = Paint.Style.STROKE
        paint.strokeWidth = 1.8f * density; paint.strokeCap = Paint.Cap.ROUND
        val angry = mood == "angry"; val sad = mood == "sad" || mood == "hurt"
        val browY = h * .355f
        if (angry) {
            canvas.drawLine(w * .30f, browY, w * .43f, browY + w * .035f, paint)
            canvas.drawLine(w * .57f, browY + w * .035f, w * .70f, browY, paint)
        } else {
            canvas.drawLine(w * .30f, browY + if (sad) w * .025f else 0f, w * .43f, browY, paint)
            canvas.drawLine(w * .57f, browY, w * .70f, browY + if (sad) w * .025f else 0f, paint)
        }
        // Iris, pupil and catchlights.
        paint.style = Paint.Style.FILL
        val blink = mood == "tired" || mood == "sad" || petPhase == "apology" || (elapsed % 4.1f) > 3.96f
        for (x in listOf(w * .37f, w * .63f)) {
            if (blink) {
                paint.color = eyes; paint.style = Paint.Style.STROKE; paint.strokeWidth = 2f * density
                canvas.drawArc(RectF(x - w * .065f, h * .39f, x + w * .065f, h * .48f), 10f, 160f, false, paint)
                paint.style = Paint.Style.FILL
            } else {
                paint.color = Color.WHITE
                canvas.drawOval(RectF(x - w * .065f, h * .385f, x + w * .065f, h * .51f), paint)
                paint.color = eyes
                val irisW = if (eyeStyle == "cat" || eyeStyle == "phoenix") w * .035f else w * .045f
                val irisTop = if (eyeStyle == "sleepy") h * .425f else h * .405f
                canvas.drawOval(RectF(x - irisW, irisTop, x + irisW, h * .50f), paint)
                paint.color = 0xFF211D25.toInt()
                canvas.drawOval(RectF(x - w * .018f, h * .415f, x + w * .018f, h * .49f), paint)
                paint.color = Color.WHITE
                canvas.drawCircle(x - w * .018f, h * .42f, w * .018f, paint)
                if (eyeStyle == "sparkle") canvas.drawCircle(x + w * .025f, h * .46f, w * .012f, paint)
            }
        }
        // Cheeks and mouth.
        paint.color = 0x99EF929C.toInt()
        canvas.drawOval(RectF(w * .22f, h * .52f, w * .36f, h * .58f), paint)
        canvas.drawOval(RectF(w * .64f, h * .52f, w * .78f, h * .58f), paint)
        paint.color = 0xFFA85E67.toInt(); paint.style = Paint.Style.STROKE; paint.strokeWidth = 1.8f * density
        val mouth = Path().apply {
            when {
                angry -> { moveTo(w * .44f, h * .63f); lineTo(w * .56f, h * .61f) }
                sad -> { moveTo(w * .44f, h * .64f); quadTo(w * .50f, h * .57f, w * .56f, h * .64f) }
                mood == "happy" || mood == "shy" -> { moveTo(w * .43f, h * .60f); quadTo(w * .50f, h * .69f, w * .57f, h * .60f) }
                else -> { moveTo(w * .46f, h * .62f); quadTo(w * .50f, h * .66f, w * .54f, h * .62f) }
            }
        }
        canvas.drawPath(mouth, paint)
        if (accessory == "glasses") {
            paint.color = 0xFF49352F.toInt(); paint.style = Paint.Style.STROKE; paint.strokeWidth = 1.6f * density
            canvas.drawCircle(w * .37f, h * .45f, w * .095f, paint); canvas.drawCircle(w * .63f, h * .45f, w * .095f, paint)
            canvas.drawLine(w * .465f, h * .45f, w * .535f, h * .45f, paint)
        } else if (accessory == "hairpin") {
            paint.color = 0xFFF4C86A.toInt(); paint.strokeWidth = 3f * density
            canvas.drawLine(w * .67f, h * .22f, w * .77f, h * .25f, paint)
        } else if (accessory == "cap") {
            paint.color = outfit; paint.style = Paint.Style.FILL
            canvas.drawArc(RectF(w * .13f, h * .02f, w * .87f, h * .31f), 180f, 180f, true, paint)
        }
        canvas.restoreToCount(headSave)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = side.toFloat()
        val h = side.toFloat()
        if (w <= 0f || h <= 0f) return
        val elapsed = (android.os.SystemClock.uptimeMillis() - startedAt) / 1000f
        val wave = sin(elapsed * 2.15f)
        val fast = sin(elapsed * 10.5f)
        val facing = if (who == "role") 1f else -1f
        var dx = 0f
        var dy = wave * 1.8f * density
        var rotation = wave * 1.2f
        var armLift = 0f
        var effect = ""

        // Motion is translate/rotate only: the drawn character is never squashed or stretched.
        when (petPhase) {
            "approach" -> {
                val p = (elapsed * 1.9f).coerceIn(0f, 1f)
                dx = facing * p * 5.5f * density
                rotation = -facing * (4f * (1f - p)) + wave
                armLift = p
            }
            "interaction" -> when (action) {
                "kiss" -> { dx = facing * (4f + wave * 1.5f) * density; dy -= 2f * density; rotation = -facing * 4f + wave * 2f; effect = "hearts" }
                "hug" -> { dx = facing * 3f * density; armLift = 1f; effect = "hearts" }
                "bonk" -> {
                    if (who == "role") { dx = -facing * abs(fast) * 7f * density; rotation = -facing * abs(fast) * 10f; effect = "impact" }
                    else { rotation = fast * 5f; effect = "anger" }
                }
                "makeup" -> { dy += abs(wave) * 3f * density; rotation = wave * 2f; effect = "hearts" }
            }
            "holding" -> {
                dx = facing * (2.2f + wave * 1.2f) * density
                rotation = -facing * (2f + wave * 1.5f)
                armLift = 1f
                if (action == "hand") effect = "hearts"
            }
            "resisting" -> {
                dx = facing * (5f + abs(wave) * 2f) * density
                rotation = -facing * (8f + abs(wave) * 5f)
                armLift = 1f
                effect = "strain"
            }
            "argument" -> {
                if (who == "user") { rotation = fast * 6f; effect = "anger" }
                else if (action == "bonk") { dy += 5f * density; rotation = facing * 7f; armLift = 1f; effect = "sweat" }
                else { dy += 3f * density; rotation = -facing * 5f; effect = "sweat" }
            }
            "apology" -> {
                if (who == "role") { dy += 7f * density + abs(wave) * 2f * density; rotation = facing * 3f; armLift = .45f; effect = "sweat" }
                else { rotation = -5f; effect = "anger" }
            }
        }
        if (mood == "angry" && effect.isEmpty()) effect = "anger"
        if ((mood == "sad" || mood == "hurt") && effect.isEmpty()) effect = "sweat"
        lastMotion[0] = dx; lastMotion[1] = dy; lastMotion[2] = rotation

        val cx = w / 2f
        val cy = h * .48f
        val save = canvas.save()
        // Everything below is drawn in sprite-box coordinates.
        canvas.translate(boxX, boxY)
        canvas.translate(cx + dx, cy + dy)
        canvas.rotate(rotation, 0f, h * .02f)
        canvas.translate(-cx, -cy)

        // Ground shadow gives the character some weight.
        paint.reset(); paint.isAntiAlias = true; paint.color = 0x30000000; paint.alpha = (48 * opacity).roundToInt()
        canvas.drawOval(RectF(w * .20f, h * .86f, w * .80f, h * .93f), paint)

        val bitmap = avatar
        if (bitmap != null) {
            val dst = RectF(0f, 0f, w, h)
            // Slide the artwork inside its own box so the clothing edge (and
            // therefore the drawn hand) stops at the tangent point. The margin
            // around the sprite box means the overhang is shown, never cut off.
            if (inContact()) dst.offset(bodyShift / 96f * w, 0f)
            paint.reset(); paint.isAntiAlias = true; paint.isFilterBitmap = true
            paint.alpha = (255 * opacity).roundToInt()
            canvas.drawBitmap(bitmap, null, dst, paint)
        } else {
            drawChibi(canvas, cx, cy, w, h, elapsed, armLift, mood == "shy")
        }
        canvas.restoreToCount(save)

        // Effects are intentionally outside the body transform so they float independently.
        val floatY = wave * 3.5f * density
        val originX = boxX
        val originY = boxY
        when (effect) {
            "hearts" -> {
                // 爱心用 drawText 画在宠物视图顶部附近，baseline 太靠上时字形会被视图边界裁掉。
                // 至少留出一行字高再起笔；holding 的第二颗心也往下挪一点。
                val firstHeartY = originY + maxOf(h * .24f, 17f * density)
                val secondHeartY = originY + maxOf(h * .34f, 24f * density)
                drawHeart(canvas, originX + cx + facing * w * .30f, firstHeartY - abs(wave) * 5f * density, 15f * density, 230)
                if (petPhase == "holding") drawHeart(canvas, originX + cx - facing * w * .28f, secondHeartY + floatY, 10f * density, 150)
            }
            "sparkle" -> {
                text(canvas, "✦", originX + cx + facing * w * .31f, originY + h * .20f + floatY, 16f * density, 0xFFFFD47D.toInt(), 235)
                text(canvas, "✧", originX + cx - facing * w * .27f, originY + h * .33f - floatY, 11f * density, 0xFFFFD47D.toInt(), 200)
            }
            "impact" -> {
                text(canvas, "✦", originX + cx - facing * w * .27f, originY + h * .20f, 19f * density, 0xFFFFC46B.toInt(), 235)
                text(canvas, "!", originX + cx + facing * w * .30f, originY + h * .16f, 17f * density, 0xFFE87878.toInt(), 255)
            }
            "anger" -> text(canvas, "💢", originX + cx + facing * w * .28f, originY + h * .17f + floatY, 17f * density, 0xFFE87878.toInt(), 255)
            "sweat" -> text(canvas, "💧", originX + cx + facing * w * .28f, originY + h * .19f + floatY, 15f * density, 0xFF80B9E8.toInt(), 230)
            "strain" -> text(canvas, "〰", originX + cx + facing * w * .29f, originY + h * .20f + floatY, 18f * density, 0xFFE88EAE.toInt(), 230)
        }
    }
}
