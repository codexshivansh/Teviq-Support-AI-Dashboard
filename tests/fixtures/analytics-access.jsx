import { createRoot } from "react-dom/client";
import { AnalyticsPreview } from "../../src/pages/AnalyticsPreview.jsx";
import { Home } from "../../src/pages/Home.jsx";
import { setAuthTokenGetter } from "../../src/services/api.js";

setAuthTokenGetter(async () => "fixture-session");
const Screen = location.search === "?overview" ? Home : AnalyticsPreview;
createRoot(document.getElementById("root")).render(<Screen brandId="fixture" workspaceRole="manager" />);
