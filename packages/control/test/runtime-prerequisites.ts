import { isAbsolute } from "node:path";

/** Cross-repository checks must use the selected build, never a sibling fallback. */
export function reviewedRuntimeRoot(env: NodeJS.ProcessEnv): string | undefined {
  const root = env.MINU_RUNTIME_ROOT;
  if (!root?.trim()) {
    if (env.MINU_RUNTIME_INTEGRATION_REQUIRED === "1") {
      throw new Error("MINU_RUNTIME_ROOT must select the exact built Runtime when MINU_RUNTIME_INTEGRATION_REQUIRED=1");
    }
    return undefined;
  }
  if (!isAbsolute(root)) throw new Error("MINU_RUNTIME_ROOT must be an absolute path to the exact built Runtime");
  return root;
}
