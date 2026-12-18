import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Layout } from "../../src/components/Layout";
import { ThemeProvider } from "../../src/theme/ThemeContext";
import "../../src/styles.css";

const memberships = [
  { id: "owner-qa", name: "Owner workspace", role: "owner", themeColor: "#0f172a" },
  { id: "agent-qa", name: "Agent workspace", role: "agent", themeColor: "#0f172a" }
];

function Fixture() {
  const [brand, setBrand] = useState("owner-qa");
  const [page, setPage] = useState("home");
  return <ThemeProvider>
    <Layout key={brand} brandId={brand} activePage={page} onNavigate={setPage}
      workspaceMemberships={memberships} onBrandChange={setBrand}
      canManageBilling={brand === "owner-qa"} canManageSettings={brand === "owner-qa"}>
      <h1>{page === "team-activity" ? "Activity destination" : "Dashboard destination"}</h1>
    </Layout>
  </ThemeProvider>;
}

createRoot(document.getElementById("root")).render(<Fixture />);
