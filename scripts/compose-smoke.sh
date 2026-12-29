#!/bin/sh
# Smoke test of deploy/compose.yml (ci.yml, locally `just smoke-compose`):
# validates the production setup as an operator starts it from .env.example
# (the hub alone, ports 443 → 8443 and 80 → 8080, ROEDY_TLS=acme, no trusted
# proxy, the network roedy-apps; DNS-01 with deSEC only with a token),
# starts the hub and the example app with apps/e2e/compose.test.yml – the hub
# with the built-in TLS from a self-signed certificate (scripts/test-cert.sh) –
# and checks HTTPS with that certificate for the public host only, HSTS, the
# redirect and the ACME path on plain HTTP, the healthcheck over TLS and the
# network layout: the hub's internal listener reachable from the apps' network
# only, never published, the apps reachable from the apps' network only. Then
# that the example app stops by itself, and a backup and restore round trip
# with deploy/restore.sh. Needs no setup of the hub; needs curl, jq and openssl.
#
#   scripts/compose-smoke.sh
#
# Images: ROEDY_HUB_IMAGE (default roedy-hub:dev) and ROEDY_EXAMPLE_IMAGE
# (default roedy-hub-example:dev), built with `just image` and
# `just image-example`. Ports 127.0.0.1:8443 and 127.0.0.1:8080 must be free.
set -eu

cd "$(dirname "$0")/.."
# Every curl here talks to the local containers: never through a proxy from
# the environment (--connect-to does not bypass one). NO_PROXY=* covers the
# curl calls in `sh -c` as well.
export NO_PROXY='*' no_proxy='*'
# alpine as in the Dockerfile: wget from the apps' network.
# shellcheck disable=SC2016 # $BUILDPLATFORM is the Dockerfile's text
alpine=$(sed -n 's/^FROM --platform=$BUILDPLATFORM \(alpine:[^ ]*\) AS rootfs$/\1/p' Dockerfile)
[ -n "$alpine" ] || {
  echo "Smoke test failed: no alpine image in the Dockerfile" >&2
  exit 1
}

export ROEDY_PUBLIC_URL=https://localhost:8443
# The test certificate for compose.test.yml and the .env files, made below.
certs=$(mktemp -d)
export ROEDY_TEST_TLS_DIR="$certs"
remove_certs() { rm -rf "$certs"; }
trap remove_certs EXIT
# A project of its own: its volumes and networks never touch a deployment's
# (project roedy). The fixed container names would collide, so the test
# refuses to run next to one (see below) instead of replacing it.
project=roedy-smoke
compose() { docker compose -p "$project" -f deploy/compose.yml -f apps/e2e/compose.test.yml "$@"; }

fail() {
  echo "Smoke test failed: $*" >&2
  compose logs >&2 2>&1 || true
  exit 1
}
backup=
# The restore lock this run created itself, if any (never someone else's).
test_lock=
cleanup() {
  [ -z "$test_lock" ] || rmdir "$test_lock" 2>/dev/null || true
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  [ -z "$backup" ] || docker run --rm -v "$backup:/backup" "$alpine" sh -c 'rm -rf /backup/*' >/dev/null 2>&1 || true
}
check() { # <description> <command …>
  what=$1
  shift
  "$@" || fail "$what"
}

# Valid and without a warning, e.g. about a variable that is not set.
silent() { # <command …>
  if out=$("$@" 2>&1) && [ -z "$out" ]; then return; fi
  printf '%s\n' "$out" >&2
  return 1
}

