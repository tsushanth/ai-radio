# Multi-stage build for TypeScript Node.js application
# Optimized for Cloud Run deployment with Node 20

# Build stage
FROM node:20-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./
COPY tsconfig.json ./

# Install ALL dependencies (including dev dependencies for TypeScript compilation).
# --ignore-scripts: no dependency runs code at install time (msedge-tts has a preinstall that runs `npx only-allow pnpm`, which downloads an
# unpinned package during the build). Nothing the build or the app needs is produced by an install script.
RUN npm ci --ignore-scripts

# Copy source code
COPY src ./src

# Build TypeScript to JavaScript
RUN npm run build

# Copy non-TypeScript JS files to dist (middleware, config, routes that are still .js)
RUN find src -name "*.js" -type f -exec sh -c 'mkdir -p "dist/$(dirname "{}" | sed "s|^src/||")" && cp "{}" "dist/$(echo "{}" | sed "s|^src/||")"' \;

# Production stage
FROM node:20-alpine

WORKDIR /app

# Copy package files
COPY package*.json ./

# ffmpeg: episode audio is encoded from WAV to loudness-normalised MP3 (src/services/audio/episode-audio.ts). If the binary is ever
# missing at runtime the backend still works and stores the WAV, and logs why.
RUN apk add --no-cache ffmpeg

# Install production dependencies only
RUN npm ci --only=production --ignore-scripts

# Copy built application from builder
COPY --from=builder /app/dist ./dist

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

# Change ownership
RUN chown -R nodejs:nodejs /app

# Switch to non-root user
USER nodejs

# Expose port (Cloud Run will set PORT env var)
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:8080/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

# Start the application
CMD ["node", "dist/index.js"]
