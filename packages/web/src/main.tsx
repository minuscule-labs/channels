import "./styles.css";
import {bootstrapHostedPage} from "./lib/hosted-bootstrap";
void bootstrapHostedPage().then(ready=>{if(ready)return import("./app");}).catch(()=>{
  const root=document.getElementById("root");if(root){root.textContent="MinuCrew could not verify workspace access. Reload to retry, or open Team to sign in.";const link=document.createElement("a");link.href="/team";link.textContent=" Open Team";root.append(link);}
});
