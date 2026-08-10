#!/usr/bin/env bash
#
# Build the Rig Trainer image and (re)start it as a permanently-running
# container. Safe to run repeatedly — it rebuilds and replaces the container.
#
#   ./dockerRun.sh                      # build + run on port 8123
#   PORT=8080 ./dockerRun.sh            # publish on a different host port
#   BIND_ADDR=127.0.0.1 ./dockerRun.sh  # this machine only, no LAN access
#
set -euo pipefail

IMAGE="rig-trainer"
CONTAINER="rig-trainer"
PORT="${PORT:-8123}"
# Empty means every interface, which is what you want: this is a mobile-first
# app and the point is to open it on the phone you are holding. Set
# BIND_ADDR=127.0.0.1 to keep it on this machine.
BIND_ADDR="${BIND_ADDR:-}"

# Always run from the project directory (where the Dockerfile lives).
cd "$(dirname "$0")"

# Fail early with a friendly message if the Docker daemon isn't up.
if ! docker info >/dev/null 2>&1; then
  echo "✗ Docker daemon isn't running. Start Docker Desktop and try again." >&2
  exit 1
fi

echo "▶ Building '${IMAGE}' image…"
# --pull so a rebuild picks up a patched base image instead of reusing the
# copy that was cached whenever this machine first saw the tag.
docker build --pull -t "${IMAGE}" .

echo "▶ Replacing any existing '${CONTAINER}' container…"
docker rm -f "${CONTAINER}" >/dev/null 2>&1 || true

# The container reads twelve files into memory at boot and then answers GETs
# from a dict. It needs nothing else, so it is given nothing else:
#
#   --cap-drop ALL          binding 8123 is above 1024, so no capability is
#                           required; nothing else here wants one either.
#   --no-new-privileges     a setuid binary in the image can never be used to
#                           regain what --cap-drop just removed.
#   --read-only             the app writes nothing at all — stars and settings
#                           live in the browser's localStorage — so there is
#                           no reason for a single writable byte in the
#                           filesystem. Sealing it means a bug that gets as
#                           far as writing a file has nowhere to put it: no
#                           dropped payload, no rewritten server.py, no
#                           swapped-out game.js. This works only because
#                           PYTHONDONTWRITEBYTECODE is set in the image;
#                           otherwise Python tries to write .pyc files into
#                           /app at import and the container dies on boot.
#   --tmpfs /tmp            somewhere for the stdlib to fall back to, mounted
#                           noexec so it cannot become a place to run things.
#   --pids-limit            a thread per connection is how ThreadingHTTPServer
#                           works, and threads count here — this is the outer
#                           bound on a connection flood. The server's own
#                           MAX_CONNECTIONS (128) sits below it deliberately,
#                           so the process refuses connections itself well
#                           before the kernel starts refusing it threads.
#   --memory                bounds the same flood in the other dimension. The
#                           whole site is a few hundred KiB and Python's
#                           baseline is ~40 MiB, so 128m is roomy.
#
# There is no volume and no --user: nothing is persisted and nothing is
# bind-mounted from the host, so there is no file ownership to get right.
# (This is the one place it differs from WorldFlags, which has a progress
# volume that must stay owned by uid 1000.)
docker run -d \
  --name "${CONTAINER}" \
  --restart unless-stopped \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=8m \
  --pids-limit 512 \
  --memory 128m \
  -p "${BIND_ADDR:+${BIND_ADDR}:}${PORT}:8123" \
  "${IMAGE}" >/dev/null

cat <<EOF

✅ Rig Trainer is live → http://localhost:${PORT}

   It will keep running and restart automatically (on crash or reboot)
   until you explicitly stop it.

   Follow logs:   docker logs -f ${CONTAINER}
   Stop:          docker stop ${CONTAINER}
   Start again:   docker start ${CONTAINER}
   Remove:        docker rm -f ${CONTAINER}

   To play on a phone, open http://<this machine's LAN IP>:${PORT} on it.
   Stars and settings are kept in that browser, so each device keeps its
   own progress and there is nothing on the server to back up.
EOF
