# check=skip=InvalidDefaultArgInFrom
# The browsers that test:browser runs the tests in: see ../scripts/test-browser-docker.mjs, which gives the version of node
# of mise.toml, and the month, so that there are new browsers once a month. Nothing of this repository is in it: the tests
# come through stdin when it runs.
ARG NODE
FROM node:${NODE}-trixie-slim
ARG MONTH
RUN echo "$MONTH" \
  && apt-get update \
  && apt-get install --yes --no-install-recommends chromium firefox-esr libwebkit2gtk-4.1-0 xvfb fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/*
# Its own sandbox can't work in the one of Docker, which has no network
RUN echo 'export CHROMIUM_FLAGS="$CHROMIUM_FLAGS --no-sandbox"' > /etc/chromium.d/cbor-atoms
USER node
WORKDIR /home/node
