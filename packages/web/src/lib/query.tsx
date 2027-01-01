import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { connection } from "./api";

export function QueryProvider({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={connection.cache}>{children}</QueryClientProvider>;
}
