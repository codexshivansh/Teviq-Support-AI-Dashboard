import { createRoot } from "react-dom/client";
import { QaTrialDelegation } from "../../src/pages/QaTrialDelegation";
import { setAuthTokenGetter } from "../../src/services/api";

setAuthTokenGetter(async () => "fixture-only-token");
createRoot(document.getElementById("root")).render(<QaTrialDelegation onSignOut={() => {}} />);
