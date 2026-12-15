package app.floatphone.shell

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Restore persisted native alarms after reboot and wall-clock changes. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            Intent.ACTION_MY_PACKAGE_REPLACED -> {
                // RTC alarms may be invalidated or need recalculation after clock,
                // timezone, or app-update changes. Restore only this manager here;
                // do not restart unrelated services on a simple clock adjustment.
                runCatching { BackgroundEnhancementManager.rescheduleAfterClockChange(context) }
                runCatching { NativeRealityScheduleManager.rescheduleAfterClockChange(context) }
                runCatching { NativeRealityStateMonitor.restore(context) }
                runCatching { NativeRealityDelayManager.restore(context) }
                runCatching { PlayfulAppLockScheduler.restore(context) }
                runCatching { AutoBackupScheduler.restore(context) }
                // An app update kills the foreground lock service; the persisted lock
                // otherwise disappears until the next reboot.
                if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
                    runCatching { PlayfulAppLockService.restore(context) }
                }
            }
            Intent.ACTION_BOOT_COMPLETED -> {
                // Restore one-shot reminders first. Background-only intervals restart from boot;
                // powered-off time is not counted as active background time.
                runCatching { BackgroundEnhancementManager.restore(context) }
                runCatching { NativeRealityScheduleManager.restore(context) }
                runCatching { NativeRealityStateMonitor.restore(context) }
                runCatching { NativeRealityDelayManager.restore(context) }
                runCatching { FocusPassCheckInScheduler.restore(context) }
                runCatching { NativeRealityBridge.capture(context, "设备启动", "手机已重新启动") }
                runCatching { PushService.start(context) }
                runCatching { DualPetOverlayService.restoreIfEnabled(context) }
                runCatching { FocusLockService.restore(context) }
                runCatching { PlayfulAppLockService.restore(context) }
                runCatching { PlayfulAppLockScheduler.restore(context) }
                runCatching { FocusLockScheduler.restore(context) }
                runCatching { DndAutoRestore.restore(context) }
                runCatching { FocusOverlayService.restore(context) }
                runCatching { AutoBackupScheduler.restore(context) }
                runCatching { FocusWidgetProvider.pushAll(context) }
            }
        }
    }
}
