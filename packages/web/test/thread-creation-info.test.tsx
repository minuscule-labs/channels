import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ThreadCreationInfo, ThreadCreationDetails } from "../src/components/thread-creation-info";

const participants = [{ id: "owner", displayName: "David", type: "human" as const }];
describe("external thread attribution", () => {
  it("separates the external actor from the authorizing human", () => {
    const html = renderToStaticMarkup(<ThreadCreationInfo createdBy={{ identityId: "external-agent", source: "api",
      externalAgent: { id: "external-agent", displayName: "Codex" }, authorizedByIdentityId: "owner", transport: "mcp" }} />);
    expect(html).toContain("Codex"); expect(html).toContain("MCP"); expect(html).not.toContain("Access authorized");
    expect(html).not.toContain("<details");
    const details = renderToStaticMarkup(<ThreadCreationDetails participants={participants} createdBy={{ identityId: "external-agent", source: "api", externalAgent: { id: "external-agent", displayName: "Codex" }, authorizedByIdentityId: "owner", transport: "mcp" }} />);
    expect(details).toContain("Thread origin"); expect(details).toContain("Access authorized by David");
    expect(html).not.toContain("Started by David");
  });
  it("does not invent an agent for old API-created threads or change human attribution", () => {
    const html = renderToStaticMarkup(<ThreadCreationInfo createdBy={{ identityId: "owner", source: "api" }} />);
    expect(html).toContain("Started via API"); expect(html).not.toContain("Access authorized"); expect(html).not.toContain("Started by");
    expect(renderToStaticMarkup(<ThreadCreationInfo createdBy={{ identityId: "owner", source: "human" }} />)).toBe("");
  });
});
