import { fileURLToPath } from "node:url";
import { isBrowserNavigation } from "@minu/channels-core/browser-urls";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from "vite";

const framePolicy = "frame-ancestors 'none'";
const embeddingHeaders = { "content-security-policy": framePolicy, "x-frame-options": "DENY" };
const guardProxy: NonNullable<ProxyOptions["configure"]> = proxy => {
  proxy.on("proxyRes", response => {
    const csp = response.headers["content-security-policy"];
    response.headers["content-security-policy"] = csp ? [...(Array.isArray(csp) ? csp : [csp]), framePolicy] : framePolicy;
    response.headers["x-frame-options"] = "DENY";
  });
};
// The early middleware also covers authentication/proxy errors, not only assets.
const preventEmbedding: Plugin = {
  name: "crew-prevent-embedding",
  configureServer(server) {
    server.middlewares.use((_request, response, next) => {
      for (const [key, value] of Object.entries(embeddingHeaders)) response.setHeader(key, value);
      next();
    });
  },
  configurePreviewServer(server) {
    server.middlewares.use((_request, response, next) => {
      for (const [key, value] of Object.entries(embeddingHeaders)) response.setHeader(key, value);
      next();
    });
  },
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const target = env.VITE_CHANNELS_PROXY_TARGET ?? "http://127.0.0.1:47410";
  const controlTarget = env.VITE_CHANNELS_CONTROL_PROXY_TARGET ?? "http://127.0.0.1:47411";
  const serviceToken = env.MINU_CHANNELS_SERVICE_TOKEN;
  const conversationProxy: ProxyOptions = {
    target,
    bypass(request: { url?: string; method?: string; headers: { accept?: string; "sec-fetch-dest"?: string | string[] } }) {
      const pathname = new URL(request.url ?? "/", "http://vite.local").pathname;
      return isBrowserNavigation(pathname, request.method, request.headers.accept, String(request.headers["sec-fetch-dest"] ?? "")) ? "/index.html" : undefined;
    },
    changeOrigin: true,
    headers: serviceToken ? { authorization: `Bearer ${serviceToken}` } : undefined,
    configure(proxy, options) {
      guardProxy(proxy, options);
      proxy.on("proxyReq", (request) => request.removeHeader("origin"));
    },
  };
  const proxy = {
    "/conversations": conversationProxy,
    "/workspaces": conversationProxy,
    "/identities": conversationProxy,
    "/local": { target: controlTarget, changeOrigin: true, ws: true, configure: guardProxy },
  };
  return {
    plugins: [preventEmbedding, react(), tailwindcss()],
    build: { rollupOptions: { input: { hosted: fileURLToPath(new URL("./hosted.html", import.meta.url)), main: fileURLToPath(new URL("./index.html", import.meta.url)), team: fileURLToPath(new URL("./team.html", import.meta.url)) } } },
    server: { allowedHosts: ["minu-channels.localhost"], headers: embeddingHeaders, proxy },
    preview: { headers: embeddingHeaders, proxy },
  };
});
