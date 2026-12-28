# ALWANI PHOTO — Node + Python/Pillow (لعلامة مائية وتعديل ألوان)
FROM node:20-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-pil \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
ENV NODE_ENV=production
# المنفذ يأتي من الاستضافة عبر PORT
CMD ["node", "server.js"]
