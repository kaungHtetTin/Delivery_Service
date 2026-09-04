import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import DeliveryApp from "./DeliveryApp";
import "./styles.css";

const root = document.getElementById("root");
const appBasePath = root.dataset.appBaseUrl || "/";
const appBaseUrl = new URL(`${appBasePath.replace(/\/$/, "")}/`, window.location.origin).toString();

createRoot(root).render(
  <StrictMode>
    <DeliveryApp
      appBaseUrl={appBaseUrl}
      apiBaseUrl={root.dataset.apiBaseUrl}
      initialLocale={root.dataset.locale}
      initialPortal={root.dataset.portal}
    />
  </StrictMode>,
);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    const serviceWorkerUrl = root.dataset.serviceWorkerUrl || `${appBasePath.replace(/\/$/, "")}/service-worker.js`;
    const serviceWorkerScope = `${appBasePath.replace(/\/$/, "")}/`;

    navigator.serviceWorker.register(serviceWorkerUrl, { scope: serviceWorkerScope })
      .then((registration) => {
        console.info("[pwa] service_worker_registered", { scope: registration.scope });
      })
      .catch((error) => {
        console.warn("[pwa] service_worker_failed", { message: error.message });
      });
  });
}
