package org.bilimuz.parent;
import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import org.json.JSONObject;
public final class ParentMessagingService extends FirebaseMessagingService {
 static final String CHANNEL="bilimuz_parent_updates";
 static void channel(Context c){
  if(Build.VERSION.SDK_INT>=26){NotificationChannel ch=new NotificationChannel(CHANNEL,"BilimUZ bildirishnomalari",NotificationManager.IMPORTANCE_DEFAULT);ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);c.getSystemService(NotificationManager.class).createNotificationChannel(ch);}
 }
 @Override public void onNewToken(String token){
  try{ParentApi api=new ParentApi(new SecureSession(this));if(api.restore())api.registerFreshPushToken(token);}catch(Exception ignored){}
 }
 @Override public void onMessageReceived(RemoteMessage message){
  try{
   if(!"bilimuz_parent".equals(message.getData().get("kind")))return;
   JSONObject saved=new SecureSession(this).load();
   if(saved==null||!saved.optString("device_id").equals(message.getData().get("device_id")))return;
   if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return;
   channel(this);
   Intent intent=new Intent(this,MainActivity.class);intent.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
   PendingIntent pending=PendingIntent.getActivity(this,0,intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
   Notification.Builder n=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,CHANNEL):new Notification.Builder(this);
   n.setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("BilimUZ").setContentText("Yangi bildirishnoma mavjud").setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(pending);
   if(Build.VERSION.SDK_INT<26)n.setDefaults(Notification.DEFAULT_ALL);
   String event=message.getData().get("event_id");
   getSystemService(NotificationManager.class).notify(event==null?1:event.hashCode(),n.build());
  }catch(Exception ignored){}
 }
}
