FROM mcr.microsoft.com/playwright:v1.64.1-jammy

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8793

# The base image only pins Node's major version (24) and installs whatever
# NodeSource had as "latest 24.x" on the day Microsoft built this tag, which
# predates the Oct 2026 Node security releases (CVE-2026-111497 brotli RCE
# among them, directly reachable through this app's fetch() calls against
# client-controlled URLs). Re-pin to the fixed patch and hold it so later
# layers or image rebuilds can't drift it back to an older 24.x.
ARG NODE_VERSION=24.22.1
# A floor, not an exact pin: a newer base image can already ship a later 24.x, and installing the pin over
# it is a downgrade apt refuses (pipeline 262). Only install when the image's Node is older than NODE_VERSION.
RUN set -eux; \
    CURRENT="$(node --version 2>/dev/null || true)"; CURRENT="${CURRENT#v}"; \
    if dpkg --compare-versions "${CURRENT:-0}" lt "$NODE_VERSION"; then \
      curl -fsSL https://deb.nodesource.com/setup_24.x | bash -; \
      NODE_PKG_VERSION="$(apt-cache madison nodejs | awk -v v="$NODE_VERSION" '$3 ~ v {print $3; exit}')"; \
      if [ -z "$NODE_PKG_VERSION" ]; then \
        echo "nodejs ${NODE_VERSION} not found in the NodeSource repo" >&2; exit 1; \
      fi; \
      apt-get install -y --allow-change-held-packages "nodejs=${NODE_PKG_VERSION}"; \
    else \
      echo "Base image Node ${CURRENT} >= ${NODE_VERSION}; keeping it"; \
    fi; \
    apt-mark hold nodejs; \
    node --version

# The GitHub CLI. server.js shells out to `gh` in 53 places — cloning client
# repositories, opening and merging pull requests, reading Actions runs — and the
# Playwright base image does not carry it.
#
# On Render this was installed by render-build.sh. That script is not run by this
# image or by bitbucket-pipelines.yml, so moving to ECS removed `gh` without
# removing anything that calls it. The failure is quiet rather than loud: a `gh`
# that is not on PATH exits "command not found", which repoFileExists cannot tell
# apart from a 404, so a GitOps repository gets routed down the classic-theme
# path and a pre-release run dies on "resources/ not found".
#
# Arch is detected rather than assumed: the pipeline builds linux/arm64, while
# render-build.sh hardcoded amd64.
ARG GH_VERSION=2.63.2
RUN set -eux; \
    case "$(dpkg --print-architecture)" in \
      amd64) gharch=amd64 ;; \
      arm64) gharch=arm64 ;; \
      *) echo "unsupported architecture: $(dpkg --print-architecture)" >&2; exit 1 ;; \
    esac; \
    curl -fsSL "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${gharch}.tar.gz" \
      | tar -xz --strip-components=2 -C /usr/local/bin "gh_${GH_VERSION}_linux_${gharch}/bin/gh"; \
    chmod +x /usr/local/bin/gh; \
    gh --version

# ffmpeg: a restyle ship compresses the approved design's videos and cuts their poster frames before they
# go to the client's Media Library (Embodied build audit #14: 37 MB and 26 MB files played as-is). Without
# it the original files ship and the job says so (server.js compressVideo).
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/* && ffmpeg -version | head -1

# The Claude Code CLI. Growth99 pays for a Claude Max plan whose model usage is
# included, and the CLI reading a 'claude setup-token' credential is Anthropic's
# documented way to spend it without a browser. Gemini keys are metered; this is
# how the capacity already paid for gets used instead.
#
# A missing CLI is not a failure: aiCall asks claude-call.js whether it can serve
# and leaves it out of the chain when it cannot, so the service builds, deploys
# and behaves exactly as before with INSTALL_PROVIDER_CLIS=false. That is why
# this is a build argument and not a hard dependency.
ARG INSTALL_PROVIDER_CLIS=true
RUN set -eux; \
    if [ "$INSTALL_PROVIDER_CLIS" = "true" ]; then \
      npm install -g @anthropic-ai/claude-code; \
      claude --version; \
    else \
      echo "Skipping the Claude CLI: that provider will report itself unavailable."; \
    fi

COPY package*.json ./
# npm ci only. The old "|| npm install" fallback hid a package-lock that did
# not match package.json: npm install then took the newest Playwright the
# caret allowed (1.65.0), whose browser build is not in this 1.64.1 image, and
# every browser check on live failed with "Executable doesn't exist" (Nov 2026).
# Playwright is pinned exactly in package.json and must equal the FROM tag
# above - test-playwright-pin.js checks both.
RUN npm ci --omit=dev

COPY . .

# Which build this image is, for GET /version. Passed by bitbucket-pipelines.yml;
# empty when built by hand, in which case the server reads .git instead.
ARG GIT_COMMIT=""
ARG GIT_BRANCH=""
ARG BUILD_NUMBER=""
ARG BUILT_AT=""
ENV GIT_COMMIT=$GIT_COMMIT GIT_BRANCH=$GIT_BRANCH BUILD_NUMBER=$BUILD_NUMBER BUILT_AT=$BUILT_AT

EXPOSE 8793

CMD ["node", "server.js"]
