# Multi-architecture OCI index: linux/arm64 and linux/amd64 are both present.
FROM node:22-bookworm-slim@sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c AS base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git curl bash procps && rm -rf /var/lib/apt/lists/*
RUN npm install --global pnpm@8.15.5 --no-audit --no-fund

FROM base AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ pkg-config && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/crew/app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json runtime-source.json ./
COPY packages/core/package.json packages/core/package.json
COPY packages/control/package.json packages/control/package.json
COPY packages/storage-drizzle/package.json packages/storage-drizzle/package.json
COPY packages/relay/package.json packages/relay/package.json
COPY packages/relay-storage-drizzle/package.json packages/relay-storage-drizzle/package.json
COPY packages/web/package.json packages/web/package.json
RUN pnpm install --frozen-lockfile
COPY packages ./packages
COPY docker/prepare.mjs ./docker/prepare.mjs
COPY .docker-context/runtime-receipt.json .docker-context/runtime-receipt.json
COPY .docker-context/runtime .docker-context/runtime
RUN node docker/prepare.mjs --verify
RUN mv .docker-context/runtime /opt/crew/runtime
WORKDIR /opt/crew/runtime
RUN pnpm install --frozen-lockfile && pnpm exec tsc -b packages/pi packages/codex packages/claude-code
WORKDIR /opt/crew/app
RUN pnpm exec tsc -b packages/control && pnpm web:build
COPY docker ./docker
RUN npm ci --prefix docker --no-audit --no-fund
RUN node packages/control/dist/src/hosted-cli.js --help >/dev/null && node --input-type=module -e "await Promise.all(['pi','codex','claude-code'].map(a=>import('/opt/crew/runtime/packages/'+a+'/dist/src/index.js')))"
RUN node --input-type=module -e "import{readFileSync,writeFileSync}from'node:fs';const pin=JSON.parse(readFileSync('runtime-source.json'));const codex=JSON.parse(readFileSync('docker/node_modules/@openai/codex/package.json'));const pi=JSON.parse(readFileSync('/opt/crew/runtime/node_modules/@earendil-works/pi-coding-agent/package.json'));if(codex.version!=='0.167.0'||pi.version!=='0.84.3')throw Error('Harness pin mismatch');writeFileSync('docker/image.json',JSON.stringify({runtimeCommit:pin.commit,codex:codex.version,pi:pi.version,node:process.version})+'\n')"

FROM base AS runtime
COPY --from=build /opt/crew/app /opt/crew/app
COPY --from=build /opt/crew/runtime /opt/crew/runtime
RUN mkdir -p /opt/crew/harnesses && ln -s /opt/crew/app/docker/node_modules /opt/crew/harnesses/node_modules
RUN groupadd --gid 10001 crew && useradd --uid 10001 --gid 10001 --no-create-home --home-dir /var/lib/crew/home --shell /bin/bash crew
RUN install -d -o crew -g crew -m 0700 /var/lib/crew /var/lib/crew/state /var/lib/crew/home /var/lib/crew/projects /var/lib/crew/projects/workspace /var/lib/crew/logs /var/lib/crew/backups && printf '{"kind":"minucrew-docker-preview","version":1,"uid":10001,"gid":10001}\n' > /var/lib/crew/.crew-volume.json && chown crew:crew /var/lib/crew/.crew-volume.json && chmod 0600 /var/lib/crew/.crew-volume.json
ENV HOME=/var/lib/crew/home NODE_ENV=production PATH=/opt/crew/harnesses/node_modules/.bin:/opt/crew/runtime/node_modules/.bin:/usr/local/bin:/usr/bin:/bin
WORKDIR /var/lib/crew/projects/workspace
USER 10001:10001
EXPOSE 47415
HEALTHCHECK --interval=5s --timeout=3s --start-period=20s --retries=6 CMD ["node", "/opt/crew/app/docker/healthcheck.mjs"]
ENTRYPOINT ["node", "/opt/crew/app/docker/entrypoint.mjs"]
