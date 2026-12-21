import { createRoot } from "react-dom/client";
import { Billing } from "../../src/pages/Billing.jsx";
import { Home } from "../../src/pages/Home.jsx";
import { setAuthTokenGetter } from "../../src/services/api.js";
import "../../src/styles.css";

setAuthTokenGetter(async () => "fixture-billing-owner");
const query = new URLSearchParams(location.search);
createRoot(document.getElementById("root")).render(query.get("view") === "overview"
  ? <Home brandId="fixture" workspaceRole={query.get("role") ?? "owner"} />
  : <Billing brandId="fixture" />);
