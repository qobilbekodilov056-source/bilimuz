package org.bilimuz.parent;

import android.app.Activity;
import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.messaging.FirebaseMessaging;
import android.app.AlertDialog;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import java.util.ArrayList;
import java.util.Comparator;
import android.graphics.Color;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.content.res.Configuration;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.widget.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.function.Consumer;
import java.text.NumberFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

public final class MainActivity extends Activity {
 private final ExecutorService worker=Executors.newSingleThreadExecutor();
 private int ink=0xff142139,muted=0xff586a80,green=0xff1463db,bg=0xfff4f7fb,line=0xffdce5f0,surface=Color.WHITE,soft=0xffe5efff;
 private ScrollView scroll;
 private JSONObject currentRoom;
 private boolean roomVisible=false,foreground=false,polling=false;
 private final Handler handler=new Handler(Looper.getMainLooper());
 private Runnable roomPoll;
 private String roomEndpoint="",lastRoomSnapshot="";
 private EditText messageInput;
 private Button messageSend;
 private ParentApi api;
 private LinearLayout root,content;
 private TextView status;
 private JSONObject profile,overview;
 private String childId="",tab="chat";
 private boolean busy=false;
 private boolean pushInitialized=false,pushAsked=false;
 private interface Job<T>{T run()throws Exception;}
 @Override public void onCreate(Bundle state){super.onCreate(state);boolean dark=(getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES;if(dark){ink=0xffeaf1ff;muted=0xffa7b6cd;green=0xff82b2ff;bg=0xff101827;line=0xff34445b;surface=0xff19253a;soft=0xff233b60;}getWindow().setStatusBarColor(surface);getWindow().setNavigationBarColor(surface);if(!dark)getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);api=new ParentApi(new SecureSession(this));initPush();shell("BilimUZ Parent");run(()->api.restore(),ok->{if(ok)loadProfile();else login();});}
 private void initPush(){
  ParentMessagingService.channel(this);
  if(BuildConfig.FCM_APPID.isEmpty())return;
  try{
   if(FirebaseApp.getApps(this).isEmpty())FirebaseApp.initializeApp(this,new FirebaseOptions.Builder().setApplicationId(BuildConfig.FCM_APPID).setProjectId(BuildConfig.FCM_PROJECTID).setGcmSenderId(BuildConfig.FCM_SENDERID).setApiKey(BuildConfig.FCM_APIKEY).build());
   pushInitialized=true;
  }catch(Exception ignored){}
 }
 private void syncPush(){
  if(!pushInitialized||profile==null)return;
  if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
   if(!pushAsked){pushAsked=true;requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},77);}return;
  }
  FirebaseMessaging.getInstance().setAutoInitEnabled(true);
  FirebaseMessaging.getInstance().getToken().addOnSuccessListener(token->worker.execute(()->{try{api.post("/devices/push",ParentApi.obj("token",token));}catch(Exception ignored){}}));
 }
 @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){super.onRequestPermissionsResult(code,permissions,results);if(code==77&&results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED)syncPush();}
 @Override protected void onResume(){super.onResume();foreground=true;if(profile!=null)syncPush();scheduleRoomPoll();}
 @Override protected void onPause(){foreground=false;cancelRoomPoll();super.onPause();}
 @Override protected void onDestroy(){cancelRoomPoll();worker.shutdownNow();super.onDestroy();}
 private int dp(float x){return Math.round(x*getResources().getDisplayMetrics().density);}
 private GradientDrawable shape(int fill,int radius,boolean border){GradientDrawable d=new GradientDrawable();d.setColor(fill);d.setCornerRadius(dp(radius));if(border)d.setStroke(dp(1),line);return d;}
 private LinearLayout vertical(){LinearLayout v=new LinearLayout(this);v.setOrientation(LinearLayout.VERTICAL);return v;}
 private LinearLayout horizontal(){LinearLayout v=new LinearLayout(this);v.setOrientation(LinearLayout.HORIZONTAL);v.setGravity(Gravity.CENTER_VERTICAL);return v;}
 private void add(LinearLayout parent,View view,int bottom){LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(bottom);parent.addView(view,p);}
 private TextView text(String value,int size,int color,boolean bold){TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(color);if(bold)t.setTypeface(null,Typeface.BOLD);t.setLineSpacing(dp(3),1.03f);return t;}
 private TextView title(String s){return text(s,22,ink,true);}
 private void caption(String s){add(content,text(s,13,muted,false),12);}
 private Button button(String value,boolean primary,Runnable click){Button b=new Button(this);b.setText(value);b.setAllCaps(false);b.setTextColor(primary?Color.WHITE:green);b.setTextSize(14);b.setMinHeight(dp(44));b.setMinimumHeight(dp(44));b.setPadding(dp(10),dp(6),dp(10),dp(6));b.setBackground(shape(primary?0xff1463db:surface,10,!primary));b.setOnClickListener(v->{if(!busy)click.run();});return b;}
 private void shell(String heading){
  cancelRoomPoll();roomVisible=false;currentRoom=null;messageInput=null;messageSend=null;lastRoomSnapshot="";roomEndpoint="";
  root=vertical();root.setBackgroundColor(bg);root.setPadding(dp(14),dp(10),dp(14),dp(6));setContentView(root);
  add(root,text("BilimUZ  /  Parent",12,green,true),4);add(root,title(heading),10);
  status=text("",13,muted,false);status.setVisibility(View.GONE);add(root,status,8);
  scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.setClipToPadding(false);
  content=vertical();content.setPadding(0,0,0,dp(12));scroll.addView(content,new ScrollView.LayoutParams(-1,-2));
  root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
 }
 private void message(String s,boolean error){if(status!=null){status.setVisibility(s.isEmpty()?View.GONE:View.VISIBLE);status.setText(s);status.setTextColor(error?0xffa12929:muted);}}
 private <T> void run(Job<T> job,Consumer<T> done){
  if(busy)return;busy=true;message("Yuklanmoqda…",false);
  worker.execute(()->{try{T result=job.run();runOnUiThread(()->{if(isFinishing()||isDestroyed())return;busy=false;message("",false);done.accept(result);});}
   catch(Exception e){runOnUiThread(()->{if(isFinishing()||isDestroyed())return;busy=false;if(e instanceof ParentApi.ApiError && ((ParentApi.ApiError)e).status==401 && profile!=null){profile=null;overview=null;childId="";login();message("Sessiya tugagan. Qayta kiring.",true);}else message(e instanceof ParentApi.ApiError?e.getMessage():"Amal bajarilmadi. Internetni tekshirib qayta urining.",true);});}});
 }
 private EditText field(String label,int type){add(content,text(label,13,ink,true),5);EditText e=new EditText(this);e.setInputType(type);e.setSingleLine(true);e.setTextSize(16);e.setTextColor(ink);e.setPadding(dp(12),dp(10),dp(12),dp(10));e.setBackground(shape(surface,9,true));add(content,e,13);return e;}
 private String val(EditText e){return e.getText().toString().trim();}
 private void login(){
  shell("Farzandingizga ulaning");
  caption("O‘quvchi kodi, farzandingizning to‘liq ismi va ota-ona ma’lumotlarini kiriting.");
  EditText code=field("O‘quvchi kodi",InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS);
  EditText student=field("Farzandining ism-familiyasi",InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_CAP_WORDS);
  EditText phone=field("Telefon raqami",InputType.TYPE_CLASS_PHONE);phone.setText("+998");
  EditText parent=field("Ota-onaning ism-familiyasi",InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_CAP_WORDS);
  CheckBox consent=new CheckBox(this);consent.setText("Farzandimning ta’lim ma’lumotlarini kuzatishga roziman.");consent.setTextColor(ink);add(content,consent,12);
  add(content,button("Kirish",true,()->{
   if(val(code).isEmpty()||val(student).length()<2||val(parent).length()<2||val(phone).length()<9||!consent.isChecked()){message("Barcha maydonlarni to‘ldiring va rozilikni belgilang.",true);return;}
   final String c=val(code),n=val(student),p=val(phone),pn=val(parent);
   final boolean linkExisting=profile!=null;
   challenge(token->run(()->{api.start(ParentApi.obj("student_code",c,"student_name",n,"phone",p,"parent_name",pn,"consent",true,"turnstile_token",token),linkExisting);return true;},r->loadProfile()));
  }),12);
  caption("Telefon raqami faqat ma’lumot uchun. O‘quvchi kodi va F.I.Sh. mos bo‘lsa, profil ochiladi.");
  add(content,button("Saqlangan sessiyani qayta ochish",false,()->run(()->api.restore(),ok->{if(ok)loadProfile();else message("Saqlangan sessiya yo‘q.",false);})),0);
 }
 private void challenge(Consumer<String> done){
  WebView web=new WebView(this);web.getSettings().setJavaScriptEnabled(true);web.getSettings().setDomStorageEnabled(true);
  web.getSettings().setAllowFileAccess(false);web.getSettings().setAllowContentAccess(false);web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
  AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Xavfsizlik tekshiruvi").setView(web).setNegativeButton("Bekor qilish",null).create();
  web.setWebViewClient(new WebViewClient(){
   @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
    if(!req.isForMainFrame())return false;Uri u=req.getUrl();
    boolean same="https".equals(u.getScheme())&&"bilimuz.dpdns.org".equals(u.getHost())&&(u.getPort()==-1||u.getPort()==443);
    if(same&&"/parent-verified".equals(u.getPath())){
     String token=u.getFragment();dialog.dismiss();if(token!=null&&!token.isEmpty()&&token.length()<=2048)done.accept(token);else message("Xavfsizlik tekshiruvi tasdiqlanmadi.",true);return true;
    }
    return !(same&&("/parent-verify.html".equals(u.getPath())||"/parent-verify".equals(u.getPath())));
   }
  });
  dialog.setOnDismissListener(d->{web.stopLoading();web.destroy();});
  dialog.show();dialog.getWindow().setLayout(-1,dp(440));web.loadUrl(ParentApi.ORIGIN+"/parent-verify.html");
 }
 private JSONArray array(JSONObject o,String key){JSONArray a=o==null?null:o.optJSONArray(key);return a==null?new JSONArray():a;}
 private String display(JSONObject o,String key){return o==null||o.isNull(key)?"—":o.optString(key,"—");}
 private void loadProfile(){run(()->{try{return api.get("/profile");}catch(ParentApi.ApiError e){if(e.status==401){api.forget();return null;}throw e;}},p->{if(p==null){profile=null;overview=null;childId="";login();return;}profile=p;syncPush();JSONArray children=array(p,"children");boolean found=false;for(int i=0;i<children.length();i++)if(childId.equals(children.optJSONObject(i).optString("id")))found=true;if(!found)childId=children.length()>0?children.optJSONObject(0).optString("id"):"";tab="chat";navigate(tab);});}
 private String path(String part){return "/children/"+Uri.encode(childId)+"/"+part;}
 private class NavIcon extends View {
  private final int kind,color;private final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
  NavIcon(int k,int c){super(MainActivity.this);kind=k;color=c;setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);}
  @Override protected void onDraw(Canvas canvas){super.onDraw(canvas);canvas.save();canvas.translate(getWidth()/2f-dp(12),getHeight()/2f-dp(12));canvas.scale(dp(24)/24f,dp(24)/24f);p.setColor(color);p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(1.8f);p.setStrokeCap(Paint.Cap.ROUND);p.setStrokeJoin(Paint.Join.ROUND);Path path=new Path();
   switch(kind){case 0:canvas.drawRoundRect(new RectF(3,3,21,17),4,4,p);path.moveTo(8,17);path.lineTo(5,21);path.lineTo(5,17);canvas.drawPath(path,p);canvas.drawLine(7,9,17,9,p);break;
    case 1:canvas.drawRoundRect(new RectF(3,4,11,20),2,2,p);canvas.drawRoundRect(new RectF(13,4,21,20),2,2,p);canvas.drawLine(12,5,12,20,p);break;
    case 2:canvas.drawLine(4,21,21,21,p);canvas.drawRoundRect(new RectF(5,12,8,19),1,1,p);canvas.drawRoundRect(new RectF(11,8,14,19),1,1,p);canvas.drawRoundRect(new RectF(17,4,20,19),1,1,p);break;
    case 3:canvas.drawRoundRect(new RectF(3,5,21,19),3,3,p);canvas.drawLine(3,10,21,10,p);canvas.drawLine(7,15,10,15,p);break;
    default:canvas.drawCircle(12,8,4,p);canvas.drawRoundRect(new RectF(5,14,19,22),5,5,p);break;}
   canvas.restore();
  }
 }
 private void navigation(){
  LinearLayout row=horizontal();row.setBackground(shape(surface,14,true));row.setPadding(dp(2),dp(4),dp(2),dp(4));String[] labels={"Chatlar","Ta’lim","Natijalar","To‘lovlar","Profil"},ids={"chat","home","results","tuition","profile"};
  for(int i=0;i<labels.length;i++){final String id=ids[i];boolean active=tab.equals(id)||(id.equals("home")&&tab.equals("tasks"));LinearLayout item=vertical();item.setGravity(Gravity.CENTER);item.setBackground(shape(active?soft:surface,10,false));item.addView(new NavIcon(i,active?green:muted),new LinearLayout.LayoutParams(dp(26),dp(26)));TextView label=text(labels[i],11,active?green:muted,active);label.setGravity(Gravity.CENTER);item.addView(label);item.setContentDescription(labels[i]);item.setSelected(active);item.setFocusable(true);item.setOnClickListener(v->{if(!busy)navigate(id);});LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(0,dp(58),1);p.setMargins(dp(1),0,dp(1),0);row.addView(item,p);}root.addView(row);
 }
 private void children(){
  JSONArray list=array(profile,"children");if(list.length()==0){caption("Bog‘langan farzand yo‘q.");return;}
  Spinner picker=new Spinner(this);String[] names=new String[list.length()];int selected=0;
  for(int i=0;i<list.length();i++){JSONObject c=list.optJSONObject(i);names[i]=display(c,"name")+" · "+display(c,"group_name");if(childId.equals(c.optString("id")))selected=i;}
  ArrayAdapter<String> adapter=new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,names);picker.setAdapter(adapter);picker.setSelection(selected);add(content,picker,10);
  picker.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener(){public void onNothingSelected(AdapterView<?> a){}public void onItemSelected(AdapterView<?> a,View v,int pos,long id){String next=list.optJSONObject(pos).optString("id");if(!next.equals(childId)&&!busy){childId=next;navigate(tab);}}});
 }
 private void navigate(String where){
  tab=where;shell(where.equals("home")?"Ta’lim":where.equals("tasks")?"Vazifalar":where.equals("results")?"Test natijalari":where.equals("tuition")?"Oylik to‘lovlar":where.equals("chat")?"Chatlar":"Profil");
  navigation();if(profile==null){login();return;}if(!where.equals("profile"))children();
  if(where.equals("profile")){renderProfile();return;}
  if(childId.isEmpty())return;
  if(where.equals("chat")){renderChatRooms();return;}
  final String target=childId;
  String endpoint=where.equals("home")?"overview":where.equals("tasks")?"assignments":where.equals("results")?"results":"tuition";
  if(where.equals("home")){LinearLayout actions=card("Ta’lim jarayoni");add(actions,button("Vazifalar",true,()->navigate("tasks")),7);add(actions,button("Natijalar",false,()->navigate("results")),0);}
  add(content,button("Yangilash",false,()->navigate(where)),10);
  run(()->api.get(path(endpoint)),r->{if(!target.equals(childId)||!where.equals(tab))return;switch(where){case "home":overview=r;renderHome(r);break;case "tasks":renderTasks(r);break;case "results":renderResults(r);break;case "tuition":renderTuition(r);break;default:break;}});
 }
 private void openNotices(){
  shell("Bildirishnomalar");navigation();add(content,button("Chatlar",false,()->navigate("chat")),8);
  run(()->api.get(path("notifications")),r->{JSONArray list=array(r,"items");if(list.length()==0)caption("Hozircha yangi bildirishnoma yo‘q.");
   for(int i=0;i<list.length();i++){JSONObject n=list.optJSONObject(i);LinearLayout c=card(display(n,"title"));detail(c,display(n,"body"));detail(c,date(n.optLong("created_at")));}
  });
 }
 private void openActivity(){
  shell("Ta’lim xabarlari");add(content,button("‹ Chatlar",false,()->navigate("chat")),10);
  run(()->api.get(path("activity")),r->{JSONArray items=array(r,"items");if(items.length()==0)caption("Hozircha ta’lim xabarlari yo‘q.");for(int i=items.length()-1;i>=0;i--)activityCard(items.optJSONObject(i));});
 }
 private void activityCard(JSONObject x){
  if(x==null)return;String kind=x.optString("kind");LinearLayout c=card(display(x,"title"));c.setBackground(shape(soft,14,true));detail(c,display(x,"body"));detail(c,date(x.optLong("ts")/1000));String dest="assignment".equals(kind)?"tasks":"result".equals(kind)?"results":"tuition";add(c,button("Batafsil",false,()->navigate(dest)),0);
 }
 private void renderChatRooms(){
  LinearLayout tools=horizontal();for(Button b:new Button[]{button("Bildirishnomalar",false,this::openNotices),button("Yangilash",false,()->navigate("chat"))}){LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(0,dp(44),1);p.setMargins(dp(2),0,dp(2),0);tools.addView(b,p);}add(content,tools,12);
  add(content,button("Ta’lim xabarlari  ›",false,this::openActivity),10);
  final String target=childId;
  run(()->api.get(path("chat")),r->{if(!target.equals(childId)||!tab.equals("chat"))return;JSONArray list=array(r,"rooms");
   if(!r.optBoolean("enabled")){caption("Chat vaqtincha ishlamayapti.");return;}
   if(list.length()==0)caption("Hozircha chatga ruxsat berilmagan.");
   LinearLayout primary=vertical(),legacy=vertical();boolean other=false;
   for(int i=0;i<list.length();i++){JSONObject item=list.optJSONObject(i);String kind=item.optString("channel");if("teacher_direct".equals(kind)||"parents".equals(kind))chatRow(primary,item);else{chatRow(legacy,item);other=true;}}
   if(primary.getChildCount()==0)caption("Asosiy suhbatlar hali ochilmagan. O‘qituvchidan ruxsat so‘rang.");add(content,primary,6);
   if(other){legacy.setVisibility(View.GONE);add(content,button("Boshqa ruxsatli kanallar",false,()->legacy.setVisibility(legacy.getVisibility()==View.VISIBLE?View.GONE:View.VISIBLE)),6);add(content,legacy,4);}
  });
 }
 private void chatRow(LinearLayout parent,JSONObject room){
  LinearLayout row=horizontal();row.setPadding(dp(12),dp(12),dp(12),dp(12));row.setBackground(shape(surface,12,true));
  boolean direct="teacher_direct".equals(room.optString("channel"));TextView avatar=text(direct?"O‘":"G",16,green,true);avatar.setGravity(Gravity.CENTER);avatar.setBackground(shape(soft,24,false));row.addView(avatar,new LinearLayout.LayoutParams(dp(46),dp(46)));
  LinearLayout copy=vertical();copy.setPadding(dp(12),0,dp(6),0);add(copy,text(display(room,"title"),15,ink,true),4);add(copy,text(room.optBoolean("canWrite")?"Xabar yozish mumkin":"Faqat o‘qish",12,muted,false),0);row.addView(copy,new LinearLayout.LayoutParams(0,-2,1));row.addView(text("›",24,muted,false));row.setFocusable(true);row.setOnClickListener(v->{if(!busy)openChatRoom(room);});add(parent,row,7);
 }
 @Override public void onBackPressed(){if(roomVisible&&!busy){navigate("chat");return;}if(profile!=null&&tab.equals("chat")&&messageInput==null&&!busy&&currentRoom==null){super.onBackPressed();return;}if(profile!=null&&!tab.equals("chat")&&!busy){navigate("chat");return;}super.onBackPressed();}
 private void cancelRoomPoll(){if(roomPoll!=null){handler.removeCallbacks(roomPoll);roomPoll=null;}}
 private void scheduleRoomPoll(){
  cancelRoomPoll();if(!foreground||!roomVisible||isFinishing()||isDestroyed())return;
  roomPoll=()->{if(!foreground||!roomVisible)return;if(!busy&&!polling)refreshRoom();else scheduleRoomPoll();};handler.postDelayed(roomPoll,6000);
 }
 private void refreshRoom(){
  if(polling||!roomVisible||isDestroyed())return;polling=true;JSONObject selected=currentRoom;String endpoint=roomEndpoint;
  worker.execute(()->{try{JSONObject r=api.get(endpoint);runOnUiThread(()->{polling=false;if(isFinishing()||isDestroyed())return;if(roomVisible&&currentRoom==selected){message("",false);renderConversation(r,false);}scheduleRoomPoll();});}
   catch(Exception e){runOnUiThread(()->{polling=false;if(isFinishing()||isDestroyed())return;if(roomVisible&&currentRoom==selected){if(e instanceof ParentApi.ApiError){int code=((ParentApi.ApiError)e).status;if(code==401){profile=null;overview=null;childId="";login();message("Sessiya tugagan. Qayta kiring.",true);return;}if(code==403||code==404){navigate("chat");message("Suhbatga ruxsat o‘zgargan.",true);return;}}message("Ulanish uzildi. Qayta ulanmoqda…",true);}scheduleRoomPoll();});}});
 }
 private void renderConversation(JSONObject r,boolean forceBottom){
  boolean canWrite=r.optBoolean("canWrite");if(messageInput!=null){messageInput.setEnabled(canWrite);messageSend.setEnabled(canWrite);messageInput.setHint(canWrite?"Xabar yozing…":"Faqat o‘qish");}
  String snapshot=array(r,"items").toString()+array(r,"activities").toString()+canWrite;if(snapshot.equals(lastRoomSnapshot)&&!forceBottom)return;
  lastRoomSnapshot=snapshot;boolean bottom=forceBottom||scroll.getChildAt(0).getHeight()-scroll.getHeight()-scroll.getScrollY()<dp(80);
  content.removeAllViews();ArrayList<JSONObject> combined=new ArrayList<>();JSONArray messages=array(r,"items"),activities=array(r,"activities");
  for(int i=0;i<messages.length();i++){JSONObject x=messages.optJSONObject(i);if(x!=null)combined.add(x);}
  for(int i=0;i<activities.length();i++){JSONObject x=activities.optJSONObject(i);if(x!=null)combined.add(x);}
  combined.sort(Comparator.comparingLong(x->x.optLong("ts")));
  if(combined.isEmpty())caption("Suhbatni boshlang.");
  for(JSONObject m:combined){
   if(m.has("kind")){activityCard(m);continue;}
   boolean mine=m.optBoolean("mine");LinearLayout bubble=vertical();bubble.setPadding(dp(12),dp(9),dp(12),dp(9));bubble.setBackground(shape(mine?soft:surface,16,!mine));
   if(!mine)add(bubble,text(display(m,"senderName"),12,green,true),4);add(bubble,text(display(m,"text"),15,ink,false),4);TextView when=text(date(m.optLong("ts")/1000),10,muted,false);when.setGravity(Gravity.END);add(bubble,when,0);
   LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-2,-2);p.gravity=mine?Gravity.END:Gravity.START;p.bottomMargin=dp(8);p.leftMargin=mine?dp(38):0;p.rightMargin=mine?0:dp(38);content.addView(bubble,p);
  }
  if(bottom)scroll.post(()->scroll.fullScroll(View.FOCUS_DOWN));
 }
 private void openChatRoom(JSONObject room){
  shell(display(room,"title"));roomVisible=true;currentRoom=room;roomEndpoint=path("chat/"+Uri.encode(room.optString("id")));
  LinearLayout top=horizontal();top.addView(button("‹ Chatlar",false,()->navigate("chat")),new LinearLayout.LayoutParams(0,dp(44),1));top.addView(button("Yangilash",false,this::refreshRoom),new LinearLayout.LayoutParams(0,dp(44),1));root.addView(top,2,new LinearLayout.LayoutParams(-1,-2));
  final String endpoint=roomEndpoint;
  LinearLayout composer=horizontal();composer.setPadding(dp(5),dp(6),dp(5),dp(3));EditText input=new EditText(this);input.setHint("Yuklanmoqda…");input.setTextSize(15);input.setTextColor(ink);input.setHintTextColor(muted);input.setMaxLines(4);input.setPadding(dp(12),dp(10),dp(12),dp(10));input.setBackground(shape(surface,18,true));input.setEnabled(false);composer.addView(input,new LinearLayout.LayoutParams(0,-2,1));
  Button send=button("Yuborish",true,()->{String value=val(input);if(value.isEmpty()||value.length()>1000||!roomVisible||currentRoom!=room)return;run(()->api.post(endpoint,ParentApi.obj("text",value)),ok->{if(roomVisible&&currentRoom==room){input.setText("");refreshRoom();}});});send.setEnabled(false);composer.addView(send,new LinearLayout.LayoutParams(-2,dp(44)));root.addView(composer);messageInput=input;messageSend=send;
  run(()->api.get(endpoint),r->{if(roomVisible&&currentRoom==room){renderConversation(r,true);scheduleRoomPoll();}});
 }
 private LinearLayout card(String heading){LinearLayout c=vertical();c.setPadding(dp(14),dp(14),dp(14),dp(14));c.setBackground(shape(surface,12,true));if(!heading.isEmpty())add(c,text(heading,17,ink,true),9);add(content,c,10);return c;}
 private void detail(LinearLayout c,String s){add(c,text(s,14,muted,false),6);}
 private String money(long n){return NumberFormat.getIntegerInstance(new Locale("uz","UZ")).format(n)+" so‘m";}
 private String date(long seconds){if(seconds<=0)return "—";SimpleDateFormat f=new SimpleDateFormat("dd.MM.yyyy HH:mm",Locale.US);f.setTimeZone(TimeZone.getTimeZone("Asia/Tashkent"));return f.format(new Date(seconds*1000));}
 private void renderHome(JSONObject r){
  JSONObject s=r.optJSONObject("student"),ranking=r.optJSONObject("ranking");
  LinearLayout c=card(display(s,"name"));detail(c,display(s,"group_name"));
  if(ranking!=null){add(c,text(display(ranking,"xp")+" XP",30,green,true),5);int rank=ranking.optInt("rank"),end=ranking.optInt("rank_end");detail(c,"Guruhdagi o‘rni: "+rank+(end>rank?"–"+end:"")+" / "+ranking.optInt("group_count"));if(ranking.optBoolean("champion"))add(c,text("Oliy daraja",16,green,true),4);}
  JSONArray att=array(r,"attendance");LinearLayout ac=card("Davomat");if(att.length()==0)detail(ac,"Hozircha ma’lumot yo‘q.");
  for(int i=0;i<Math.min(att.length(),8);i++){JSONObject a=att.optJSONObject(i);String state=display(a,"status");detail(ac,display(a,"lesson_date")+"  ·  "+("present".equals(state)?"Keldi":"late".equals(state)?"Kechikdi":"absent".equals(state)?"Kelmadi":"Sababli"));}
  JSONArray duels=array(r,"duels");LinearLayout dc=card("Bilim Duel");if(duels.length()==0)detail(dc,"Hozircha natijalar yo‘q.");
  for(int i=0;i<Math.min(duels.length(),8);i++){JSONObject a=duels.optJSONObject(i);String state=display(a,"outcome");detail(dc,display(a,"subject")+" · "+display(a,"correct_count")+"/10 · "+("win".equals(state)?"G‘alaba":"draw".equals(state)?"Durang":"Mag‘lubiyat"));}
  LinearLayout nc=card("Chat va bildirishnomalar");add(nc,button("Chatni ochish",false,()->navigate("chat")),0);
 }
 private void renderTasks(JSONObject r){JSONArray a=array(r,"items");if(a.length()==0)caption("Hozircha uy vazifalari yo‘q.");for(int i=0;i<a.length();i++){JSONObject x=a.optJSONObject(i);LinearLayout c=card(display(x,"title"));detail(c,display(x,"description"));detail(c,"Muddat: "+date(x.optLong("due_at")));String state=x.optString("submission_status");detail(c,"graded".equals(state)?"Baholangan":"submitted".equals(state)?"Topshirilgan":"returned".equals(state)?"Qaytarilgan":"Topshirish holati: "+(x.isNull("submission_status")?"Topshirilmagan":state));if(!x.isNull("score"))detail(c,"Baho: "+display(x,"score")+"/"+display(x,"max_score"));if(!x.isNull("feedback"))detail(c,display(x,"feedback"));}}
 private void renderResults(JSONObject r){JSONArray a=array(r,"items");if(a.length()==0)caption("E’lon qilingan test natijalari yo‘q.");for(int i=0;i<a.length();i++){JSONObject x=a.optJSONObject(i);LinearLayout c=card(display(x,"title"));add(c,text(display(x,"percentage")+"%",26,green,true),4);detail(c,"To‘g‘ri: "+display(x,"correct_count")+"  ·  Xato: "+display(x,"incorrect_count")+"  ·  Javobsiz: "+display(x,"unanswered_count"));detail(c,"Ball: "+display(x,"score")+"/"+display(x,"max_score")+"  ·  "+x.optLong("duration_seconds")+" soniya");detail(c,date(x.optLong("submitted_at")));}}
 private void renderTuition(JSONObject r){JSONArray prizes=array(r,"prizes");if(prizes.length()>0){LinearLayout awards=card("Testdan yutilgan chegirmalar");for(int i=0;i<prizes.length();i++){JSONObject p=prizes.optJSONObject(i);if(p==null)continue;String status=p.optString("status");detail(awards,display(p,"card_title")+" · "+p.optInt("percent")+"% · "+display(p,"billing_month"));detail(awards,"applied".equals(status)?"Qo‘llandi: "+money(p.optLong("applied_uzs")):"pending".equals(status)?"Hisobga biriktirilishi kutilmoqda":"Amal qilish muddati tugagan");}}JSONArray a=array(r,"items");if(a.length()==0)caption("Oylik to‘lov hali belgilanmagan.");for(int i=0;i<a.length();i++){JSONObject x=a.optJSONObject(i);LinearLayout c=card(display(x,"billing_month"));String state=x.optString("status");String label=x.optBoolean("exempt")?"To‘lovdan ozod":"paid".equals(state)?"To‘langan":"partial".equals(state)?"Qisman to‘langan":"overdue".equals(state)?"Muddati o‘tgan":"To‘lanmagan";add(c,text(label,15,x.optLong("balance_uzs")==0?green:0xffa25e15,true),8);add(c,text(money(x.optLong("balance_uzs")),28,ink,true),3);detail(c,"Qolgan to‘lov");detail(c,"Oylik narx: "+money(x.optLong("amount_uzs")));if(x.optLong("discount_uzs")>0)detail(c,"Yutuq chegirmasi: −"+money(x.optLong("discount_uzs"))+" · "+display(x,"discount_reason"));detail(c,"Yakuniy summa: "+money(x.optLong("total_uzs")));detail(c,"To‘langan: "+money(x.optLong("paid_uzs")));if(x.optBoolean("exempt"))detail(c,display(x,"exemption_reason"));else detail(c,"Muddat: "+display(x,"due_date"));}}
 private void renderProfile(){JSONObject p=profile.optJSONObject("parent");LinearLayout c=card(display(p,"name"));detail(c,"Telefon: "+(p.isNull("phone_number")?"+998 ••••• "+display(p,"phone_last4"):display(p,"phone_number")));JSONArray children=array(profile,"children");for(int i=0;i<children.length();i++)detail(c,display(children.optJSONObject(i),"name"));caption("Sessiya Android Keystore yordamida himoyalangan holda saqlanadi.");add(content,button("Farzand qo‘shish",false,this::login),9);add(content,button("Chiqish",false,()->new AlertDialog.Builder(this).setMessage("Ushbu qurilma sessiyasini bekor qilasizmi?").setPositiveButton("Chiqish",(d,w)->run(()->{api.logout();getSystemService(android.app.NotificationManager.class).cancelAll();return true;},ok->{profile=null;overview=null;childId="";login();})).setNegativeButton("Bekor qilish",null).show()),0);}
}