# Production: compose.yml with .env.example as .env, only the two required
# settings filled in (ROEDY_PUBLIC_URL is, with an example).
sed 's/^ROEDY_ACME_AGREE_TOS=$/&true/' deploy/.env.example >"$certs/.env"
production() { # <.env file> <arguments for docker compose …>
  env_file=$1
  shift
  (cd deploy && env -u ROEDY_PUBLIC_URL docker compose --env-file "$env_file" "$@")
}
check "compose.yml with .env.example is valid" silent production "$certs/.env" config -q
check "compose.test.yml is valid" silent compose config -q
config=$(production "$certs/.env" config --format json)
services=$(printf '%s' "$config" | jq -r '.services | keys | join(" ")')
check "compose.yml runs the hub alone (actual: $services)" [ "$services" = roedy-hub ]
# Only the hub publishes, TCP 443 → 8443 and 80 → 8080; never 8081.
# "<service> [<host_ip>:]<published>:<target>/<protocol>" per published port.
ports_of='.services | to_entries[] | {name: .key, port: (.value.ports // [])[]} |
  "\(.name) \(if .port.host_ip then .port.host_ip + ":" else "" end)\(.port.published):\(.port.target)/\(.port.protocol // "tcp")"'
published=$(printf '%s' "$config" | jq -r "$ports_of" | sort | tr '\n' ' ')
check "only the hub publishes 443:8443 and 80:8080 (actual: $published)" \
  [ "$published" = "roedy-hub 443:8443/tcp roedy-hub 80:8080/tcp " ]
setting() { printf '%s' "$config" | jq -r ".services[\"roedy-hub\"].environment.$1 // \"\""; }
acme="$(setting ROEDY_TLS) $(setting ROEDY_ACME_AGREE_TOS)"
check "the hub gets its certificate by ACME, the terms accepted (actual: $acme)" [ "$acme" = "acme true" ]
check "the hub trusts no proxy (actual: $(setting ROEDY_TRUST_PROXY))" [ -z "$(setting ROEDY_TRUST_PROXY)" ]
# The Compose files of the apps name this network as external.
network=$(printf '%s' "$config" | jq -r '.networks.apps.name')
check "the apps' network is called roedy-apps (actual: $network)" [ "$network" = roedy-apps ]
check "the hub needs no capability" [ "$(printf '%s' "$config" | jq -c '.services["roedy-hub"].cap_add // []')" = "[]" ]
# DNS-01 with deSEC: off without a token. Once .env names its file, as in
# .env.example, the hub gets it as the secret desec_token; nothing else changes.
dns01_of='[(.services["roedy-hub"] | .environment.ROEDY_ACME_CHALLENGE, .environment.ROEDY_ACME_DNS_PROVIDER,
  .environment.ROEDY_DESEC_TOKEN_FILE, .secrets[].source), .secrets.desec_token.file] | join("|")'
others_of='del(.secrets, .services["roedy-hub"].environment["ROEDY_ACME_CHALLENGE", "ROEDY_ACME_DNS_PROVIDER",
  "ROEDY_DESEC_TOKEN_FILE"])'
dns01=$(printf '%s' "$config" | jq -r "$dns01_of")
check "no DNS-01 without a token (actual: $dns01)" [ "$dns01" = "|||desec_token|/dev/null" ]
sed 's|^ROEDY_DESEC_TOKEN_SECRET=$|&./desec_token|' "$certs/.env" >"$certs/dns01.env"
check "compose.yml with a deSEC token is valid" silent production "$certs/dns01.env" config -q
dns01_config=$(production "$certs/dns01.env" config --format json)
dns01=$(printf '%s' "$dns01_config" | jq -r "$dns01_of")
check "DNS-01 with deSEC, the token from its file (actual: $dns01)" \
  [ "$dns01" = "dns-01|desec|/run/secrets/desec_token|desec_token|$PWD/deploy/desec_token" ]
check "DNS-01 changes nothing else" \
  [ "$(printf '%s' "$dns01_config" | jq -S "$others_of")" = "$(printf '%s' "$config" | jq -S "$others_of")" ]

test_published=$(compose config --format json | jq -r "$ports_of" | sort | tr '\n' ' ')
check "the test setup publishes the hub on loopback only (actual: $test_published)" \
  [ "$test_published" = "roedy-hub 127.0.0.1:8080:8080/tcp roedy-hub 127.0.0.1:8443:8443/tcp " ]

for container in roedy-hub roedy-hub-example; do
  if docker container inspect "$container" >/dev/null 2>&1 &&
    [ "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$container")" != "$project" ]; then
    echo "Smoke test not run: container $container exists outside this test; remove it or run the test elsewhere" >&2
    exit 1
  fi
