FROM node:24-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-noto-core && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/audit
RUN npm install --no-audit --no-fund playwright-core@1.51.1 axe-core@4.10.3 lighthouse@12.4.0 typescript@5.6.3 @types/react@18 @types/react-dom@18 eslint@9 @typescript-eslint/parser@8
COPY worker.mjs .
ENV HOME=/tmp
USER node
ENTRYPOINT ["node","worker.mjs"]
