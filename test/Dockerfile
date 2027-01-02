# check=skip=InvalidDefaultArgInFrom
# The browsers that test:browser runs the tests in: see ../scripts/test-browser-docker.mjs, which gives the version of node
# of mise.toml, and the month, so that there are new browsers once a month. Nothing of this repository is in it: the tests
# come through stdin when it runs. BROWSER is chrome, firefox or webkit, for an image with only that one, or empty for all.
ARG NODE
FROM node:${NODE}-trixie-slim
ARG MONTH
ARG BROWSER
RUN echo "$MONTH" \
  && case "$BROWSER" in \
    chrome) packages='chromium' ;; \
    firefox) packages='firefox-esr' ;; \
    webkit) packages='libwebkit2gtk-4.1-0 xvfb' ;; \
    '') packages='chromium firefox-esr libwebkit2gtk-4.1-0 xvfb' ;; \
    *) echo "no such browser: $BROWSER"; exit 1 ;; \
  esac \
  && apt-get update \
  && apt-get install --yes --no-install-recommends $packages fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/*
# Its own sandbox can't work in the one of Docker, which has no network
RUN mkdir -p /etc/chromium.d && echo 'export CHROMIUM_FLAGS="$CHROMIUM_FLAGS --no-sandbox"' > /etc/chromium.d/cbor-atoms
USER node
WORKDIR /home/node
