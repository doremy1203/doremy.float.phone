package app.floatphone.shell
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
class NativeRealityScheduleReceiver:BroadcastReceiver(){
 companion object { const val ACTION_SCHEDULE_DUE="app.floatphone.shell.NATIVE_REALITY_SCHEDULE_DUE"; const val EXTRA_RULE_ID="rule_id" }
 override fun onReceive(context:Context,intent:Intent?){
  if(intent?.action!=ACTION_SCHEDULE_DUE)return
  val id=intent.getStringExtra(EXTRA_RULE_ID)?.trim().orEmpty()
  if(id.isNotEmpty())NativeRealityScheduleManager.onAlarm(context,id)
 }
}