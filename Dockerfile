FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./

FROM deps AS web
RUN npm ci
COPY tsconfig.json vite.config.ts ./
COPY src ./src
RUN npm run build

FROM deps
ENV NODE_ENV=production DATA_DIR=/data
RUN npm ci --omit=dev && npm cache clean --force && mkdir /data && chown node:node /data
COPY src ./src
COPY tools/import-evcc.ts tools/reset-password.ts ./tools/
COPY --from=web /app/dist ./dist
USER node
VOLUME /data
EXPOSE 7070 8887
# 127.0.0.1 passes the Host check, and /api/health needs no password.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.HTTP_PORT||7070)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "src/server/main.ts"]
