# ---- build stage -------------------------------------------------------------
# Debian-based image (not alpine): the Temporal SDK ships glibc native binaries.
FROM node:20-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- runtime stage -----------------------------------------------------------
FROM node:20-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
# Same image runs both processes; compose overrides CMD for the worker.
CMD ["node", "dist/server.js"]
