import {useEffect,useRef,useState,type ReactNode} from "react";
import {Camera,Trash2,UserRound} from "lucide-react";
import {api} from "./api";
import {ErrorBox,Modal,useToast} from "./ui";

const MAX=220*1024;
export async function compressProfilePhoto(file:File):Promise<File>{
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>20*1024*1024)throw new Error("JPG, PNG yoki WebP rasm tanlang (20 MB gacha).");
  const url=URL.createObjectURL(file);
  try{
    const image=new Image();
    image.src=url;await image.decode();
    if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>50000000)throw new Error("Rasm o‘lchami juda katta.");
    for(const max of [768,640,512,384]){
      const scale=Math.min(1,max/Math.max(image.naturalWidth,image.naturalHeight));
      const canvas=document.createElement("canvas");
      canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      const ctx=canvas.getContext("2d",{alpha:false});
      if(!ctx)throw new Error("Rasmni qayta ishlash imkoni yo‘q.");
      ctx.fillStyle="#ffffff";ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/webp",0.94));
      if(!blob||blob.type!=="image/webp")throw new Error("Brauzeringiz WebP formatini qo‘llamaydi.");
      if(blob.size<=MAX)return new File([blob],"profile.webp",{type:"image/webp"});
    }
    throw new Error("Rasmni yetarlicha siqib bo‘lmadi. Boshqa rasm tanlang.");
  }finally{URL.revokeObjectURL(url);}
}
export function StudentProfileAvatar({studentId,version,large=false,fallback}:{studentId:string;version:string|null;large?:boolean;fallback?:ReactNode}){
  const [failed,setFailed]=useState("");
  const src=version?"/api/v2/student-cabinet/photo/"+encodeURIComponent(studentId)+"?v="+encodeURIComponent(version):"";
  return <span className={"student-avatar"+(large?" student-avatar-lg":"")}>{src&&failed!==src?<img src={src} alt="Profil rasmi" onError={()=>setFailed(src)}/>:fallback??<UserRound size={large?24:18}/>}</span>;
}
export function StudentPhotoDialog({studentId,version,shared=false,close,onChange}:{studentId:string;version:string|null;shared?:boolean;close:()=>void;onChange:(v:string|null,shared:boolean)=>void}){
  const [share,setShare]=useState(shared);
  const [file,setFile]=useState<File|null>(null),[preview,setPreview]=useState(""),[original,setOriginal]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);
  const live=useRef(true),toast=useToast();
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  useEffect(()=>{
    if(!file){setPreview("");return;}
    const url=URL.createObjectURL(file);setPreview(url);return()=>URL.revokeObjectURL(url);
  },[file]);
  const path="/api/v2/student-cabinet/photo/"+encodeURIComponent(studentId);
  async function select(input:File){
    setBusy(true);setError(null);setFile(null);
    try{const compressed=await compressProfilePhoto(input);if(live.current){setOriginal(input.size);setFile(compressed);}}
    catch(e){if(live.current)setError(e);}finally{if(live.current)setBusy(false);}
  }
  async function save(remove=false){
    setBusy(true);setError(null);
    try{
      const form=new FormData();if(file)form.append("photo",file);form.append("share_group",share?"1":"0");
      const r=await api<{version:string|null;shared?:boolean}>(path,remove?{method:"DELETE"}:file?{method:"POST",form}:{method:"PUT",data:{share_group:share}});
      if(live.current){onChange(r.version,!!r.shared);toast(remove?"Profil rasmi o‘chirildi":"Profil rasmi saqlandi");close();}
    }catch(e){if(live.current)setError(e);}finally{if(live.current)setBusy(false);}
  }
  return <Modal title="Profil rasmi" close={()=>{if(!busy)close();}} className="student-photo-modal">
    <div className="student-photo-editor">
      <div className="student-photo-preview">{preview?<img src={preview} alt="Siqilgan rasm ko‘rinishi"/>:<StudentProfileAvatar studentId={studentId} version={version} large/>}</div>
      <p className="muted">Rasm shaxsiy kabinetingizda ko‘rinadi. JPG, PNG va WebP; proporsiya saqlanadi, asl fayl yuborilmaydi.</p>
      <label className="student-photo-picker"><Camera size={17}/> Rasm tanlash<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void select(f);}}/></label>
      <label style={{display:"flex",gap:8,alignItems:"center",textAlign:"left"}}><input type="checkbox" checked={share} disabled={busy} onChange={e=>setShare(e.target.checked)}/> Rasmni faqat o‘z guruhim reytingida ko‘rsatish</label>
      {file&&<small className="muted">Asl: {Math.ceil(original/1024)} KB · Siqilgan: {Math.ceil(file.size/1024)} KB</small>}
      {error!=null&&<ErrorBox error={error}/>}
      <div className="student-photo-actions">
        {version&&<button type="button" className="btn secondary" disabled={busy} onClick={()=>void save(true)}><Trash2 size={15}/> O‘chirish</button>}
        <button type="button" className="btn primary" disabled={busy||(!file&&(!version||share===shared))} onClick={()=>void save()}>{busy?"Ishlanmoqda…":"Rasmni saqlash"}</button>
      </div>
    </div>
  </Modal>;
}
