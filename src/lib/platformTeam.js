import { billingTestAvailable } from "./billingTest";

export const platformTeamPath = "/platform/team";

export function platformTeamAvailable() {
  return import.meta.env.MODE === "billing-test" &&
    import.meta.env.VITE_PLATFORM_TEAM_STAGING_ENABLED === "true" && billingTestAvailable();
}
