# Production image for Render Free Plan — Node 22 (built-in node:sqlite) + Playwright Chromium
FROM node:22-bookworm-slim

# Store Playwright's Chromium binary in a deterministic system location inside the image
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0

WORKDIR /app

# Install dependencies (including devDependencies needed for tsx runtime & vite build)
COPY package.json ./
RUN npm install --include=dev --no-audit --no-fund

# Install the exact Chromium binary matching the installed playwright-core version
# along with all required Linux shared libraries for headless execution
RUN ./node_modules/.bin/playwright-core install --with-deps chromium \
  && rm -rf /var/lib/apt/lists/*

# Copy application source and build the production React/Vite bundle
COPY . .
RUN npm run build

# Ensure SQLite data directory exists inside the container
RUN mkdir -p /app/data

# Production runtime configuration (Render overrides PORT automatically)
ENV NODE_ENV=production
ENV PORT=3000
ENV DATABASE_PATH=/app/data/synthetic_user_lab.db
ENV MAX_CONCURRENT_SESSIONS=1

EXPOSE 3000

CMD ["npm", "start"]
