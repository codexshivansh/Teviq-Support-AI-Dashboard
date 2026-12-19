import { useEffect, useState } from "react";
import { workspaceTeamAvailable } from "../lib/workspaceTeam";
import { api } from "../services/api";

export function useBrands(enabled = true, { refreshMembership = false, accountId } = {}) {
  const [brands, setBrands] = useState([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState("");
  const [loadedAccountId, setLoadedAccountId] = useState(null);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }

    const teamMode = workspaceTeamAvailable();
    let pending;
    let deadline;

    function finish(controller) {
      if (pending !== controller) return false;
      window.clearTimeout(deadline);
      pending = null;
      setLoadedAccountId(accountId);
      setLoading(false);
      return true;
    }

    async function load() {
      if (pending) return;
      const controller = new AbortController();
      pending = controller;
      if (teamMode) {
        deadline = window.setTimeout(() => {
          if (!finish(controller)) return;
          controller.abort();
          setBrands([]);
          setError("Workspace access could not be verified. Refresh to try again.");
        }, 10000);
      }

      try {
        const result = teamMode ? await api.listWorkspaceTeam(controller.signal) : await api.getBrands();
        if (controller.signal.aborted) return;
        const next = teamMode ? result.workspaces.map(workspace => ({
          id: workspace.brand_id, name: workspace.brand_name, role: workspace.role,
          industry: "Brand workspace", themeColor: "#0f172a"
        })) : result?.brands || [];
        setBrands(next);
        setError("");
      } catch (err) {
        if (!controller.signal.aborted) {
          if (teamMode) setBrands([]);
          setError(err?.message || "Workspace directory could not be loaded.");
        }
      } finally {
        if (!controller.signal.aborted) finish(controller);
      }
    }

    setLoading(true);
    setError("");
    void load();
    function refreshVisible() {
      if (document.visibilityState === "visible") void load();
    }
    const watching = teamMode && refreshMembership;
    const timer = watching ? window.setInterval(refreshVisible, 30000) : null;
    if (watching) document.addEventListener("visibilitychange", refreshVisible);

    return () => {
      window.clearTimeout(deadline);
      pending?.abort();
      if (watching) {
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", refreshVisible);
      }
    };
  }, [enabled, refreshMembership, accountId]);

  const awaitingAccount = Boolean(enabled && accountId && accountId !== loadedAccountId);
  return {
    brands: awaitingAccount ? [] : brands,
    loading: loading || awaitingAccount,
    error: awaitingAccount ? "" : error
  };
}
