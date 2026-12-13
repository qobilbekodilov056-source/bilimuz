// All callers use the same ranking formula. Homework earns completion XP once,
// plus up to 30 XP for a teacher's actual grade; merely assigning work earns nothing.
export function studentXp(avg: number, taken: number, attendance: number, homework: number, gradeBonus: number, practiceBonus = 0, manualXp = 0): number {
  return Math.max(0, Math.round(avg * 5 + attendance * 2 + homework * 30 + taken * 10 + gradeBonus + practiceBonus + manualXp));
}
export const homeworkGradeBonus = `COALESCE(SUM(CASE WHEN s.status='graded' AND s.score IS NOT NULL AND a.max_score>0 THEN 30.0*MIN(1.0,MAX(0.0,s.score*1.0/a.max_score)) ELSE 0 END),0)`;
