# Rig Trainer — lightweight container.
# Pure-stdlib Python: no pip install, no build step. Tiny Alpine base.
#
# Pinned to an exact interpreter and Alpine release rather than the floating
# 3.12-alpine tag, so a rebuild months from now produces the same thing instead
# of silently landing on a new Alpine major. Bump it deliberately; `docker
# build --pull` still picks up rebuilds of this tag, which is where CVE fixes
# for the base arrive. For byte-for-byte reproducibility, replace the tag with
# the digest printed by: docker image inspect --format '{{.RepoDigests}}'
FROM python:3.12.13-alpine3.24

# Unbuffered logs; the server reads PORT/HOST from the environment.
# No .pyc files: startup is one small module, and .pyc is the only thing this
# image would otherwise try to write — which matters because dockerRun.sh
# mounts the root filesystem read-only and there is no writable directory
# anywhere in here for them to land in.
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=8123 \
    HOST=0.0.0.0

# Run as an unprivileged user. -H because this account has no home to write
# to and should not be given one; the uid is fixed so it stays predictable
# across rebuilds even though nothing here is persisted.
RUN adduser -D -H -u 1000 app

WORKDIR /app

# Only what the server needs at runtime. README.md, .claude/ and this
# Dockerfile stay out of the image — see .dockerignore — and the server would
# refuse to serve them regardless, since it publishes an allowlist of
# directories rather than a document root.
COPY server.py index.html ./
COPY css ./css
COPY js ./js

# Nothing is chowned to `app`. Unlike WorldFlags there is no progress volume
# here — stars and settings live in the player's localStorage — so the process
# needs no writable path at all. Every file it serves is owned by root and
# read-only to it, which means nothing it does at runtime can rewrite
# server.py or swap out a script the browser is about to load.
USER app

EXPOSE 8123

# Healthcheck: /healthz is a constant, allocation-free 200 that touches
# neither the asset map nor a client's connection budget.
HEALTHCHECK --interval=30s --timeout=4s --start-period=5s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8123/healthz', timeout=3).status==200 else 1)"

CMD ["python", "server.py"]
