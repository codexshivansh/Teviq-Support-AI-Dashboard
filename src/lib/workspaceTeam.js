import { billingTestAvailable } from "./billingTest";

export const workspaceActivityPath = "/team/activity";
export const workspaceInvitationPath = "/team/invitation";

export function workspaceTeamAvailable() {
  return import.meta.env.MODE === "billing-test" &&
    import.meta.env.VITE_WORKSPACE_TEAM_STAGING_ENABLED === "true" && billingTestAvailable();
}
