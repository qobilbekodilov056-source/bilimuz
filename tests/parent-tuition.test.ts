import {describe,expect,it} from "vitest";
import {tuitionView,tuitionInput,tashkentDate,validCalendarDate,type TuitionRecord} from "../apps/api/parent-tuition";
const row:TuitionRecord={id:"r",billing_month:"2026-12",due_date:"2026-12-25",amount_uzs:300000,discount_uzs:60000,discount_reason:"Duel reward",paid_uzs:100000,exempt:0,exemption_reason:"",revision:1,created_at:1,updated_at:1};
describe("monthly tuition",()=>{
 it("calculates balance after reward discount and partial payment",()=>expect(tuitionView(row,"2026-12-22")).toMatchObject({total_uzs:240000,balance_uzs:140000,status:"partial",reminder:{stage:"due_soon"}}));
 it("stops reminders for full payment and exemption",()=>{
   expect(tuitionView({...row,paid_uzs:240000},"2026-12-26")).toMatchObject({status:"paid",balance_uzs:0,reminder:null});
   expect(tuitionView({...row,paid_uzs:0,exempt:1,exemption_reason:"Scholarship"},"2026-12-26")).toMatchObject({status:"exempt",total_uzs:0,balance_uzs:0,reminder:null});
 });
 it("uses date milestones and stable notification identifiers",()=>{
   expect(tuitionView(row,"2026-12-21").reminder).toBeNull();
   expect(tuitionView(row,"2026-12-22").reminder?.id).toBe(tuitionView(row,"2026-12-23").reminder?.id);
   expect(tuitionView(row,"2026-12-24").reminder?.stage).toBe("due_tomorrow");
   expect(tuitionView(row,"2026-12-25").reminder?.stage).toBe("due_today");
   expect(tuitionView(row,"2026-12-26").reminder?.stage).toBe("overdue");
   expect(tashkentDate(Date.parse("2026-12-24T19:00:00Z"))).toBe("2026-12-25");
 });
 it("rejects impossible dates, overpayments and exemptions with collected money",()=>{
   expect(validCalendarDate("2026-02-30")).toBe(false);
   const base={due_date:"2026-12-25",amount_uzs:300000,discount_uzs:60000,discount_reason:"Reward",paid_uzs:100000,expected_revision:0};
   expect(tuitionInput.safeParse(base).success).toBe(true);
   expect(tuitionInput.safeParse({...base,paid_uzs:250000}).success).toBe(false);
   expect(tuitionInput.safeParse({...base,exempt:true,exemption_reason:"Grant"}).success).toBe(false);
   expect(tuitionInput.safeParse({...base,paid_uzs:0,exempt:true,exemption_reason:"Grant"}).success).toBe(true);
 });
});
