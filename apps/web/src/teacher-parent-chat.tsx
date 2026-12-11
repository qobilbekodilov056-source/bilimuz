import {useState} from "react";
import {api} from "./api";
import {Busy,ErrorBox,Field,Modal,useData,useToast} from "./ui";
const channels=[["group","Guruh chati"],["announcements","E’lonlar"],["parents","Ota-onalar chati"],["teacher_direct","O‘qituvchi bilan chat"]] as const;
type Mode="hidden"|"read"|"announcements"|"write";
type Rule={channel:string;mode:Mode};
function Editor({path,items,student,onSave}:{path:string;items:Rule[];student:boolean;onSave:()=>void}){
 const [draft,setDraft]=useState<Record<string,string>>(Object.fromEntries(items.map(x=>[x.channel,x.mode])));
 const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);
 const toast=useToast();
 return <form onSubmit={async e=>{e.preventDefault();setBusy(true);setError(null);try{await api(path,{method:"PUT",data:{items:channels.map(([channel])=>({channel,mode:(draft[channel]|| (student?"inherit":"hidden"))==="inherit"?null:draft[channel]||"hidden"}))}});toast("Chat ruxsatlari saqlandi");onSave();}catch(err){setError(err);}finally{setBusy(false);}}}>
 {error!=null&&<ErrorBox error={error}/>}
 {channels.map(([key,label])=><Field key={key} label={label}><select value={draft[key]||(student?"inherit":"hidden")} onChange={e=>setDraft({...draft,[key]:e.target.value})}>{student&&<option value="inherit">Guruh qoidasidan olish</option>}<option value="hidden">Yashirin</option><option value="read">Faqat o‘qish</option><option value="announcements">Faqat e’lonlar</option><option value="write">O‘qish va yozish</option></select></Field>)}
 <small>Ota-onalar faqat ruxsat berilgan chatlarni ko‘radi. E’lonlar kanalida faqat o‘qituvchi yozadi.</small>
 <button className="btn primary" disabled={busy}>Saqlash</button></form>;
}
export function TeacherParentChatDialog({target,student,close}:{target:{id:string;name:string};student:boolean;close:()=>void}){
 const path="/api/v2/teacher/parent-center/"+(student?"students":"groups")+"/"+encodeURIComponent(target.id)+"/chat-permissions";
 const data=useData<{items:Rule[]}>(path);
 return <Modal title={"Ota-ona chat ruxsatlari · "+target.name} close={close}>{data.loading?<Busy/>:data.error?<ErrorBox error={data.error} retry={data.reload}/>:<Editor path={path} items={data.data?.items||[]} student={student} onSave={data.reload}/>}</Modal>;
}
