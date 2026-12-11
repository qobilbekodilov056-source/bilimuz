import { afterEach, beforeEach, expect, it } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { harness } from "./harness.mjs";
let h,a,b;
const req=(u,path,opts={})=>h.request('/api/v2/'+path,{...u,...opts});
beforeEach(async()=>{h=await harness();a=await h.seedTeacher('A');b=await h.seedTeacher('B');},30000);
afterEach(async()=>{await h?.close();},30000);
async function group(u,name){const r=await req(u,'teacher/groups',{method:'POST',data:{name}});expect(r.status,r.text).toBe(201);return r.data.id;}
async function student(u,name,group_id){const r=await req(u,'teacher/students',{method:'POST',data:{name,group_id}});expect(r.status,r.text).toBe(201);return r.data;}
const headers=s=>({'X-Student-Code':s.student_code});
const meta=(g,status='published')=>({title:'Kompyuter savodxonligi',subject:'IT',topic:'1-dars',author_name:'SysOne',summary:'Nazariya va amaliyot',lesson_date:'2026-12-02',lesson_number:1,audience:'groups',group_ids:[g],status});
async function upload(u,d,contents='%PDF-1.7\nTest PDF fixture'){const f=new FormData();f.set('metadata',JSON.stringify(d));f.set('file',new File([contents],'darslik.pdf',{type:'application/pdf'}));return req(u,'teacher/textbooks',{method:'POST',form:f});}
it('exports selected and all groups as separate worksheets, never other tenant or bearer codes',async()=>{
 const g1=await group(a,'IT / 1'),g2=await group(a,'IT : 1'),foreign=await group(b,'Foreign group');
 const s=await student(a,'=Private Formula',g1);await student(a,'Second Student',g2);await student(a,'Ungrouped Student',null);await student(b,'Foreign Secret',foreign);
 const download=async(query)=>h.mf.dispatchFetch(h.origin+'/api/v2/teacher/roster-export/xlsx?'+query,{headers:{Cookie:a.cookie}});
 const selected=await download('group_id='+g1);expect(selected.status).toBe(200);
 const files=unzipSync(new Uint8Array(await selected.arrayBuffer()));const sheet=strFromU8(files['xl/worksheets/sheet1.xml']);expect(sheet).toContain('=Private Formula');expect(sheet).not.toContain('<f>');expect(sheet).not.toContain(s.student_code);expect(sheet).not.toContain('Second Student');expect(files['xl/worksheets/sheet2.xml']).toBeUndefined();
 const all=await download('scope=all');expect(all.status).toBe(200);const book=unzipSync(new Uint8Array(await all.arrayBuffer()));expect(book['xl/worksheets/sheet3.xml']).toBeDefined();const xml=Object.values(book).map(strFromU8).join(' ');expect(xml).toContain('Second Student');expect(xml).toContain('Ungrouped Student');expect(xml).not.toContain('Foreign Secret');expect(strFromU8(book['xl/workbook.xml'])).toContain('(2)');
 expect((await download('group_id='+foreign)).status).toBe(404);
 expect((await req({},'teacher/roster-export/xlsx?scope=all')).status).toBe(401);
},30000);
it('isolates private PDF list and direct file access, including draft, transfer, archive and revoked code',async()=>{
 const g1=await group(a,'IT one'),g2=await group(a,'IT two'),foreign=await group(b,'Other group');
 const s1=await student(a,'Student One',g1),s2=await student(a,'Student Two',g2),s3=await student(b,'Student Three',foreign);
 expect((await upload(a,meta(foreign))).status).toBe(404);
 expect((await upload(a,meta(g1),'not a PDF')).status).toBe(422);
 const created=await upload(a,meta(g1,'draft'));expect(created.status,created.text).toBe(201);const id=created.data.id;
 const list=async s=>req({},'public/textbooks',{headers:headers(s)});
 const pdf=async s=>req({},`public/textbooks/${id}/pdf`,{headers:headers(s)});
 expect((await list(s1)).data.items).toHaveLength(0);expect((await pdf(s1)).status).toBe(404);
 expect((await req(b,`teacher/textbooks/${id}/pdf`)).status).toBe(404);
 expect((await req(a,`teacher/textbooks/${id}`,{method:'PUT',data:meta(g1)})).status).toBe(200);
 expect((await list(s1)).data.items.map(x=>x.id)).toEqual([id]);expect((await list(s2)).data.items).toHaveLength(0);expect((await list(s3)).data.items).toHaveLength(0);
 expect((await pdf(s1)).status).toBe(200);expect((await pdf(s2)).status).toBe(404);expect((await pdf(s3)).status).toBe(404);
 expect((await req({},`public/textbooks/${id}/pdf`)).status).toBe(401);
 expect((await req({},'media/textbooks/'+a.tid+'/'+id+'.pdf')).status).toBe(404);
 expect((await req({},'library')).data.items.some(x=>x.id===id)).toBe(false);
 await h.db.prepare('UPDATE students SET group_id=? WHERE id=?').bind(g2,s1.id).run();expect((await pdf(s1)).status).toBe(404);
 await h.db.prepare('UPDATE students SET group_id=? WHERE id=?').bind(g1,s1.id).run();
 expect((await req(a,`teacher/textbooks/${id}`,{method:'PUT',data:{...meta(g1),audience:'all',group_ids:[]}})).status).toBe(200);expect((await pdf(s2)).status).toBe(200);expect((await pdf(s3)).status).toBe(404);
 await h.db.prepare("UPDATE students SET status='archived' WHERE id=?").bind(s1.id).run();expect((await pdf(s1)).status).toBe(401);
 expect((await req(a,`teacher/textbooks/${id}`,{method:'DELETE'})).status).toBe(200);expect((await pdf(s2)).status).toBe(404);
},30000);
