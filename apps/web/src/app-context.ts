import { createContext, useContext } from "react";
import type { ConfigurableTeacherFeature } from "../../../packages/shared/teacher-plans";
export const DEFAULT_FLAGS = {
  store_enabled: true,
  games_enabled: true,
  chat_enabled: true,
  tg_bot_username: "",
  library_enabled: true,
  assignments_enabled: true,
  journal_enabled: true,
  parent_enabled: true,
  practice_enabled: true,
  apk_enabled: true,
  parent_apk_enabled: false,
};
export const ConfigContext = createContext<typeof DEFAULT_FLAGS>(DEFAULT_FLAGS);
export const useConfig = () => useContext(ConfigContext);

export type PlanState = {
  plan: { id: string; name: string; max_groups: number; max_students: number; max_questions: number; expires_at?: number; source?: "free" | "subscription" | "trial"; disabled_features?: ConfigurableTeacherFeature[] };
  usage: { groups: number; students: number; questions: number };
  loading: boolean;
};
export const DEFAULT_PLAN_STATE: PlanState = {
  plan: { id: "free", name: "Start (Bepul)", max_groups: 2, max_students: 50, max_questions: 300, expires_at: 0 },
  usage: { groups: 0, students: 0, questions: 0 },
  loading: true,
};
export const PlanContext = createContext<PlanState>(DEFAULT_PLAN_STATE);
export const usePlan = () => useContext(PlanContext);

export const AccountContext = createContext<any>(null);
export const useAccount = () => useContext(AccountContext);
