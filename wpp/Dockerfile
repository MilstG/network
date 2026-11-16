# The protocol's public home and sandbox in one small container: the page, the reference files and a node that anyone
# can pair with. It has no dependencies to install.
#   docker build -t wpp-sandbox wpp
#   docker run -p 8787:8787 -e WPP_ORIGIN=https://sandbox.example wpp-sandbox
# By default it keeps nothing on disk: a restart gives it new keys, and whoever had paired pairs again. To keep its
# keys and links across restarts, mount a volume and point WPP_STATE at a file in it:
#   docker run -p 8787:8787 -e WPP_ORIGIN=https://sandbox.example -e WPP_STATE=/data/state.json -v wpp-state:/data wpp-sandbox
FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node . .
RUN mkdir -p /data && chown node:node /data
ENV PORT=8787
EXPOSE 8787
USER node
CMD ["node", "bin/wpp.js", "peer", "sandbox/node.json"]
