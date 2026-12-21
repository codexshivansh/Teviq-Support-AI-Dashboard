import { OnboardingWizard } from "../components/OnboardingWizard";

export function Onboarding({ metadata, onComplete, onNavigate, refreshUser, showRegionalPricingPreview }) {
  return (
    <OnboardingWizard
      metadata={metadata}
      onComplete={onComplete}
      onNavigate={onNavigate}
      refreshUser={refreshUser}
      showRegionalPricingPreview={showRegionalPricingPreview}
    />
  );
}
