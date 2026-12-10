import {hostedPage} from "./lib/hosted-scope";
import { RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { QueryProvider } from "./lib/query";
import { router } from "./router";
import { ToastProvider } from "./components/ui/toast";


const root=createRoot(document.getElementById("root")!);
window.addEventListener("minucrew-account-expired",()=>root.unmount(),{once:true});
if(!hostedPage() || hostedPage()!.active)root.render(
  <QueryProvider>
    <ToastProvider>
      <RouterProvider router={router} />
    </ToastProvider>
  </QueryProvider>,
);
