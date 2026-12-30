# Stage 1: Build the React (Vite) frontend and bundle the Express server
FROM node:22-slim AS builder

WORKDIR /app

# Install all dependencies (including devDependencies for Vite/esbuild)
COPY package.json ./
RUN npm install --legacy-peer-deps --no-audit --no-fund

# Copy project source files
COPY index.html vite.config.ts tsconfig.json firebase-applet-config.json ./
COPY public ./public
COPY src ./src
COPY server ./server
COPY server.ts ./

# Build frontend into /app/dist
RUN npm run build

# Bundle server.ts into /app/server.mjs (keeps npm packages external, matches __dirname=/app)
RUN npx esbuild server.ts \
  --bundle \
  --platform=node \
  --format=esm \
  --packages=external \
  --outfile=server.mjs

# Stage 2: Minimal production runtime image for Google Cloud Run
FROM node:22-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

# Install production dependencies only
COPY package.json ./
RUN npm install --omit=dev --legacy-peer-deps --no-audit --no-fund \
  && npm cache clean --force

# Copy built frontend, bundled server, and Firebase client config (read by server/demoAccess.ts)
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.mjs ./server.mjs
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json

# Prepare writable storage directory for runtime temp vault & run as non-root user
RUN mkdir -p /app/.intelsense-drive-storage \
  && chown -R node:node /app/.intelsense-drive-storage

USER node

EXPOSE 8080

CMD ["node", "server.mjs"]
