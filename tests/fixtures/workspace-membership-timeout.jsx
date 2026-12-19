import { createRoot } from "react-dom/client";
import { useBrands } from "../../src/hooks/useBrands";
import { setAuthTokenGetter } from "../../src/services/api";

setAuthTokenGetter(async () => "fixture-owner-session");

function WorkspaceMembership() {
  const { brands, error, loading } = useBrands(true, {
    refreshMembership: true,
    accountId: "fixture-account"
  });
  return (
    <main>
      {loading && <p>Verifying workspace access</p>}
      {error && <p role="alert">{error}</p>}
      {brands.map(brand => <p key={brand.id}>{brand.name} / {brand.role}</p>)}
    </main>
  );
}

createRoot(document.getElementById("root")).render(<WorkspaceMembership />);
