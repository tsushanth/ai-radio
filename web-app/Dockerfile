# Stage 1: Dependencies
FROM node:20-alpine AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

# Stage 2: Builder
FROM node:20-alpine AS builder
WORKDIR /app

# Build argument for API URL
ARG NEXT_PUBLIC_API_URL=https://ai-radio-backend.fly.dev/api
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

# Public failure-reporter ingest key (an identifier, not a secret); baked in at build time via fly.toml [build.args]
ARG NEXT_PUBLIC_FAILURE_REPORTER_KEY
ENV NEXT_PUBLIC_FAILURE_REPORTER_KEY=$NEXT_PUBLIC_FAILURE_REPORTER_KEY

# PostHog for the signed-in pages (src/lib/posthog.ts). Unset or empty = PostHog is not loaded and Settings does not mention it. Host defaults to https://us.i.posthog.com.
ARG NEXT_PUBLIC_POSTHOG_KEY
ENV NEXT_PUBLIC_POSTHOG_KEY=$NEXT_PUBLIC_POSTHOG_KEY
ARG NEXT_PUBLIC_POSTHOG_HOST
ENV NEXT_PUBLIC_POSTHOG_HOST=$NEXT_PUBLIC_POSTHOG_HOST

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Set environment variables for build
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

# Build the application
RUN npm run build

# Stage 3: Runner
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Copy built assets
COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 8080
ENV PORT=8080
ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]
