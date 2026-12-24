# QueueLess — single container: API + web app + SQLite on a volume.
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 QL_DATA_DIR=/data
COPY package.json package-lock.json ./
# build tools: better-sqlite3 compiles from source when its prebuilt binary cannot be downloaded
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
RUN npm ci --include=dev && npm cache clean --force
COPY . .
RUN npx vite build
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npx", "tsx", "server/index.ts"]
