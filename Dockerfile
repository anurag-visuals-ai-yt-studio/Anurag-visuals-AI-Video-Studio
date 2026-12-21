FROM node:22-bookworm-slim

# System runtime for FFmpeg, Chromium (Puppeteer), Python Edge-TTS & Devanagari fonts
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-pip ffmpeg chromium \
    fonts-noto-core fonts-noto-extra fonts-noto-ui-core \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev
RUN pip3 install --break-system-packages --no-cache-dir pillow numpy edge-tts

COPY . .

RUN mkdir -p /app/data/logos /app/data/projects /app/data/uploads /app/data/audio /app/data/backups \
    && chmod -R 777 /app/data

ENV NODE_ENV=production \
    PORT=4200 \
    HOST=0.0.0.0 \
    DATA_DIR=/app/data \
    CHROME_PATH=/usr/bin/chromium \
    PYTHON_BIN=/usr/bin/python3

EXPOSE 4200

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4200) + '/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "backend/server.js"]
