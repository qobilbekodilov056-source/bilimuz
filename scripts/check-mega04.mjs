import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import assert from "node:assert/strict";
const root = resolve("dist/client");
const manifest = JSON.parse(readFileSync(resolve(root,".vite/manifest.json"),"utf8"));
const entries = Object.keys(manifest).filter(key=>manifest[key].isEntry);
assert(entries.length>0,"Missing Vite entry");
const seen=new Set(), js=new Set(), css=new Set();
function visit(key) {
  if(seen.has(key)) return;
  seen.add(key);
  const m=manifest[key];
  assert(m,`Manifest entry missing: ${key}`);
  if(m.file.endsWith(".js")) js.add(m.file);
  for(const f of m.css || []) css.add(f);
  for(const i of m.imports || []) visit(i);
}
for(const key of entries) visit(key);
for(const module of ["pages-teacher","pages-exam","pages-library","pages-owner","pages-chat","pages-student-hub","pages-assignments","pages-auth","pages-games","pages-learner","pages-parent","pages-pricing"]) {
  const keys=Object.keys(manifest).filter(key=>key.endsWith(`/${module}.tsx`) || key===`${module}.tsx`);
  assert(keys.length===1,`Missing lazy module: ${module}`);
  assert(!seen.has(keys[0]),`Unexpected eager module: ${module}`);
}
function size(files) {
  let raw=0,gzip=0;
  for(const file of files) {const data=readFileSync(resolve(root,file));raw+=data.length;gzip+=gzipSync(data).length;}
  return {raw,gzip};
}
const j=size(js),c=size(css);
console.log(JSON.stringify({initial_js_bytes:j.raw,initial_js_gzip_bytes:j.gzip,initial_css_bytes:c.raw,initial_css_gzip_bytes:c.gzip,initial_js_files:[...js],baseline_main_js_bytes:718780,baseline_main_js_gzip_bytes:210220},null,2));
assert(j.raw < 718780,"Initial JS exceeds the previous main bundle alone");
assert(j.gzip < 210220,"Initial compressed JS exceeds the previous main bundle alone");
if(j.raw>300000 || j.gzip>100000) console.log("NOTE: Initial JS is improved, but the stretch budget (300 KB / 100 KB gzip) is not yet reached.");
console.log("MEGA04 LAZY ROUTES / INITIAL BUNDLE: PASS");
