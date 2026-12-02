#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."

destination=${1:-backups}
mkdir -p "$destination"
staging=$(mktemp -d "$destination/.partial.XXXXXX")
compose=(docker compose -f docker-compose.yml -f docker-compose.production.yml)
running=$("${compose[@]}" ps --status running --services backend worker)
readarray -t writers < <(printf '%s\n' "$running" | sed '/^$/d')

resume() {
    if (("${#writers[@]}")); then
        "${compose[@]}" start "${writers[@]}"
    fi
}
trap resume EXIT

if (("${#writers[@]}")); then
    "${compose[@]}" stop "${writers[@]}"
fi
"${compose[@]}" exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' >"$staging/postgres.dump"
"${compose[@]}" run --rm --no-deps -T --entrypoint tar backend -C /app/data/uploads -czf - . >"$staging/uploads.tar.gz"
(
    cd "$staging"
    sha256sum postgres.dump uploads.tar.gz > SHA256SUMS
)
backup="$destination/$(date -u +%Y%m%dT%H%M%SZ)-${staging##*.}"
mv "$staging" "$backup"
printf '%s\n' "$backup"
