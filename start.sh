#!/bin/sh
set -eu

# Accept a pasted dotenv line or quoted value without logging the secret.
if [ -n "${MONGO_URI:-}" ]; then
    MONGO_URI=$(printf '%s' "$MONGO_URI" | sed -e 's/^[[:space:]]*//' \
        -e 's/^MONGO_URI=[[:space:]]*//' -e 's/[[:space:]]*$//' \
        -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/")
    export MONGO_URI
fi

# Compose supplies an external Redis. Render's single-instance demo uses loopback.
if [ "${LOCAL_REDIS:-false}" != true ]; then
    exec ./pollwave
fi

case "${MONGO_URI:-}" in
    mongodb://*|mongodb+srv://*) ;;
    *) echo "Set MONGO_URI in Render Environment to the MongoDB driver connection string." >&2; exit 1 ;;
esac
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
# BusyBox wait -n can miss a child that exits during startup.
while kill -0 "$app_pid" 2>/dev/null && kill -0 "$redis_pid" 2>/dev/null; do
    sleep 1
done
shutdown
exit 1
