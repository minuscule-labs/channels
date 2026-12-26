import { Link, useParams } from "@tanstack/react-router";
import { AuthoredContent } from "./authored-content";
import { AdministrationState, useWorkspacePageData, WorkspaceSettingsLayout } from "./workspace-settings-page";

export function WorkspaceSkillPage() {
  const data = useWorkspacePageData();
  const { skillId = "new" } = useParams({ strict: false });
  return <WorkspaceSettingsLayout description={
    <Link to="/app/workspaces/$workspaceId/settings/skills" params={{ workspaceId: data.workspaceId }} className="hover:underline">← Skills</Link>
  }>
    <AdministrationState pending={data.pending || data.workspace.isPending} error={data.error ?? data.workspace.error} canAdminister={data.canAdminister}>
      <AuthoredContent key={`${data.workspaceId}:${skillId}`} workspaceId={data.workspaceId} actorIdentityId={data.session.data?.identityId} canAdminister={data.canAdminister === true} section="skills" skillId={skillId} />
    </AdministrationState>
  </WorkspaceSettingsLayout>;
}
