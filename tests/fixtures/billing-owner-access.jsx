import { createRoot } from "react-dom/client";
import { Billing } from "../../src/pages/Billing.jsx";
import { setAuthTokenGetter } from "../../src/services/api.js";
import "../../src/styles.css";

setAuthTokenGetter(async () => "fixture-billing-owner");
createRoot(document.getElementById("root")).render(<Billing brandId="fixture" />);