done
trap 'cleanup; remove_certs' EXIT
cleanup
scripts/test-cert.sh "$certs" localhost || fail "no test certificate (openssl missing?)"
compose up -d --wait --wait-timeout 60 || fail "the services did not start"

# The healthcheck speaks TLS with the public host as server name.
check "roedy-hub healthy with TLS" [ "$(docker inspect -f '{{.State.Health.Status}}' roedy-hub)" = healthy ]

# HTTPS at 127.0.0.1:8443 as https://localhost:8443, trusting only the test
# certificate.
url=$ROEDY_PUBLIC_URL
https() { curl --cacert "$certs/cert.pem" "$@"; }
has() { printf '%s' "$1" | grep -qi -- "$2"; }
i=0
until https -fsS -o /dev/null "$url/readyz" 2>/dev/null; do
  i=$((i + 1))
  [ "$i" -le 30 ] || fail "no /readyz over HTTPS after 30 s"
  sleep 1
done
check "/readyz over HTTPS" has "$(https -fsS "$url/readyz" || true)" '"ok"'
check "the web app over HTTPS" has "$(https -fsS "$url/login" || true)" '<html'
check "the hub's CSP over HTTPS" has "$(https -fsS -D - -o /dev/null "$url/" || true)" '^content-security-policy: '
check "HSTS over HTTPS" has "$(https -fsS -D - -o /dev/null "$url/" || true)" '^strict-transport-security: max-age=31536000'
check "no certificate for another server name" sh -c "! curl -sk -o /dev/null --connect-to other.example.test:443:127.0.0.1:8443 https://other.example.test/healthz"
check "no internal API over HTTPS" sh -c "! curl -sk '$url/internal/v1/jwks' | grep -q '\"keys\"'"

# Plain HTTP at 127.0.0.1:8080: only the redirect and ACME HTTP-01.
for target in "/" "/login?next=%2Fhub%2Fadmin" "/api/v1/session" "/readyz" "/example/healthz"; do
  actual=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "http://127.0.0.1:8080$target" || true)
  check "HTTP $target → 308 $url$target (actual: $actual)" [ "$actual" = "308 $url$target" ]
done
check "HTTP: the ACME challenge path is answered, not redirected" \
  [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/.well-known/acme-challenge/smoke-test-token)" = 404 ]

# Published: the hub's 8443 and 8080, nothing else – never its internal 8081.
ports=$(docker port roedy-hub | sort | tr '\n' ' ')
check "the hub publishes 8080 and 8443 only (actual: $ports)" \
  [ "$ports" = "8080/tcp -> 127.0.0.1:8080 8443/tcp -> 127.0.0.1:8443 " ]
check "roedy-hub-example publishes no port" [ -z "$(docker port roedy-hub-example)" ]

# The apps' network reaches the example app and the hub's internal listener; a
# container outside it reaches neither, not even at the hub's address there.
hub_ip=$(docker inspect -f "{{(index .NetworkSettings.Networks \"${project}_apps\").IPAddress}}" roedy-hub)
check "the hub has its fixed address on the apps' network (actual: $hub_ip)" [ "$hub_ip" = 172.30.240.254 ]
check "the apps' network reaches the example app" \
  docker run --rm --network "${project}_apps" "$alpine" wget -q -T 5 -O /dev/null http://roedy-hub-example:8080/example/healthz
check "the apps' network reaches the internal listener" sh -c \
  "docker run --rm --network '${project}_apps' '$alpine' wget -q -T 5 -O - http://roedy-hub:8081/internal/v1/jwks | grep -q '\"keys\"'"
check "outside the apps' network the internal listener is unreachable" sh -c \
  "! docker run --rm '$alpine' wget -q -T 5 -O /dev/null http://$hub_ip:8081/internal/v1/jwks"
example_ip=$(docker inspect -f "{{(index .NetworkSettings.Networks \"${project}_apps\").IPAddress}}" roedy-hub-example)
check "outside the apps' network the example app is unreachable" sh -c \
  "! docker run --rm '$alpine' wget -q -T 5 -O /dev/null http://$example_ip:8080/example/healthz"
