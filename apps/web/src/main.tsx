// SPDX-License-Identifier: AGPL-3.0-or-later
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { capabilities } from "./api/capabilities";
import { App } from "./App";
import { LandingPage } from "./landing/LandingPage";
import { turnOffBrowserMenu } from "./layout/browserMenu";
import { ErrorScreen } from "./layout/ErrorScreen";
import { NotFoundPage } from "./layout/NotFoundPage";
import { pageFile } from "./layout/pageFile";
import { drawnByApp, pageOf } from "./pages";
import { SharedRunPage } from "./share/SharedRunPage";
import "./styles.css";
import { keepPageOnDrop } from "./ui/FileDrop";
import { ToastProvider } from "./ui/Toasts";

// The documentation's text and pictures are read by who opens it, and by nobody else (M24.29).
const DocsPage = lazy(async () => ({ default: (await pageFile("docs", () => import("./docs/DocsPage"))).DocsPage }));

const root = document.getElementById("root");
if (!root) {
  throw new Error("index.html has no #root element to mount the app into.");
}

const page = pageOf(window.location.pathname);

// A right click opens the tree's own menu and the model's, and nothing anywhere else (M22.18).
turnOffBrowserMenu(window);

// A file dropped where no page takes it does not open in ClearFEA's place (M22.24).
keepPageOnDrop(window);

// What this server offers is read once, as the page starts (SPEC 17.15); whatever follows it reads the same answer.
void capabilities();

createRoot(root).render(
  <StrictMode>
    {/* A fault in drawing any page shows the error screen in its place, never an empty page (M22.25). */}
    <ErrorScreen>
      {page.kind === "landing" && <LandingPage />}
      {/* The projects home, each project's workbench (M14.3) and page (M19.5b), an example read-only (M19.7b), a verification case's page (M21.6) and the pages over them (M22.25). */}
      {drawnByApp(page) && (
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
      {/* The documentation asks the server for nothing, so it needs no session (M24.29). */}
      {page.kind === "docs" && (
        <Suspense fallback={null}>
          <DocsPage />
        </Suspense>
      )}
      {page.kind === "missing" && <NotFoundPage />}
    </ErrorScreen>
  </StrictMode>,
);
