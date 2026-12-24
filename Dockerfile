FROM node:24-bookworm-slim AS common
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation && rm -rf /var/lib/apt/lists/*
ENV POSTER_CHROMIUM_PATH=/usr/bin/chromium
COPY site-pages.mjs opengraph.mjs server.mjs lib.mjs qtickets.mjs site-card-library.mjs web-template.mjs sheet-values.mjs card-data-paths.mjs ./
COPY publisher/html-posters.mjs publisher/vector-art.mjs publisher/model.mjs publisher/schedule-db.mjs publisher/qtickets-cities.json publisher/qtickets-form.json ./publisher/
COPY assets/event-banners.json assets/event-opengraph.json ./assets/
COPY assets/poster-templates/MartianGrotesk.ttf assets/poster-templates/layout.css ./assets/poster-templates/

FROM common AS publisher
ENV TOMEDIYA_VK_PUBLIC_ORIGIN=https://panel.tomediya.ru
# Keep the encoder layer reusable when the site's CSS or scripts change.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY public ./public
COPY assets/poster-templates ./assets/poster-templates
COPY tools/figma-html-export.zip ./tools/figma-html-export.zip
COPY publisher ./publisher
RUN npm run publisher:build
USER node
CMD ["node", "publisher/server.mjs"]

FROM common AS website
COPY public ./public
USER node
CMD ["node", "server.mjs"]
