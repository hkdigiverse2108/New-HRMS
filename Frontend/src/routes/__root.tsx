import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { ThemeProvider } from "../components/ThemeProvider";
import { AuthProvider } from "../components/auth/AuthContext";
import { AiAssistantWidget } from "../components/common/AiAssistantWidget";

function NotFoundComponent() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error("Root ErrorComponent caught:", error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  const handleResetState = () => {
    if (typeof window !== "undefined") {
      try {
        router.invalidate();
      } catch (e) {}
      reset();
      window.location.reload();
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="max-w-lg text-center space-y-4 bg-card p-8 rounded-3xl border border-border/60 shadow-xl">
        <h1 className="text-2xl font-black tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or resetting state.
        </p>
        {error?.message && (
          <div className="text-left text-xs font-mono text-destructive bg-destructive/10 p-3 rounded-xl border border-destructive/20 max-h-32 overflow-y-auto break-words">
            {error.message}
          </div>
        )}
        <div className="pt-2 flex flex-wrap justify-center gap-3">
          <button
            onClick={handleResetState}
            className="inline-flex items-center justify-center rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground shadow-md transition-all hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-xl border border-border bg-background px-5 py-2.5 text-sm font-bold text-foreground transition-all hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
head: () => ({
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
        { title: "HRMS" },
        { name: "description", content: "HK DigiVerse HRMS" },
        { name: "theme-color", content: "#2563eb" },
        { name: "mobile-web-app-capable", content: "yes" },
        { name: "apple-mobile-web-app-capable", content: "yes" },
        { name: "apple-mobile-web-app-status-bar-style", content: "default" },
        { name: "apple-mobile-web-app-title", content: "HRMS" },
      ],
      links: [
        {
          rel: "stylesheet",
          href: appCss,
        },
        // Tab icon is rendered in RootShell from the favicon saved in Admin Settings
        { rel: "manifest", href: "/manifest.json" },
      ],
      scripts: [
        {
          src: "/env-config.js",
        },
        {
          // Register service worker
          inner: `
            if ('serviceWorker' in navigator) {
              const registerSW = () => {
                navigator.serviceWorker.register('/sw.js', { scope: '/' })
                  .then(reg => console.log('[SW] Registered:', reg.scope))
                  .catch(err => console.error('[SW] Registration failed:', err));
              };
              if (document.readyState === 'complete' || document.readyState === 'interactive') {
                registerSW();
              } else {
                window.addEventListener('load', registerSW);
              }
            }
          `,
        },
      ],
    }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script src="/env-config.js" />
        {/* Empty "data:," stops the browser from falling back to /favicon.ico */}
        <link id="app-favicon" rel="icon" href="data:," suppressHydrationWarning />
        <link id="app-apple-touch-icon" rel="apple-touch-icon" href="data:," suppressHydrationWarning />
        <script
          // Runs before first paint so a refresh shows the saved favicon straight away
          dangerouslySetInnerHTML={{
            __html: `try{var f=localStorage.getItem("app-theme-favicon");if(f){document.getElementById("app-favicon").href=f;document.getElementById("app-apple-touch-icon").href=f;}}catch(e){}`,
          }}
        />
        <HeadContent />
      </head>
      <body suppressHydrationWarning>
        {children}
        <ToastContainer
          position="top-right"
          autoClose={3500}
          hideProgressBar={false}
          newestOnTop
          closeOnClick
          rtl={false}
          pauseOnFocusLoss
          draggable
          pauseOnHover
          theme="light"
        />
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ThemeProvider>
          {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
          <Outlet />
          <AiAssistantWidget />
        </ThemeProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