check "the example app is running" [ "$(docker inspect -f '{{.State.Running}}' roedy-hub-example)" = true ]

# As process 1 of its container the example app has to handle SIGTERM itself;
# otherwise Docker kills it after 10 s (exit code 137).
compose stop roedy-hub-example >/dev/null
stopped=$(docker inspect -f '{{.State.ExitCode}}' roedy-hub-example)
check "the example app stops by itself (exit code: $stopped)" [ "$stopped" = 0 ]

# Backup and restore as in docs/ops.md, with deploy/restore.sh: the setup token
# lives in the database, so it shows which database the hub runs on.
volume="${project}_roedy-hub-data"
backup=$(mktemp -d)
token() { docker exec roedy-hub roedy-hub setup-token | sed -n 's/^Setup-Token: //p'; }
healthy() {
  i=0
  until [ "$(docker inspect -f '{{.State.Health.Status}}' roedy-hub)" = healthy ]; do
    i=$((i + 1))
    [ "$i" -le 30 ] || fail "roedy-hub not healthy after 30 s"
    sleep 1
  done
}
restore() { (cd deploy && COMPOSE_PROJECT_NAME="$project" ROEDY_HUB_VOLUME="$volume" ./restore.sh "$@"); }
original=$(token)
check "setup token before the backup" [ -n "$original" ]
compose stop roedy-hub >/dev/null
docker run --rm -v "$volume:/data:ro" -v "$backup:/backup" "$alpine" \
  tar -czf /backup/hub.tar.gz -C /data --exclude=./secret.key --exclude=./backups .
# A backup of the hub's own, which the restore leaves in place.
docker run --rm -v "$volume:/data" "$alpine" sh -c 'mkdir -p /data/backups && echo kept >/data/backups/marker'
# Another database: the hub starts with a new token.
docker run --rm -v "$volume:/data" "$alpine" sh -c 'rm -f /data/roedy.sqlite3 /data/roedy.sqlite3-wal /data/roedy.sqlite3-shm'
compose start roedy-hub >/dev/null
healthy
other=$(token)
check "setup token of the new database" [ -n "$other" ]
check "a new database after removing it" [ "$other" != "$original" ]
# A damaged archive is refused, the data stays as it was.
mkdir "$backup/bad"
head -c 4096 /dev/urandom >"$backup/bad/roedy.sqlite3"
tar -czf "$backup/bad.tar.gz" -C "$backup/bad" .
if out=$(restore "$backup/bad.tar.gz" 2>&1); then
  fail "restore.sh accepted a damaged archive"
fi
printf '%s\n' "$out"
check "restore.sh refuses a damaged archive" sh -c "printf '%s' \"\$1\" | grep -q 'missing or damaged'" sh "$out"
check "the hub stays stopped after a failed restore" [ "$(docker inspect -f '{{.State.Running}}' roedy-hub)" = false ]
compose start roedy-hub >/dev/null
healthy
check "the data is unchanged after a failed restore" [ "$(token)" = "$other" ]
# The backup restores the original database.
check "restore.sh restores the backup" restore "$backup/hub.tar.gz"
healthy
check "the original database after the restore" [ "$(token)" = "$original" ]
check "the hub's backups stay after the restore" \
  docker run --rm -v "$volume:/data:ro" "$alpine" grep -q kept /data/backups/marker
# One restore at a time: a held lock refuses a second one before any change.
mkdir deploy/.roedy-restore.lock
test_lock=deploy/.roedy-restore.lock
if out=$(restore --recover 2>&1); then
  fail "restore.sh ran while the lock was held"
fi
rmdir "$test_lock"
test_lock=
check "restore.sh refuses to run while locked" sh -c "printf '%s' \"\$1\" | grep -q 'another restore'" sh "$out"
check "the hub keeps running when refused" [ "$(docker inspect -f '{{.State.Running}}' roedy-hub)" = true ]
check "restore.sh --recover with nothing to recover" restore --recover
healthy

echo "Compose smoke test passed"
