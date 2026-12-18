import { createRoot } from "react-dom/client";
import App from "../../src/App.jsx";

window.history.replaceState(null, "", "/team/activity");
createRoot(document.getElementById("root")).render(<App />);
