import { canonicalBrowserPath, toInternalBrowserPath, toPublicBrowserPath } from "@minu/channels-core/browser-urls";
import { createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState, type ComponentType } from "react";
import { MessageSquare } from "lucide-react";
import type * as AgentManagementModule from "./components/agent-management-page";
import { AppShell } from "./components/app-shell";
import { ConversationPage } from "./components/conversation-page";
import { ActivityPage } from "./components/activity-page";
import { conversationThreadSearch } from "./lib/thread-selection";
import { activitySearch } from "./lib/activity";
import { messageSearchRoute } from "./lib/search";
import { SearchPage } from "./components/search-page";

const rootRoute = createRootRoute({ component: AppShell });
type AgentPageExport = "AgentManagementPage" | "AgentCreatePage" | "AgentDetailPage";
type AgentRouteLoadState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "loaded"; component: ComponentType };

let agentManagementModule: Promise<typeof AgentManagementModule> | undefined;
function loadAgentManagement() {
  agentManagementModule ??= import("./components/agent-management-page")
    .catch((error: unknown) => {
      agentManagementModule = undefined;
      throw error;
    });
  return agentManagementModule;
}

function AgentRoutePending() {
  return <div className="grid min-h-0 flex-1 place-items-center p-6 text-sm text-[var(--muted)]">Loading agent management…</div>;
}

function lazyAgentPage(exportName: AgentPageExport) {
  function RoutePage() {
    const [loaded, setLoaded] = useState<AgentRouteLoadState>({ status: "loading" });

    useEffect(() => {
      let cancelled = false;
      void loadAgentManagement().then((module) => {
        if (!cancelled) setLoaded({ status: "loaded", component: module[exportName] });
      }).catch(() => {
        if (!cancelled) setLoaded({ status: "failed" });
      });
      return () => { cancelled = true; };
    }, []);

    if (loaded.status === "loading") return <AgentRoutePending />;
    if (loaded.status === "failed") {
      return (
        <div className="grid min-h-0 flex-1 place-items-center p-6" role="alert">
          <div className="empty-state max-w-lg text-center">
            <h1 className="text-base font-semibold">Agent management couldn’t be loaded</h1>
            <p>Conversation navigation is still available. Check the connection, then reload this page to retry.</p>
            <button className="button-secondary mt-3" type="button" onClick={() => window.location.reload()}>
              Reload and retry
            </button>
          </div>
        </div>
      );
    }
    const Page = loaded.component;
    return <Page />;
  }

  // Start TanStack Router's intent preload without blocking navigation or the AppShell.
  return Object.assign(RoutePage, {
    preload: (): Promise<void> | undefined => {
      void loadAgentManagement().catch(() => undefined);
      return undefined;
    },
  });
}

const AgentManagementPage = lazyAgentPage("AgentManagementPage");
const AgentCreatePage = lazyAgentPage("AgentCreatePage");
const AgentDetailPage = lazyAgentPage("AgentDetailPage");

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: () => (
    <div className="grid min-h-0 flex-1 place-items-center p-6">
      <div className="empty-state max-w-lg text-center">
        <MessageSquare className="mx-auto h-6 w-6 text-[var(--accent)]" />
        <h1 className="text-lg font-semibold">Choose a Conversation</h1>
        <p>Select a Workspace Conversation from the sidebar to view live messages and participants.</p>
      </div>
    </div>
  ),
});

const agentManagementRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/workspaces/$workspaceId/agents",
  component: AgentManagementPage,
  pendingComponent: AgentRoutePending,
});

const agentCreateRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/workspaces/$workspaceId/agents/new",
  component: AgentCreatePage,
  pendingComponent: AgentRoutePending,
});

const agentDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/workspaces/$workspaceId/agents/$agentId",
  component: AgentDetailPage,
  pendingComponent: AgentRoutePending,
});

const ParticipantDiagnosticsPage = lazy(() => import("./components/participant-diagnostics-page").then(module => ({ default: module.ParticipantDiagnosticsPage })));
const participantDiagnosticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/workspaces/$workspaceId/conversations/$conversationId/participants/$participantId/diagnostics",
  component: () => <Suspense fallback={<div role="status" className="p-5 text-sm">Loading diagnostics…</div>}><ParticipantDiagnosticsPage /></Suspense>,
});

const activityRoute = createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/activity", validateSearch: activitySearch, component: ActivityPage });
// AppShell resolves old bookmarks using its existing workspace selection.
const legacyActivityRoute = createRoute({ getParentRoute: () => rootRoute, path: "/app/activity", validateSearch: activitySearch, component: () => null });

const searchRoute = createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/search", validateSearch: messageSearchRoute, component: SearchPage });

const conversationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/workspaces/$workspaceId/conversations/$conversationId",
  validateSearch: conversationThreadSearch,
  component: ConversationPage,
});

