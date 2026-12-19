import { createRoot } from "react-dom/client";
import { Playground } from "../../src/pages/Playground.jsx";
import { setAuthTokenGetter } from "../../src/services/api.js";

setAuthTokenGetter(async () => "fixture-playground-admin");
createRoot(document.getElementById("root")).render(<Playground brandId="fixture" workspaceRole="admin" />);
