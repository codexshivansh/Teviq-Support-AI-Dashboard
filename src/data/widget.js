const billingPreview = import.meta.env.MODE === "billing-test";
export const WIDGET_URL = billingPreview ? import.meta.env.VITE_WIDGET_URL : "https://www.teviq.in/widget-v1.4.0.js";
export const WIDGET_API_URL = billingPreview
  ? import.meta.env.VITE_API_BASE_URL : "https://teviq-support-ai-backend.onrender.com";
export const DEFAULT_APPEARANCE = {
  backgroundColor: "#fffefa", textColor: "#211f1c", mutedColor: "#77736d",
  headerColor: "#fffefa", borderColor: "#e8e5df", botBubbleColor: "#f5f3ef",
  headerTitle: "Teviq AI Assistant", statusText: "Available now", logoUrl: "",
  font: "serif", position: "bottom-right", radius: 26, width: 420, height: 660,
  allowResize: true, showBranding: true
};
export const DEFAULT_WELCOME_MESSAGE = "Ask me about our products, services, pricing, or anything else you’re curious about.";
export const DEFAULT_QUICK_ACTIONS = [
  "Explore products or services",
  "Pricing and plans",
  "Shipping and delivery",
  "Talk to support"
];
