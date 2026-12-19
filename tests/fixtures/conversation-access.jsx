import { createRoot } from "react-dom/client";
import { Conversations } from "../../src/pages/Conversations.jsx";
import { setAuthTokenGetter } from "../../src/services/api.js";

setAuthTokenGetter(async () => "fixture-agent-session");
createRoot(document.getElementById("root")).render(<Conversations brandId="fixture" workspaceRole="agent" />);
