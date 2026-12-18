import { createRoot } from "react-dom/client";
import { WorkspaceTeamPanel } from "../../src/components/WorkspaceTeamPanel.jsx";
import { setAuthTokenGetter } from "../../src/services/api.js";

setAuthTokenGetter(async () => "test-session");
createRoot(document.getElementById("root")).render(<WorkspaceTeamPanel brandId="fixture" />);
