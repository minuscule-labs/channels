import { createRoot } from "react-dom/client";
import { TeamAccessApp } from "./components/team-access-app";
import { consumeTeamAccessProof } from "./lib/team-access";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
let navigation = 0;
function showAccessLocation() {
  const initialIntent = window.location.pathname.replace(/\/+$/, "") === "/team/invite" ? "invite" : undefined;
  const initialProof = consumeTeamAccessProof(window.location, window.history);
  root.render(<TeamAccessApp key={navigation++} initialProof={initialProof} initialIntent={initialIntent} />);
}
showAccessLocation();
// Reopening a link on the same access path is a hash navigation, not a new document.
window.addEventListener("hashchange", showAccessLocation);
