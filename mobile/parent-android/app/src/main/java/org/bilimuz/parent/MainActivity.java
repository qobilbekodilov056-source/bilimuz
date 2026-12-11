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
import android.graphics.Color;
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
 private final int ink=0xff1d3341,muted=0xff617683,green=0xff17694f,bg=0xfff2f6f5,line=0xffd8e4df;
 private ParentApi api;
 private LinearLayout root,content;
 private TextView status;
 private JSONObject profile,overview;
 private String childId="",tab="home";
 private boolean busy=false;
 private boolean pushInitialized=false,pushAsked=false;
 private interface Job<T>{T run()throws Exception;}
 @Override public void onCreate(Bundle state){super.onCreate(state);getWindow().setStatusBarColor(green);getWindow().setNavigationBarColor(bg);api=new ParentApi(new SecureSession(this));initPush();shell("BilimUZ Parent");run(()->api.restore(),ok->{if(ok)loadProfile();else login();});}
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
 @Override protected void onResume(){super.onResume();if(profile!=null)syncPush();}
 @Override protected void onDestroy(){worker.shutdownNow();super.onDestroy();}
 private int dp(float x){return Math.round(x*getResources().getDisplayMetrics().density);}
 private GradientDrawable shape(int fill,int radius,boolean border){GradientDrawable d=new GradientDrawable();d.setColor(fill);d.setCornerRadius(dp(radius));if(border)d.setStroke(dp(1),line);return d;}
 private LinearLayout vertical(){LinearLayout v=new LinearLayout(this);v.setOrientation(LinearLayout.VERTICAL);return v;}
 private LinearLayout horizontal(){LinearLayout v=new LinearLayout(this);v.setOrientation(LinearLayout.HORIZONTAL);v.setGravity(Gravity.CENTER_VERTICAL);return v;}
 private void add(LinearLayout parent,View view,int bottom){LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(bottom);parent.addView(view,p);}
 private TextView text(String value,int size,int color,boolean bold){TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(color);if(bold)t.setTypeface(null,Typeface.BOLD);t.setLineSpacing(dp(3),1.03f);return t;}
 private TextView title(String s){return text(s,22,ink,true);}
 private void caption(String s){add(content,text(s,13,muted,false),12);}
 private Button button(String value,boolean primary,Runnable click){Button b=new Button(this);b.setText(value);b.setAllCaps(false);b.setTextColor(primary?Color.WHITE:green);b.setTextSize(14);b.setPadding(dp(10),dp(6),dp(10),dp(6));b.setBackground(shape(primary?green:Color.WHITE,10,!primary));b.setOnClickListener(v->{if(!busy)click.run();});return b;}
 private void shell(String heading){
  root=vertical();root.setBackgroundColor(bg);root.setPadding(dp(16),dp(16),dp(16),dp(10));setContentView(root);
  add(root,text("BILIMUZ   /   PARENT",12,green,true),4);add(root,title(heading),10);
  status=text("",13,muted,false);status.setVisibility(View.GONE);add(root,status,8);
  ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);
  content=vertical();content.setPadding(0,0,0,dp(12));scroll.addView(content,new ScrollView.LayoutParams(-1,-2));
  root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
 }
 private void message(String s,boolean error){if(status!=null){status.setVisibility(s.isEmpty()?View.GONE:View.VISIBLE);status.setText(s);status.setTextColor(error?0xffa12929:muted);}}
 private <T> void run(Job<T> job,Consumer<T> done){
  if(busy)return;busy=true;message("Yuklanmoqda…",false);
  worker.execute(()->{try{T result=job.run();runOnUiThread(()->{if(isFinishing()||isDestroyed())return;busy=false;message("",false);done.accept(result);});}
   catch(Exception e){runOnUiThread(()->{if(isFinishing()||isDestroyed())return;busy=false;if(e instanceof ParentApi.ApiError && ((ParentApi.ApiError)e).status==401 && profile!=null){profile=null;overview=null;childId="";login();message("Sessiya tugagan. Qayta kiring.",true);}else message(e instanceof ParentApi.ApiError?e.getMessage():"Amal bajarilmadi. Internetni tekshirib qayta urining.",true);});}});
 }
 private EditText field(String label,int type){add(content,text(label,13,ink,true),5);EditText e=new EditText(this);e.setInputType(type);e.setSingleLine(true);e.setTextSize(16);e.setTextColor(ink);e.setPadding(dp(12),dp(10),dp(12),dp(10));e.setBackground(shape(Color.WHITE,9,true));add(content,e,13);return e;}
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
    return !(same&&"/parent-verify.html".equals(u.getPath()));
   }
  });
  dialog.setOnDismissListener(d->{web.stopLoading();web.destroy();});
  dialog.show();dialog.getWindow().setLayout(-1,dp(440));web.loadUrl(ParentApi.ORIGIN+"/parent-verify.html");
 }
 private JSONArray array(JSONObject o,String key){JSONArray a=o==null?null:o.optJSONArray(key);return a==null?new JSONArray():a;}
 private String display(JSONObject o,String key){return o==null||o.isNull(key)?"—":o.optString(key,"—");}
 private void loadProfile(){run(()->{try{return api.get("/profile");}catch(ParentApi.ApiError e){if(e.status==401){api.forget();return null;}throw e;}},p->{if(p==null){profile=null;overview=null;childId="";login();return;}profile=p;syncPush();JSONArray children=array(p,"children");boolean found=false;for(int i=0;i<children.length();i++)if(childId.equals(children.optJSONObject(i).optString("id")))found=true;if(!found)childId=children.length()>0?children.optJSONObject(0).optString("id"):"";tab="home";navigate(tab);});}
 private String path(String part){return "/children/"+Uri.encode(childId)+"/"+part;}
 private void navigation(){
  LinearLayout row=horizontal();String[] labels={"Bosh","Vazifalar","Natijalar","To‘lov","Chat","Profil"},ids={"home","tasks","results","tuition","chat","profile"};
  for(int i=0;i<labels.length;i++){final String id=ids[i];Button b=button(labels[i],tab.equals(id),()->navigate(id));b.setTextSize(11);LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(0,dp(48),1);p.setMargins(dp(2),0,dp(2),0);row.addView(b,p);}root.addView(row);
 }
 private void children(){
  JSONArray list=array(profile,"children");if(list.length()==0){caption("Bog‘langan farzand yo‘q.");return;}
  Spinner picker=new Spinner(this);String[] names=new String[list.length()];int selected=0;
  for(int i=0;i<list.length();i++){JSONObject c=list.optJSONObject(i);names[i]=display(c,"name")+" · "+display(c,"group_name");if(childId.equals(c.optString("id")))selected=i;}
  ArrayAdapter<String> adapter=new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,names);picker.setAdapter(adapter);picker.setSelection(selected);add(content,picker,10);
  picker.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener(){public void onNothingSelected(AdapterView<?> a){}public void onItemSelected(AdapterView<?> a,View v,int pos,long id){String next=list.optJSONObject(pos).optString("id");if(!next.equals(childId)&&!busy){childId=next;navigate(tab);}}});
 }
 private void navigate(String where){
  tab=where;shell(where.equals("home")?"Umumiy ko‘rinish":where.equals("tasks")?"Vazifalar":where.equals("results")?"Test natijalari":where.equals("tuition")?"Oylik to‘lovlar":where.equals("chat")?"Chat":"Profil");
  navigation();if(profile==null){login();return;}if(!where.equals("profile"))children();
  if(where.equals("profile")){renderProfile();return;}
  if(childId.isEmpty())return;
  if(where.equals("chat")){renderChatRooms();return;}
  final String target=childId;
  String endpoint=where.equals("home")?"overview":where.equals("tasks")?"assignments":where.equals("results")?"results":"tuition";
  add(content,button("Yangilash",false,()->navigate(where)),10);
  run(()->api.get(path(endpoint)),r->{if(!target.equals(childId)||!where.equals(tab))return;switch(where){case "home":overview=r;renderHome(r);break;case "tasks":renderTasks(r);break;case "results":renderResults(r);break;case "tuition":renderTuition(r);break;default:break;}});
 }
 private void openNotices(){
  shell("Bildirishnomalar");navigation();add(content,button("Chatlar",false,()->navigate("chat")),8);
  run(()->api.get(path("notifications")),r->{JSONArray list=array(r,"items");if(list.length()==0)caption("Hozircha yangi bildirishnoma yo‘q.");
   for(int i=0;i<list.length();i++){JSONObject n=list.optJSONObject(i);LinearLayout c=card(display(n,"title"));detail(c,display(n,"body"));detail(c,date(n.optLong("created_at")));}
  });
 }
 private void renderChatRooms(){
  add(content,button("Bildirishnomalar",false,this::openNotices),8);
  add(content,button("Yangilash",false,()->navigate("chat")),8);
  final String target=childId;
  run(()->api.get(path("chat")),r->{if(!target.equals(childId)||!tab.equals("chat"))return;JSONArray list=array(r,"rooms");
   if(!r.optBoolean("enabled")){caption("Chat vaqtincha ishlamayapti.");return;}
   if(list.length()==0)caption("Hozircha chatga ruxsat berilmagan.");
   for(int i=0;i<list.length();i++){JSONObject item=list.optJSONObject(i);add(content,button(display(item,"title"),false,()->openChatRoom(item)),8);}
  });
 }
 private void openChatRoom(JSONObject room){
  shell(display(room,"title"));navigation();add(content,button("Chatlar",false,()->navigate("chat")),8);
  final String endpoint=path("chat/"+Uri.encode(room.optString("id")));
  add(content,button("Yangilash",false,()->openChatRoom(room)),8);
  run(()->api.get(endpoint),r->{if(!tab.equals("chat"))return;JSONArray list=array(r,"items");
   for(int i=0;i<list.length();i++){JSONObject m=list.optJSONObject(i);LinearLayout c=card(display(m,"senderName")+" · "+display(m,"senderBadge"));detail(c,display(m,"text"));detail(c,date(m.optLong("ts")/1000));}
   if(r.optBoolean("canWrite")){EditText input=field("Xabar",InputType.TYPE_CLASS_TEXT);add(content,button("Yuborish",true,()->{String value=val(input);if(value.isEmpty()||value.length()>1000)return;run(()->api.post(endpoint,ParentApi.obj("text",value)),ok->openChatRoom(room));}),8);}
  });
 }
 private LinearLayout card(String heading){LinearLayout c=vertical();c.setPadding(dp(14),dp(14),dp(14),dp(14));c.setBackground(shape(Color.WHITE,12,true));if(!heading.isEmpty())add(c,text(heading,17,ink,true),9);add(content,c,10);return c;}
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
 private void renderTuition(JSONObject r){JSONArray a=array(r,"items");if(a.length()==0)caption("Oylik to‘lov hali belgilanmagan.");for(int i=0;i<a.length();i++){JSONObject x=a.optJSONObject(i);LinearLayout c=card(display(x,"billing_month"));String state=x.optString("status");String label=x.optBoolean("exempt")?"To‘lovdan ozod":"paid".equals(state)?"To‘langan":"partial".equals(state)?"Qisman to‘langan":"overdue".equals(state)?"Muddati o‘tgan":"To‘lanmagan";add(c,text(label,15,x.optLong("balance_uzs")==0?green:0xffa25e15,true),8);add(c,text(money(x.optLong("balance_uzs")),28,ink,true),3);detail(c,"Qolgan to‘lov");detail(c,"Oylik narx: "+money(x.optLong("amount_uzs")));if(x.optLong("discount_uzs")>0)detail(c,"Yutuq chegirmasi: −"+money(x.optLong("discount_uzs"))+" · "+display(x,"discount_reason"));detail(c,"Yakuniy summa: "+money(x.optLong("total_uzs")));detail(c,"To‘langan: "+money(x.optLong("paid_uzs")));if(x.optBoolean("exempt"))detail(c,display(x,"exemption_reason"));else detail(c,"Muddat: "+display(x,"due_date"));}}
 private void renderProfile(){JSONObject p=profile.optJSONObject("parent");LinearLayout c=card(display(p,"name"));detail(c,"Telefon: "+(p.isNull("phone_number")?"+998 ••••• "+display(p,"phone_last4"):display(p,"phone_number")));JSONArray children=array(profile,"children");for(int i=0;i<children.length();i++)detail(c,display(children.optJSONObject(i),"name"));caption("Sessiya Android Keystore yordamida himoyalangan holda saqlanadi.");add(content,button("Farzand qo‘shish",false,this::login),9);add(content,button("Chiqish",false,()->new AlertDialog.Builder(this).setMessage("Ushbu qurilma sessiyasini bekor qilasizmi?").setPositiveButton("Chiqish",(d,w)->run(()->{api.logout();getSystemService(android.app.NotificationManager.class).cancelAll();return true;},ok->{profile=null;overview=null;childId="";login();})).setNegativeButton("Bekor qilish",null).show()),0);}
}
