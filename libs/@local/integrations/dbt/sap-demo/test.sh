#!/usr/bin/env bash
# Live test. Only a newly created database is migrated. The existing app, its
# service secret, and its Graph port are not used. No ontology or entity seed.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
bin="$(git rev-parse --show-toplevel)/target/debug"
[[ -x $bin/hash-graph && -x $bin/hash-integrations ]] || {
  echo 'Build hash-graph and hash-integrations first' >&2; exit 1;
}
export HASH_INTEGRATIONS_BIN="$bin/hash-integrations" HASH_GRAPH_LOG_CONSOLE_LEVEL=error
mkdir -p work
case ${1:-} in
  --fixture)
    sandbox=$(mktemp -d "$PWD/work/graph-fixture.XXXXXXXX")
    cp -R demo.sh dbt_project.yml profiles.yml export.sql viewer.html *.jq checks fixtures macros models tests "$sandbox/"
    cd "$sandbox"
    mkdir work
    lake() { duckdb -no-agent -bail 'ducklake:work/sap.ducklake' "$@"; }
    lake <fixtures/bronze.sql >/dev/null
    ./demo.sh transform ;;
  '') [[ -s work/published.json ]] || { echo 'Run ./demo.sh run first' >&2; exit 1; } ;;
  *) echo 'Usage: ./test.sh [--fixture]' >&2; exit 2 ;;
esac
container=${POSTGRES_CONTAINER:-hash-postgres-1}
port=${TEST_GRAPH_PORT:-4407}
[[ $port =~ ^[1-9][0-9]{3,4}$ && $port -lt 65535 && $port != 4000 ]] || exit 1
export HASH_GRAPH_TYPE_FETCHER_HOST=127.0.0.1 HASH_GRAPH_TYPE_FETCHER_PORT=$((port + 1))
db=graph_sap_test_$(openssl rand -hex 6)
dir=work/$db
mkdir "$dir"
echo "Database: $db; logs: $PWD/$dir"
pg() { docker exec -i "$container" psql -X -v ON_ERROR_STOP=1 -At -U postgres -d "$1" -c "$2"; }
pg postgres "create database $db template template0"
pg "$db" "revoke all on database $db from public; grant connect on database $db to graph;
  alter default privileges grant usage on schemas to graph;
  alter default privileges grant select, insert, update, delete on tables to graph;" >/dev/null
export HASH_GRAPH_PG_HOST=127.0.0.1 HASH_GRAPH_PG_DATABASE=$db HASH_GRAPH_PG_PORT=5432
HASH_GRAPH_PG_PASSWORD=$(docker exec "$container" printenv POSTGRES_PASSWORD)
export HASH_GRAPH_PG_PASSWORD
HASH_GRAPH_PG_USER=postgres "$bin/hash-graph" migrate >"$dir/migrate.log" 2>&1
counts() {
  pg "$db" 'select (select count(*) from ontology_ids), (select count(*) from entity_ids),
    (select count(*) from entity_editions), (select count(*) from entity_has_left_entity),
    (select count(*) from entity_has_right_entity)'
}
initial=$(counts)
echo "Before (types|IDs|editions|left|right): $initial"
[[ $initial == '0|0|0|0|0' ]]
HASH_GRAPH_PG_PASSWORD=$(docker exec "$container" printenv HASH_GRAPH_PG_PASSWORD)
HASH_SERVICE_SECRET=$(openssl rand -hex 32)
export HASH_SERVICE_SECRET
export HASH_GRAPH_PG_USER=graph HASH_GRAPH_SERVICE_SECRET=$HASH_SERVICE_SECRET
export HASH_GRAPH_RPC_ENABLED=false HASH_GRAPH_EMBED_ADMIN=false HASH_GRAPH_EMBED_TYPE_FETCHER=true
export HASH_TEMPORAL_SERVER_HOST='' HASH_GRAPH_SKIP_EMBEDDING_CREATION=true HASH_GRAPH_SKIP_LINK_VALIDATION=false
# This test Graph does not own hash.ai or blockprotocol.org. Their definitions
# must come from the publication via the external ontology endpoints.
export HASH_GRAPH_ALLOWED_URL_DOMAIN_PATTERN='http://localhost:3000/@(?P<shortname>[\w-]+)/types/(?P<kind>data-type|property-type|entity-type)/[\w\-_%]+/'
"$bin/hash-graph" server --api-host 127.0.0.1 --api-port "$port" >"$dir/server.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true' EXIT
url=http://127.0.0.1:$port
for _ in {1..100}; do
  kill -0 "$server" 2>/dev/null || { tail -15 "$dir/server.log" >&2; exit 1; }
  if curl --noproxy '*' -fsS "$url/health" >/dev/null 2>&1; then break; fi
  sleep .2
