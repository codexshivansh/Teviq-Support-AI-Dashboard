import React from "react";
import { createRoot } from "react-dom/client";
import { PlatformTrials } from "../../src/components/PlatformTrials";
import { api } from "../../src/services/api";
import "../../src/styles.css";

const now = Date.now();
const scenario = new URLSearchParams(location.search).get("scenario");
const row = {
  brandId: "qa-trial", name: "Scoped trial workspace", state: "active", tokenCap: 500000,
  costCapMicrorupees: 30000000, usedTokens: 5100, heldTokens: 1000,
  estimatedCostMicrorupees: 6000000, heldCostMicrorupees: 1000000,
  expiresAt: new Date(now + 3600000).toISOString(), scopeExpiresAt: new Date(now + 120000).toISOString()
};
const workspaces = [row, { brandId: "qa-pilot", name: "Reviewed pilot workspace" }]
  .map(item => ({ ...item, expiresAt: row.scopeExpiresAt }));
const calls = [];
window.trialRequests = calls;
api.platformTrials = async () => {
  if (scenario === "disabled") throw Object.assign(new Error(), { status: 404 });
  return { items: Date.parse(row.scopeExpiresAt) > Date.now() ? [{ ...row }] : [], next: null };
};
api.updatePlatformTrial = async (brandId, values) => {
  calls.push({ brandId, values });
  if (values.action === "adjust_caps") {
    row.tokenCap = values.tokenCap;
    row.costCapMicrorupees = values.costCapMicrorupees;
  } else row.state = "suspended";
  return { status: "updated" };
};
api.grantPlatformTrialPilot = async (brandId, values) => {
  calls.push({ brandId, values });
  if (calls.length === 1) throw Object.assign(new Error(), { status: 503 });
  return { status: "already_granted" };
};

createRoot(document.getElementById("root")).render(<PlatformTrials workspaces={workspaces} />);
