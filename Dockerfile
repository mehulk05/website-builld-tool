FROM mcr.microsoft.com/playwright:v1.62.1-jammy

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8793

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

COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev

COPY . .

EXPOSE 8793

CMD ["node", "server.js"]
