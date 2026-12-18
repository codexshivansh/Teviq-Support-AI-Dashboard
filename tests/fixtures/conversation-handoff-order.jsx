import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ConversationHandoffControl } from "../../src/components/ConversationHandoffControl.jsx";
import { setAuthTokenGetter } from "../../src/services/api.js";

setAuthTokenGetter(async () => "fixture-session");

function Fixture() {
  const [revision, setRevision] = useState(0);
  return <>
    <button onClick={() => setRevision(value => value + 1)}>Load conversation status</button>
    <ConversationHandoffControl brandId="fixture" channel="widget" customerId="customer" refreshKey={revision} />
  </>;
}

createRoot(document.getElementById("root")).render(<Fixture />);
