#!/usr/bin/env bash
# Deploy the MediaDillo Milan instance on nuc (mustafar).
# Run ON nuc:  bash deploy.sh /path/to/env.milan
set -euo pipefail

REPO="https://github.com/emilianogiac/MediaDillo.git"
DEST="${DEST:-$HOME/MediaDillo}"
ENV_SRC="${1:-}"
HOST_LIB="/mnt/cinema"
PORT_APP=7731
PORT_DB=7732

die() {
    echo "ERROR: $*" >&2
    exit 1
}

[ -n "$ENV_SRC" ] || die "usage: bash deploy.sh /path/to/env.milan"
[ -f "$ENV_SRC" ] || die "env file not found: $ENV_SRC"

echo "==> checking prerequisites"
command -v docker >/dev/null || die "docker not installed"
docker compose version >/dev/null 2>&1 || die "docker compose plugin missing"
command -v git >/dev/null || die "git not installed"

mountpoint -q "$HOST_LIB" || die "$HOST_LIB is not mounted (check /etc/fstab)"
echo "    library mounted: $HOST_LIB"

for root in cartoni cartoni_3d cartoni_4k film film_3d film_4k \
    serie_tv serie_tv_4k serie_tv_incomplete \
    cartoni_tv cartoni_tv_incompleti cartoni_tv_nascosti; do
    [ -d "$HOST_LIB/$root" ] || echo "    WARNING: scan root missing on disk: $HOST_LIB/$root"
done

for p in "$PORT_APP" "$PORT_DB"; do
    if ss -tln | grep -q ":$p "; then
        die "port $p is already in use"
    fi
done
echo "    ports $PORT_APP and $PORT_DB free"

# TMDB key is mandatory — refuse to start with a placeholder
if ! grep -qE '^TMDB_API_KEY=.+' "$ENV_SRC"; then
    die "TMDB_API_KEY is empty in $ENV_SRC — set it before deploying"
fi

echo "==> fetching source"
if [ -d "$DEST/.git" ]; then
    git -C "$DEST" fetch --quiet origin
    git -C "$DEST" checkout --quiet main
    git -C "$DEST" pull --quiet --ff-only
    echo "    updated $DEST"
else
    git clone --quiet "$REPO" "$DEST"
    echo "    cloned into $DEST"
fi

echo "==> installing environment"
if [ -f "$DEST/.env" ]; then
    cp -a "$DEST/.env" "$DEST/.env.bak.$(date +%Y%m%d%H%M%S)"
    echo "    existing .env backed up"
fi
install -m 600 "$ENV_SRC" "$DEST/.env"

if grep -q '^DB_PASSWORD=__GENERATED__' "$DEST/.env"; then
    pw="$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-24)"
    tmp="$(mktemp)"
    chmod 600 "$tmp"
    sed "s|^DB_PASSWORD=__GENERATED__|DB_PASSWORD=${pw}|" "$DEST/.env" > "$tmp"
    mv "$tmp" "$DEST/.env"
    chmod 600 "$DEST/.env"
    echo "    generated DB_PASSWORD"
fi

echo "==> installing compose override"
ovr="$(cd "$(dirname "$0")" && pwd)/docker-compose.override.yml"
if [ -f "$ovr" ]; then
    install -m 644 "$ovr" "$DEST/docker-compose.override.yml"
    echo "    override installed (library bind -> $HOST_LIB)"
else
    echo "    WARNING: docker-compose.override.yml not found next to deploy.sh"
fi

echo "==> verifying resolved library bind"
cd "$DEST"
if ! docker compose config 2>/dev/null | grep -q "source: ${HOST_LIB}$"; then
    die "resolved compose bind is not ${HOST_LIB} - upstream may bind /mnt/nas:/mnt/nas; check docker-compose.override.yml"
fi
echo "    bind resolves to ${HOST_LIB}"

echo "==> building and starting"
cd "$DEST"
docker compose up -d --build

echo "==> waiting for health"
for _ in $(seq 1 60); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT_APP}/" || true)"
    if [ "$code" = "200" ]; then
        echo "    app responding on port ${PORT_APP}"
        break
    fi
    sleep 3
done

docker compose ps
echo
echo "Done. Open http://nuc:${PORT_APP}/ and run the first scan."
echo "Catalog export will be at http://nuc:${PORT_APP}/api/export/movies.csv"
