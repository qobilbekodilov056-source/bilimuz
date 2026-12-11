// The server catalogue is authoritative; this type is shared by API and UI.
export type TeacherPlanId = "free" | "pro" | "center";
export type TeacherPlan = {
  id: TeacherPlanId;
  name: string;
  price: number;
  max_groups: number;
  max_students: number;
  max_questions: number;
  revision: string;
  disabled_features: ConfigurableTeacherFeature[];
};

// Existing privileges only. Future modules must add explicit server-side checks.
export const TEACHER_FEATURES = {
  store_copy: ["pro", "center"],
  premium_content: ["pro", "center"],
  group_chat: ["pro", "center"],
  telegram_manual: ["pro", "center"],
  telegram_parent: ["center"],
  education_analytics: ["pro", "center"],
  knowledge_map: ["center"],
  individual_homework: ["center"],
  studio_tools: ["pro", "center"], // existing UI gate, not a new API restriction
} as const;
export type TeacherFeature = keyof typeof TEACHER_FEATURES;
// Only existing server-enforced entitlements can be switched off. No new grants,
// no FREE restrictions, and no marketing-only feature is exposed as a switch.
export const CONFIGURABLE_TEACHER_FEATURES = ["store_copy", "premium_content", "group_chat", "telegram_manual", "telegram_parent", "education_analytics", "knowledge_map", "individual_homework"] as const;
export type ConfigurableTeacherFeature = typeof CONFIGURABLE_TEACHER_FEATURES[number];
export const TEACHER_FEATURE_LABELS: Record<ConfigurableTeacherFeature, string> = {
  store_copy: "Umumiy bazadan nusxalash",
  premium_content: "Tarif orqali premium kitoblar va testlar",
  group_chat: "Guruh chati",
  telegram_manual: "Telegram qo‘lda xabarnoma",
  telegram_parent: "Telegram ota-ona xabarnomalari",
  education_analytics: "Kengaytirilgan ta’lim tahlili va CSV",
  knowledge_map: "Bilim xaritasi",
  individual_homework: "Individual uy vazifasi",
};
export function teacherFeatureAllowed(plan: string, feature: TeacherFeature, disabled: readonly ConfigurableTeacherFeature[] = []): boolean {
  if (!(TEACHER_FEATURES[feature] as readonly string[]).includes(plan)) return false;
  if (feature === "studio_tools") return true;
  if (disabled.includes(feature)) return false;
  if (feature === "knowledge_map" || feature === "individual_homework") {
    if (disabled.includes("education_analytics")) return false;
  }
  if (feature === "individual_homework" && disabled.includes("knowledge_map")) return false;
  return true;
}
export function normalizeDisabledFeatures(plan: string, value: unknown): ConfigurableTeacherFeature[] {
  if (!Array.isArray(value)) return [];
  return CONFIGURABLE_TEACHER_FEATURES.filter(feature => value.includes(feature) && teacherFeatureAllowed(plan, feature));
}
