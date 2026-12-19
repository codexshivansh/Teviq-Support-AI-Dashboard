import "../../src/styles.css";

import { createRoot } from "react-dom/client";
import { PlatformTeam } from "../../src/pages/PlatformTeam";
import { setAuthTokenGetter } from "../../src/services/api";

setAuthTokenGetter(() => "qa-browser-token");
createRoot(document.getElementById("root")).render(<PlatformTeam currentUserId="user_fixtureCurrentOwner" />);
