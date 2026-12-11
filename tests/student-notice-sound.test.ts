import { describe, expect, it } from "vitest";
import { noticeBatch } from "../apps/web/src/student-notice-sound";
const item=(id:string)=>({id,ts:100});
describe("student notice signal deduplication",()=>{
  it("does not signal old notifications on first load",()=>expect(noticeBatch(null,[item("old")])).toEqual({fresh:false,seen:["old"]}));
  it("signals a new batch only once",()=>{
    const a=noticeBatch(["old"],[item("new"),item("old")]);expect(a.fresh).toBe(true);
    expect(noticeBatch(a.seen,[item("new"),item("old")]).fresh).toBe(false);
  });
  it("retains known IDs when rolling lists temporarily omit them",()=>{
    const a=noticeBatch(["a","b"],[item("b")]);expect(a.fresh).toBe(false);
    expect(noticeBatch(a.seen,[item("a"),item("b")]).fresh).toBe(false);
  });
});
