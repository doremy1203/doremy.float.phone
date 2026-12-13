package app.floatphone.shell

import android.content.ComponentName
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * 通知使用权服务：媒体控制 + 本地现实桥通知信号。
 *
 * 媒体控制侧：Android 只允许系统签名应用或持有「通知使用权」的应用读取活跃媒体会话
 * （MediaSessionManager.getActiveSessions）。拿到会话后才能可靠地下发播放/暂停，
 * 并读回播放状态。
 *
 * 现实桥侧：只有现实桥总开关开启，且至少一条启用规则匹配「收到通知」或「*」时，
 * 才解析通知标题/正文并交给原生规则；内容默认不上传云端。没有匹配规则时完全不读正文。
 */
class MediaControlListenerService : NotificationListenerService() {

    companion object {
        @Volatile
        private var instance: MediaControlListenerService? = null

        /** 当前连接实例；用户没授权、或系统还没绑定时为 null。 */
        fun current(): MediaControlListenerService? = instance

        /** 传给 MediaSessionManager.getActiveSessions 的调用标识。 */
        fun tokenFor(context: Context): ComponentName =
            ComponentName(context, MediaControlListenerService::class.java)
    }

    override fun onListenerConnected() {
        instance = this
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        // 只有用户开启现实桥并配置了通知规则时，才会读取通知正文。
        RealityNotificationBridge.onNotificationPosted(this, sbn)
    }

    override fun onListenerDisconnected() {
        // 只清自己：断开回调可能来自另一个实例，无脑置 null 会把新连接抹掉
        if (instance === this) instance = null
    }
}
