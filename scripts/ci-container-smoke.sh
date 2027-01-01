#!/usr/bin/env bash
# This job uses only an isolated Docker network and a disposable database.
set -euo pipefail
suffix="$$"
network="bridgepoint-ci-$suffix"
database="bridgepoint-ci-db-$suffix"
web="bridgepoint-ci-web-$suffix"
image="bridgepoint-ci:$suffix"
cleanup() {
  docker rm -f "$web" "$database" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker build --tag "$image" .
docker network create "$network"
docker run -d --name "$database" --network "$network" \
  -e POSTGRES_DB=bridgepoint -e POSTGRES_PASSWORD=ephemeral postgres:16-alpine
ready=no
for attempt in {1..35}; do
  if docker exec "$database" pg_isready -h 127.0.0.1 -U postgres -d bridgepoint >/dev/null; then
    ready=yes
    break
  fi
  sleep 1
done
test "$ready" = yes
db_url="postgresql://postgres:ephemeral@$database:5432/bridgepoint?connect_timeout=3"
docker run --rm --network "$network" \
  -e DATABASE_URL="$db_url" -e DIRECT_URL="$db_url" "$image" npm run prisma:prod:migrate
docker run --rm --network "$network" \
  -e DATABASE_URL="$db_url" -e DIRECT_URL="$db_url" "$image" \
  ./node_modules/.bin/prisma migrate diff --from-schema-datasource prisma-postgres/schema.prisma \
    --to-schema-datamodel prisma-postgres/schema.prisma --exit-code
docker run -d --name "$web" --network "$network" -p 127.0.0.1::3000 \
  -e DATABASE_URL="$db_url" -e DIRECT_URL="$db_url" \
  -e SHOPIFY_APP_URL=https://bridgepoint-ci.example.com \
  -e SHOPIFY_API_KEY=fixture -e SHOPIFY_API_SECRET=fixture \
  -e SUPPORT_URL=mailto:fixture@bridgepoint-ci.dev "$image"
origin="http://$(docker port "$web" 3000/tcp)"
ready=no
for attempt in {1..35}; do
  if curl --silent --fail --max-time 5 "$origin/readyz" | grep -Fq '"ready"'; then
    ready=yes
    break
  fi
  sleep 1
done
if [ "$ready" != yes ]; then docker logs "$web"; exit 1; fi
curl -fsS "$origin/healthz" | grep -Fq '"ok"'
curl -fsS "$origin/privacy-policy.html" | grep -Fq 'href="/support"'
curl -fsS "$origin/terms-of-service.html" | grep -Fq 'href="/support"'
curl -fsS "$origin/support" | grep -Fq 'mailto:fixture@bridgepoint-ci.dev'
