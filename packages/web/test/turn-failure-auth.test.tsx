import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { TurnFailureDiagnostics } from "../src/components/turn-failure-diagnostics";
import type { LocalTurnFailureDiagnostic } from "@minu/channels-control/contracts";

it("renders typed provider sign-in guidance without suggesting a Runtime replacement", () => {
  const diagnostic: LocalTurnFailureDiagnostic = { participant: { identityId: "agent", displayLabel: "Builder" }, causeCategory: "authentication_required",
    triggerSequence: 1, failedAt: "2026-12-29T00:00:00.000Z", elapsedMs: 1, attemptCount: 1, deliveryOutcome: "delivered",
    remediation: { code: "sign_in_pi", label: "Open pi and use /login, then send a new request" } };
  const html = renderToStaticMarkup(createElement(TurnFailureDiagnostics, { diagnostics: [diagnostic] }));
  expect(html).toContain("Provider sign-in required"); expect(html).toContain("/login");
  expect(html).not.toMatch(/New session|Restart|Reconnect/);
  const network = renderToStaticMarkup(createElement(TurnFailureDiagnostics, { diagnostics: [{ ...diagnostic, causeCategory: "runtime_offline",
    remediation: { code: "reconnect_agent", label: "Reconnect agent" } }] }));
  expect(network).not.toContain("Provider sign-in required");
});
