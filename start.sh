#!/bin/sh
set -eu

# Compose supplies an external Redis. Render's single-instance demo uses loopback.
if [ "${LOCAL_REDIS:-false}" != true ]; then
    exec ./pollwave
fi

export REDIS_URL=redis://127.0.0.1:6379
redis-server --bind 127.0.0.1 --protected-mode yes --save "" --appendonly no \
    --dir /tmp --maxmemory 48mb --maxmemory-policy volatile-lru &
redis_pid=$!
./pollwave &
app_pid=$!

shutdown() {
    kill "$app_pid" "$redis_pid" 2>/dev/null || true
    wait || true
}
trap 'shutdown; exit 0' TERM INT
# Let the platform restart the service if either process exits.
wait -n || true
shutdown
exit 1
