import React from "react";
import { createRoot } from "react-dom/client";
import { WorkspaceOwnershipTransfers } from "../../src/components/WorkspaceOwnershipTransfers";
import { setAuthTokenGetter } from "../../src/services/api";

setAuthTokenGetter(async () => "qa-browser-token");

const ownerView = new URLSearchParams(location.search).get("view") === "owner";
const members = [
  { userId: "recipient", displayName: "QA teammate", status: "active" },
  { userId: "suspended", displayName: "Suspended teammate", status: "suspended" }
];
createRoot(document.getElementById("root")).render(
  <WorkspaceOwnershipTransfers brandId={ownerView ? "qa-workspace" : undefined} members={members} />
);
