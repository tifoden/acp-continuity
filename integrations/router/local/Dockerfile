FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund
COPY router.mjs core.mjs routing.mjs signed.js journal.js verified.mjs pilot.mjs live.mjs wire.js native.mjs policy.mjs history.mjs manage.mjs manage.html skills.json example.json ./
USER node
ENTRYPOINT ["node","/app/router.mjs"]
CMD ["serve","--config","/data/router.json"]
