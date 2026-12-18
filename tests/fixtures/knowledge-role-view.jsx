import { createRoot } from "react-dom/client";
import { KnowledgeBase } from "../../src/pages/KnowledgeBase.jsx";
import { setAuthTokenGetter } from "../../src/services/api.js";

setAuthTokenGetter(async () => "fixture-session");
createRoot(document.getElementById("root")).render(
  <KnowledgeBase brandId="fixture" workspaceRole={new URLSearchParams(location.search).get("role")} />
);
