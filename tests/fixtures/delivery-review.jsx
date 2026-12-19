import { createRoot } from "react-dom/client";
import { ChannelReviewQueue } from "../../src/components/ChannelReviewQueue.jsx";
import { setAuthTokenGetter } from "../../src/services/api.js";

setAuthTokenGetter(async () => "fixture-manager");
createRoot(document.getElementById("root")).render(<ChannelReviewQueue brandId="fixture" teamMode />);
