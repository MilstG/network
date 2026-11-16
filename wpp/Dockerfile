# The protocol's public home and sandbox in one small container: the page, the reference files and a node that anyone
# can pair with. It has no dependencies to install.
#   docker build -t wpp-sandbox wpp
#   docker run -p 8787:8787 -e WPP_ORIGIN=https://sandbox.example -v wpp-state:/app/sandbox wpp-sandbox
FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node . .
ENV PORT=8787
EXPOSE 8787
USER node
CMD ["node", "bin/wpp.js", "peer", "sandbox/node.json"]
