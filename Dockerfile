FROM node:24-bookworm-slim AS common
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY server.mjs site-pages.mjs lib.mjs qtickets.mjs site-card-library.mjs web-template.mjs sheet-values.mjs card-data-paths.mjs ./
COPY publisher/model.mjs publisher/schedule-db.mjs publisher/qtickets-cities.json publisher/qtickets-form.json ./publisher/
COPY public ./public
COPY assets/event-banners.json ./assets/
COPY assets/poster-templates/MartianGrotesk.ttf ./assets/poster-templates/MartianGrotesk.ttf

FROM common AS publisher
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation && rm -rf /var/lib/apt/lists/*
ENV POSTER_CHROMIUM_PATH=/usr/bin/chromium
COPY assets/poster-templates ./assets/poster-templates
COPY tools/figma-html-export.zip ./tools/figma-html-export.zip
COPY publisher ./publisher
RUN npm run publisher:build
USER node
CMD ["node", "publisher/server.mjs"]

FROM common AS website
USER node
CMD ["node", "server.mjs"]
