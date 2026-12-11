package org.bilimuz.parent;
import org.json.JSONObject;
import java.net.URL;
import java.net.HttpURLConnection;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;

final class ParentApi {
 static final String ORIGIN="https://bilimuz.dpdns.org";
 final SecureSession store;
 private JSONObject session;
 static final class ApiError extends Exception {final int status; ApiError(int code,String msg){super(msg);status=code;}}
 ParentApi(SecureSession s){store=s;}
 boolean restore() throws Exception {session=store.load();return session!=null;}
 void setSession(JSONObject value)throws Exception{store.save(value);session=value;}
 void forget(){session=null;store.clear();}
 static JSONObject obj(Object... kv) throws Exception {JSONObject j=new JSONObject();for(int i=0;i<kv.length;i+=2)j.put(String.valueOf(kv[i]),kv[i+1]);return j;}
 private JSONObject request(String path,JSONObject body,String auth)throws Exception{
  HttpURLConnection conn=(HttpURLConnection)new URL(ORIGIN+"/api/v2/parent-app"+path).openConnection();
  conn.setInstanceFollowRedirects(false);conn.setConnectTimeout(12000);conn.setReadTimeout(15000);
  conn.setRequestProperty("Accept","application/json");conn.setRequestProperty("Origin",ORIGIN);conn.setRequestProperty("X-Requested-With","XMLHttpRequest");
  if(auth!=null)conn.setRequestProperty("Authorization","Bearer "+auth);
  try{
   if(body!=null){conn.setRequestMethod("POST");conn.setDoOutput(true);conn.setRequestProperty("Content-Type","application/json");try(java.io.OutputStream out=conn.getOutputStream()){out.write(body.toString().getBytes(StandardCharsets.UTF_8));}}
   int status=conn.getResponseCode();InputStream stream=status>=200&&status<300?conn.getInputStream():conn.getErrorStream();
   ByteArrayOutputStream out=new ByteArrayOutputStream();
   if(stream!=null)try(InputStream in=stream){byte[] bytes=new byte[8192];int n;while((n=in.read(bytes))!=-1){if(out.size()+n>4*1024*1024)throw new ApiError(502,"Server javobi juda katta");out.write(bytes,0,n);}}
   JSONObject value;try{value=new JSONObject(out.toString("UTF-8"));}catch(Exception e){throw new ApiError(status,"Server javobini o‘qib bo‘lmadi");}
   if(status<200||status>=300)throw new ApiError(status,value.optString("error","So‘rov bajarilmadi"));
   return value;
  }finally{conn.disconnect();}
 }
 void start(JSONObject input,boolean linkExisting)throws Exception{
  if(linkExisting){
   if(session==null)throw new ApiError(401,"Qayta kiring");
   if(session.optLong("expires_at")<System.currentTimeMillis()/1000+45)refresh();
   request("/registration/start",input,session.getString("access_token"));
  }else setSession(request("/registration/start",input,null));
 }
 private void refresh()throws Exception{
  if(session==null)throw new ApiError(401,"Qayta kiring");
  try{setSession(request("/refresh",obj("device_id",session.getString("device_id"),"refresh_token",session.getString("refresh_token")),null));}
  catch(ApiError e){if(e.status==401)forget();throw e;}
 }
 JSONObject get(String path)throws Exception{
  if(session==null)throw new ApiError(401,"Qayta kiring");
  if(session.optLong("expires_at")<System.currentTimeMillis()/1000+45)refresh();
  try{return request(path,null,session.getString("access_token"));}
  catch(ApiError e){if(e.status!=401)throw e;refresh();return request(path,null,session.getString("access_token"));}
 }
 JSONObject post(String path,JSONObject input)throws Exception{
  if(session==null)throw new ApiError(401,"Qayta kiring");
  if(session.optLong("expires_at")<System.currentTimeMillis()/1000+45)refresh();
  return request(path,input,session.getString("access_token"));
 }
 void registerFreshPushToken(String value)throws Exception{
  if(session!=null&&session.optLong("expires_at")>System.currentTimeMillis()/1000+45)request("/devices/push",obj("token",value),session.getString("access_token"));
 }
 void logout()throws Exception{
  if(session!=null)request("/logout",obj("device_id",session.getString("device_id"),"refresh_token",session.getString("refresh_token")),null);
  forget();
 }
}
