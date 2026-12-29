FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# The prepare script builds the library from src/, which is not copied yet, and the image runs the console, not the library.
RUN npm ci --ignore-scripts
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_OUTPUT=standalone
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
# A checkout can hold files that only their owner may read (mode 600), and COPY keeps modes. The app runs as the node user, so
# everything under /app has to be readable and every directory searchable, or public/ (the font) answers 500.
# /app/data is owned by node, and a named volume copies that owner the first time it is mounted. A bind mount keeps the owner of its folder: give it to uid 1000.
RUN chmod -R a+rX /app && mkdir -p /app/data && chown node:node /app/data
VOLUME /app/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# node runs the server itself, with no shell or wrapper in front of it, so that the SIGTERM of docker stop and of a deploy reaches it and it stops at once.
CMD ["node", "server.js"]
