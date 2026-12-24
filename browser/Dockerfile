FROM node:24-trixie-slim
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright PYTHONDONTWRITEBYTECODE=1
# Saved profiles store absolute browser paths, so keep this user, home and /opt/camou when changing the image.
RUN useradd --uid 1001 --create-home pwuser \
    && apt-get update && apt-get install -y --no-install-recommends \
       ca-certificates openbox procps python3-venv x11-xserver-utils xvfb fonts-liberation fonts-noto-color-emoji \
    && npm install --global @playwright/mcp@0.0.86 \
    && npm install --prefix /opt/mcp-camou @playwright/mcp@0.0.78 \
    && node "$(npm root -g)/@playwright/mcp/node_modules/playwright/cli.js" install --with-deps firefox \
    && rm -rf /var/lib/apt/lists/* /root/.npm
COPY requirements.txt /tmp/requirements.txt
RUN python3 -m venv /opt/camou && /opt/camou/bin/pip install --no-cache-dir -r /tmp/requirements.txt \
    && chown -R pwuser:pwuser /opt/camou \
    && install -d -o pwuser -g pwuser /app /data /data/profiles \
    && install -d -m 1777 /tmp/.X11-unix
USER pwuser
# Profiles always use a Windows fingerprint, so the Linux and macOS font sets are dropped (about 1 GB).
ARG CAMOUFOX_VERSION=official/159.0-beta.48
# The optional token only avoids GitHub's anonymous download limit; it is not kept in the image.
RUN --mount=type=secret,id=github_token,env=GITHUB_TOKEN \
    /opt/camou/bin/python -m camoufox fetch "$CAMOUFOX_VERSION" \
    && cd "$(/opt/camou/bin/python -W ignore -m camoufox path)" \
    && find . -path '*/fonts/*' -type d \( -name L -o -name M -o -name LM \) -prune -exec rm -rf {} + \
    && test -n "$(find . -name camoucat-bin)"
COPY . /app/
WORKDIR /app
EXPOSE 8931 6080
CMD ["/opt/camou/bin/python", "/app/server.py"]