const AccountLibraryPage = lazy(() => import("./components/account-library-page").then(module => ({ default: module.AccountLibraryPage })));
const WorkspaceSettingsPage = lazy(() => import("./components/workspace-settings-page").then((module) => ({ default: module.WorkspaceSettingsPage })));
const RoutinesPage = lazy(() => import("./components/routines-page").then(module => ({ default: module.RoutinesPage })));
const IntegrationsPage = lazy(() => import("./components/integrations-page").then(module => ({ default: module.IntegrationsPage })));
const WorkspaceSkillPage = lazy(() => import("./components/workspace-skill-page").then(module => ({ default: module.WorkspaceSkillPage })));
const ConversationPresetsPage = lazy(() => import("./components/conversation-presets-page").then((module) => ({ default: module.ConversationPresetsPage })));
const ConversationPresetPage = lazy(() => import("./components/conversation-presets-page").then((module) => ({ default: module.ConversationPresetPage })));
const CreateConversationPage = lazy(() => import("./components/conversation-settings-page").then((module) => ({ default: module.CreateConversationPage })));
const ConversationSettingsPage = lazy(() => import("./components/conversation-settings-page").then((module) => ({ default: module.ConversationSettingsPage })));
function ContentRoutePending() {
  return <div role="status" className="grid min-h-0 flex-1 place-items-center p-6 text-sm text-[var(--muted)]">Loading…</div>;
}

const settingsRoutes = [
  createRoute({ getParentRoute: () => rootRoute, path: "/app/account/settings/presets", component: () => <Suspense fallback={<ContentRoutePending />}><AccountLibraryPage kind="workspace-preset" /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/account/settings/presets/$itemId", component: () => <Suspense fallback={<ContentRoutePending />}><AccountLibraryPage kind="workspace-preset" /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/account/settings", component: () => <Suspense fallback={<ContentRoutePending />}><AccountLibraryPage /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/account/settings/skills", component: () => <Suspense fallback={<ContentRoutePending />}><AccountLibraryPage /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/account/settings/skills/$itemId", component: () => <Suspense fallback={<ContentRoutePending />}><AccountLibraryPage /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/account/settings/agents", component: () => <Suspense fallback={<ContentRoutePending />}><AccountLibraryPage kind="agent-template" /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/account/settings/agents/$itemId", component: () => <Suspense fallback={<ContentRoutePending />}><AccountLibraryPage kind="agent-template" /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/settings", validateSearch: (search): { focusName?: boolean } => search.focusName === true ? { focusName: true } : {}, component: () => <Suspense fallback={<ContentRoutePending />}><WorkspaceSettingsPage /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/settings/people", component: () => <Suspense fallback={<ContentRoutePending />}><WorkspaceSettingsPage section="people" /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/settings/defaults", component: () => <Suspense fallback={<ContentRoutePending />}><WorkspaceSettingsPage section="defaults" /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/settings/instructions", component: () => <Suspense fallback={<ContentRoutePending />}><WorkspaceSettingsPage section="instructions" /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/settings/skills", component: () => <Suspense fallback={<ContentRoutePending />}><WorkspaceSettingsPage section="skills" /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/settings/skills/new", component: () => <Suspense fallback={<ContentRoutePending />}><WorkspaceSkillPage /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/settings/skills/$skillId", component: () => <Suspense fallback={<ContentRoutePending />}><WorkspaceSkillPage /></Suspense> }),
  createRoute({
    getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/settings/routines",
    validateSearch: (search): { runs?: string } => typeof search.runs === "string" && search.runs ? { runs: search.runs } : {},
    component: () => <Suspense fallback={<ContentRoutePending />}><RoutinesPage /></Suspense>,
  }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/settings/integrations", component: () => <Suspense fallback={<ContentRoutePending />}><IntegrationsPage /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/settings/presets", component: () => <Suspense fallback={<ContentRoutePending />}><ConversationPresetsPage /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/settings/presets/new", component: () => <Suspense fallback={<ContentRoutePending />}><ConversationPresetPage /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/settings/presets/$presetId", component: () => <Suspense fallback={<ContentRoutePending />}><ConversationPresetPage /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/conversations/new", validateSearch: (search): { folderId?: string } => typeof search.folderId === "string" ? { folderId: search.folderId } : {}, component: () => <Suspense fallback={<ContentRoutePending />}><CreateConversationPage /></Suspense> }),
  createRoute({ getParentRoute: () => rootRoute, path: "/app/workspaces/$workspaceId/conversations/$conversationId/settings", component: () => <Suspense fallback={<ContentRoutePending />}><ConversationSettingsPage /></Suspense> }),
];

const routeTree = rootRoute.addChildren([...settingsRoutes, indexRoute, activityRoute, legacyActivityRoute, searchRoute, agentManagementRoute, agentCreateRoute, agentDetailRoute, conversationRoute, participantDiagnosticsRoute]);
// Replace old copied/bookmarked URLs before the first route load, retaining the
// exact query, fragment and history state. Router rewrites handle all later links.
if (typeof window !== "undefined") {
  const path = canonicalBrowserPath(window.location.pathname);
  if (path !== window.location.pathname) {
    window.history.replaceState(window.history.state, "", path + window.location.search + window.location.hash);
  }
}
export const router = createRouter({
  routeTree,
  rewrite: {
    input: ({ url }) => { url.pathname = toInternalBrowserPath(url.pathname); return url; },
    output: ({ url }) => { url.pathname = toPublicBrowserPath(url.pathname); return url; },
  },
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
