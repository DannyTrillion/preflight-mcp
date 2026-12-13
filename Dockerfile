# Preflight: web UI on :3000/, MCP (Streamable HTTP) on :3000/mcp, health on /health.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
# --ignore-scripts: the package's prepare script builds, and src is not copied yet.
RUN npm ci --ignore-scripts
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY probe ./probe
COPY fixtures/servers ./fixtures/servers
COPY fixtures/packages ./fixtures/packages
COPY web ./web
COPY data/seed ./data/seed
USER node
EXPOSE 3000
HEALTHCHECK CMD wget -qO- http://127.0.0.1:3000/health || exit 1
# Set SANDCOVERY_API_KEY to run packages in sandboxes; WELLKNOWN_API_KEY is optional.
# Set PREFLIGHT_HTTP_TOKEN to require a bearer token on /mcp when exposed publicly.
CMD ["node", "dist/src/index.js", "--http"]
