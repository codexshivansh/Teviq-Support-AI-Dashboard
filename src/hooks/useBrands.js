import { useEffect, useState } from "react";
import { workspaceTeamAvailable } from "../lib/workspaceTeam";
import { api } from "../services/api";

export function useBrands(enabled = true) {
  const [brands, setBrands] = useState([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setError("");
    const teamMode = workspaceTeamAvailable();
    const request = teamMode ? api.listWorkspaceTeam().then(result => ({
      brands: result.workspaces.map(workspace => ({
        id: workspace.brand_id, name: workspace.brand_name, role: workspace.role,
        industry: "Brand workspace", themeColor: "#0f172a"
      }))
    })) : api.getBrands();
    request
      .then((result) => {
        if (active) setBrands(result?.brands || []);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [enabled]);

  return { brands, loading, error };
}
