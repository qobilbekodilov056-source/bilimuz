import type {Ctx} from "./types";
import {b64,unb64,fail,first,id,now,rate,stmt} from "./core";
export const PHOTO_MAX_BYTES=220*1024;
export const PHOTO_MAX_DIMENSION=768;

// Accept a single static VP8/VP8L image. Reject extra metadata, animation and malformed containers.
export function webpDimensions(bytes:Uint8Array):{width:number;height:number}|null{
  if(bytes.length<25||bytes.length>PHOTO_MAX_BYTES)return null;
  const tag=(at:number)=>String.fromCharCode(...bytes.slice(at,at+4));
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(tag(0)!=="RIFF"||tag(8)!=="WEBP"||v.getUint32(4,true)!==bytes.length-8)return null;
  const chunk=tag(12),size=v.getUint32(16,true);
  if(size<5||20+size+(size%2)!==bytes.length)return null;
  let width=0,height=0;
  if(chunk==="VP8 "){
    if(size<10||bytes[20]&1||bytes[23]!==0x9d||bytes[24]!==0x01||bytes[25]!==0x2a)return null;
    width=v.getUint16(26,true)&0x3fff;height=v.getUint16(28,true)&0x3fff;
  }else if(chunk==="VP8L"){
    if(bytes[20]!==0x2f||bytes[24]&0xe0)return null;
    const bits=v.getUint32(21,true);
    width=(bits&0x3fff)+1;height=((bits>>>14)&0x3fff)+1;
  }else return null;
  return width>=1&&height>=1&&width<=PHOTO_MAX_DIMENSION&&height<=PHOTO_MAX_DIMENSION?{width,height}:null;
}

// Chromium's opaque sRGB canvas encoder may wrap a single frame in VP8X + ICCP.
// Strip the color profile/container extension without recompressing the image.
// Reject animation, alpha extension, EXIF/XMP, unknown chunks and inconsistent sizes.
export function normalizeProfileWebp(bytes:Uint8Array):Uint8Array|null{
  if(webpDimensions(bytes))return bytes;
  if(bytes.length<38||bytes.length>PHOTO_MAX_BYTES)return null;
  const tag=(at:number)=>String.fromCharCode(...bytes.slice(at,at+4));
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(tag(0)!=="RIFF"||tag(8)!=="WEBP"||v.getUint32(4,true)!==bytes.length-8||
     tag(12)!=="VP8X"||v.getUint32(16,true)!==10||bytes[20]!==0x20||
     bytes[21]!==0||bytes[22]!==0||bytes[23]!==0)return null;
  const width=1+bytes[24]+(bytes[25]<<8)+(bytes[26]<<16);
  const height=1+bytes[27]+(bytes[28]<<8)+(bytes[29]<<16);
  if(width>PHOTO_MAX_DIMENSION||height>PHOTO_MAX_DIMENSION||tag(30)!=="ICCP")return null;
  const profileSize=v.getUint32(34,true);
  const start=38+profileSize+(profileSize%2);
  if(profileSize===0||start+8>bytes.length||
     (tag(start)!=="VP8 "&&tag(start)!=="VP8L"))return null;
  const payloadSize=v.getUint32(start+4,true);
  if(start+8+payloadSize+(payloadSize%2)!==bytes.length)return null;
  const clean=new Uint8Array(12+bytes.length-start);
  clean.set(bytes.subarray(0,12));
  clean.set(bytes.subarray(start),12);
  new DataView(clean.buffer).setUint32(4,clean.length-8,true);
  const dimensions=webpDimensions(clean);
  return dimensions&&dimensions.width===width&&dimensions.height===height?clean:null;
}
type Student={id:string;tenant_id:string};
export async function photoVersion(c:Ctx,st:Student){
  const row=await first(c.env.DB,"SELECT version FROM student_profile_photos WHERE tenant_id=? AND student_id=?",st.tenant_id,st.id);
  return row?String(row.version):null;
}
export async function readPhoto(c:Ctx,st:Student){
  await rate(c,"student-photo-read",60,60,st.id);
  const r=await first(c.env.DB,"SELECT image_b64 FROM student_profile_photos WHERE tenant_id=? AND student_id=?",st.tenant_id,st.id);
  if(!r)fail("Profil rasmi topilmadi",404);
  c.header("Content-Type","image/webp");
  c.header("Cache-Control","private, no-store");
  c.header("Cross-Origin-Resource-Policy","same-origin");
  return c.body(new Uint8Array(unb64(r.image_b64)));
}
export async function uploadPhoto(c:Ctx,st:Student){
  await rate(c,"student-photo-write",6,600,st.id);
  const form=await c.req.formData().catch(()=>null);
  const file=form?.get("photo");
  if(!(file instanceof File)||file.type!=="image/webp")fail("Siqilgan WebP rasm yuklang",422);
  if(file.size>PHOTO_MAX_BYTES)fail("Rasm hajmi katta",413);
  const bytes=normalizeProfileWebp(new Uint8Array(await file.arrayBuffer()));
  if(!bytes)fail("Rasm formati yoki o‘lchami noto‘g‘ri",422);
  const size=webpDimensions(bytes);
  if(!size)fail("Rasm formati yoki o‘lchami noto‘g‘ri",422);
  const version=id(),shared=form?.get("share_group")==="1"?1:0;
  await stmt(c.env.DB,"INSERT INTO student_profile_photos(tenant_id,student_id,image_b64,width,height,version,updated_at,share_group) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,student_id) DO UPDATE SET image_b64=excluded.image_b64,width=excluded.width,height=excluded.height,version=excluded.version,updated_at=excluded.updated_at,share_group=excluded.share_group",st.tenant_id,st.id,b64(bytes),size.width,size.height,version,now(),shared).run();
  return c.json({version,width:size.width,height:size.height,bytes:bytes.length,shared:!!shared});
}
export async function deletePhoto(c:Ctx,st:Student){
  await rate(c,"student-photo-write",6,600,st.id);
  await stmt(c.env.DB,"DELETE FROM student_profile_photos WHERE tenant_id=? AND student_id=?",st.tenant_id,st.id).run();
  return c.json({version:null});
}
