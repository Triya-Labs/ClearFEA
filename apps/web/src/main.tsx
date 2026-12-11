// SPDX-License-Identifier: AGPL-3.0-or-later
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { capabilities } from "./api/capabilities";
import { App } from "./App";
import { LandingPage } from "./landing/LandingPage";
import { NotFoundPage } from "./layout/NotFoundPage";
import { pageOf } from "./pages";
import { SharedRunPage } from "./share/SharedRunPage";
import "./styles.css";
import { ToastProvider } from "./ui/Toasts";

const root = document.getElementById("root");
if (!root) {
  throw new Error("index.html has no #root element to mount the app into.");
}

const page = pageOf(window.location.pathname);

// What this server offers is read once, as the page starts (SPEC 17.15); whatever follows it reads the same answer.
void capabilities();

createRoot(root).render(
  <StrictMode>
    {page.kind === "landing" && <LandingPage />}
    {/* The projects home, each project's workbench (M14.3) and page (M19.5b), and an example read-only (M19.7b). */}
    {(page.kind === "home" || page.kind === "project" || page.kind === "projectPage" || page.kind === "example") && (
      <ToastProvider>
        <App />
      </ToastProvider>
    )}
    {/* A read-only share link (M8.7) opens the shared run's page instead of the workbench. */}
    {page.kind === "shared" && (
      <ToastProvider>
        <SharedRunPage token={page.token} />
      </ToastProvider>
    )}
    {page.kind === "missing" && <NotFoundPage />}
  </StrictMode>,
);
