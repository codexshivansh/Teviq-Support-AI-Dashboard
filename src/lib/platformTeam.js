import { billingTestAvailable } from "./billingTest";

export const platformTeamPath = "/platform/team";
export const platformInvitationPath = "/platform/team/invitation";

export function platformTeamAvailable() {
  return import.meta.env.MODE === "billing-test" &&
    import.meta.env.VITE_PLATFORM_TEAM_STAGING_ENABLED === "true" && billingTestAvailable();
}

export const qaTrialDelegationPath = "/platform/qa-trial-delegation";

export function qaTrialDelegationAvailable() {
  return import.meta.env.VITE_QA_TRIAL_DELEGATION_STAGING_ENABLED === "true" &&
    platformTeamAvailable() &&
    window.location.origin === "https://teviq-support-ai-dashboard-git-staging-teviq-ai.vercel.app" &&
    import.meta.env.VITE_API_BASE_URL === "https://teviq-support-ai-staging.onrender.com";
}
