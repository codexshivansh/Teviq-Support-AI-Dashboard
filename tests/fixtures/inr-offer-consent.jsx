import React from 'react';
import { createRoot } from 'react-dom/client';
import { RegionalMandateConsent } from '../../src/components/RegionalMandateConsent';
import { api } from '../../src/services/api';
api.regionalMandateConsent = async () => ({ terms: window.offerTerms, accepted: false, checkoutAvailable: false });
api.acceptRegionalMandateConsent = async (brand, terms) => {
  window.acceptedOffer = terms;
  return { status: 'accepted', checkoutAvailable: false, setupAvailable: false };
};
createRoot(document.getElementById('root')).render(<RegionalMandateConsent brandId="teviq-billing-qa-7c1dd417ec11" onOwnerAccessDenied={() => { throw Error('Unexpected owner denial'); }} />);