done
curl --noproxy '*' -fsS "$url/health" >/dev/null
api() {
  printf 'Authorization: HASH-Service %s\n' "$HASH_SERVICE_SECRET" | curl --noproxy '*' --fail-with-body -sS \
    --header @- -H 'Content-Type: application/json' "$url/$1" "${@:2}"
}
system=$(api actors/machine/identifier/system/h | jq -er .)
api actors/user -H "X-Authenticated-User-Actor-Id: $system" -d '{"registrationComplete":true}' >"$dir/user.json"
HASH_WEB_ID=$(jq -er .userId "$dir/user.json")
HASH_ACTOR_ID=$(jq -er .machineId "$dir/user.json")
export HASH_WEB_ID HASH_ACTOR_ID HASH_GRAPH_HTTP_PORT=$port
for action in 'DELETE member' 'POST administrator'; do
  api "actor-groups/$HASH_WEB_ID/roles/${action#* }/actors/$HASH_ACTOR_ID" \
    -H "X-Authenticated-User-Actor-Id: $HASH_WEB_ID" -X "${action% *}" >/dev/null
done
[[ $(counts) == "$initial" ]]
./demo.sh send-local | tee "$dir/send.json"
after=$(counts)
echo "After (types|IDs|editions|left|right): $after"
expected=$(jq -r '.counts | [.ontology, .entities + .links, .entities + .links, .links, .links] | join("|")' work/published.json)
[[ $after == "$expected" ]]
./demo.sh send-local | tee "$dir/replay.json"
jq -e '.created == 0 and .patched == 0 and .archived == 0 and .provisioned == 0' "$dir/replay.json" >/dev/null
[[ $(counts) == "$after" ]]
if [[ ${1:-} == --fixture ]]; then
  # Mutations only affect the private fixture catalog and the newly created web.
  lake -c "update bronze.vbak set netwr=111.22, auart='' where vbeln='1000000001'" >/dev/null
  ./demo.sh transform
  if ./demo.sh verify-local >"$dir/diff.log" 2>&1 || ! grep -q '1 changed' "$dir/diff.log"; then
    echo 'Verification did not detect the changed order' >&2; exit 1
  fi
  ./demo.sh send-local | tee "$dir/patch.json"
  jq -e '.patched == 1 and .created == 0' "$dir/patch.json" >/dev/null
  lake -c "delete from bronze.vbak where vbeln='1000000002'" >/dev/null
  ./demo.sh transform
  if ./demo.sh send-local >"$dir/refused.log" 2>&1 || ! grep -q 'stale records' "$dir/refused.log"; then
    echo 'Expected missing rows to require explicit archival' >&2; exit 1
  fi
  "$bin/hash-integrations" deliver --catalog work/sap.ducklake --publication work/published.json \
    --instance sap-mock --archive-missing | tee "$dir/archive.json"
  jq -e '.archived > 1 and .created == 0' "$dir/archive.json" >/dev/null
  ./demo.sh verify-local
fi
echo "Verified clean delivery and replay. Stopping Graph; retained $db for inspection."
