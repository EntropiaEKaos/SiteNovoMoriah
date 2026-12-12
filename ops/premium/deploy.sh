#!/usr/bin/env bash
# Run only on the dedicated Moriah Premium host. No production deployment.
set -Eeuo pipefail
umask 077
ROOT=/opt/moriah-premium
REPO=https://github.com/EntropiaEKaos/SiteNovoMoriah.git
BRANCH=engineering/admin-revamp-2
APP=moriah-premium-demo-app
DB=moriah-premium-demo-db
NET=moriah-premium-demo
HOST=https://premium.moriahpousada.com
IMAGE=moriah-premium-release
SOURCE="$ROOT/auto-source"
MODE=${1:---check}
[[ "$MODE" == --check || "$MODE" == --deploy ]] || exit 2
mkdir -p "$ROOT/releases" "$ROOT/backups"
exec 9>"$ROOT/premium-deploy.lock"
flock -n 9 || { echo "Another Premium release is in progress."; exit 0; }
# The real-data cutover is intentionally a manual operation. Do not recreate the app
# using the demo database while homologation is marked as active or being prepared.
if [[ -e "$ROOT/homologation.lock" ]]; then
  echo "Real-data homologation is locked for manual release; leaving current container untouched."; exit 0
fi
current=$(docker inspect --format '{{.Config.Image}}' "$APP")
current=${current##*:}
[[ "$current" =~ ^[a-f0-9]{40}$ ]] || { echo "Current image is not revision-tagged; manual review required."; exit 1; }
[[ "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$APP")" == "$NET" ]] || exit 1
docker port "$APP" 3000/tcp | grep -Fxq 127.0.0.1:3007 || exit 1
docker inspect --format '{{.State.Running}}' "$DB" | grep -Fxq true || exit 1
test -s "$ROOT/session.env"
sha=$(git ls-remote "$REPO" "refs/heads/$BRANCH" | awk 'NR==1 {print $1}')
[[ "$sha" =~ ^[a-f0-9]{40}$ ]] || exit 1
echo "Current: $current | Candidate: $sha"
if [[ "$sha" == "$current" ]]; then echo "Already current."; exit 0; fi
runs=$(mktemp "$ROOT/ci.XXXXXX")
trap 'rm -f "$runs"' EXIT
curl -fsS --connect-timeout 10 --max-time 30 "https://api.github.com/repos/EntropiaEKaos/SiteNovoMoriah/actions/runs?head_sha=$sha&per_page=100" > "$runs"
if ! python3 - "$runs" "$sha" <<'PY'
import json,sys
expected={"CI","Moriah Certification","Hostel PostgreSQL Certification","Feature Certification","AWS container candidate"}
runs=json.load(open(sys.argv[1])).get("workflow_runs",[])
latest={}
for run in sorted(runs,key=lambda x:x.get("created_at",""),reverse=True):
    if run.get("head_sha")==sys.argv[2] and run.get("event") in ("pull_request","push"):
        latest.setdefault(run["name"],run)
for name in sorted(expected):
    r=latest.get(name,{})
    print(name, r.get("status","missing"),r.get("conclusion"))
if not all(latest.get(n,{}).get("conclusion")=="success" and latest[n].get("status")=="completed" for n in expected):
    sys.exit(1)
PY
then echo "Candidate has not passed all gates; leaving current version online."; exit 0; fi
if [[ "$MODE" == --check ]]; then echo "CI gates passed; no deployment requested."; exit 0; fi
[[ $(df -Pk "$ROOT" | awk 'NR==2 {print $4}') -ge 20971520 ]] || { echo "Less than 20 GiB free; build deferred."; exit 1; }
[[ $(awk '/MemAvailable:/ {print $2}' /proc/meminfo) -ge 3500000 ]] || { echo "Insufficient free memory; build deferred."; exit 0; }
if [[ -f "$ROOT/failed-revision" && "$(cat "$ROOT/failed-revision")" == "$sha" ]]; then echo "Previously failed revision; manual review required."; exit 0; fi
if [[ ! -d "$SOURCE/.git" ]]; then git clone --no-checkout --single-branch --branch "$BRANCH" "$REPO" "$SOURCE"; fi
git -C "$SOURCE" fetch origin "$BRANCH"
git -C "$SOURCE" checkout --detach "$sha"
# Migrations are intentionally manual; no automatic schema changes.
if ! git -C "$SOURCE" diff --quiet "$current" "$sha" -- prisma/schema.prisma prisma/migrations; then
  echo "Schema or migration change: manual deployment required."; exit 1
fi
tag="$IMAGE:$sha"
if ! docker image inspect "$tag" >/dev/null 2>&1; then
  if ! docker build --build-arg NEXT_PUBLIC_SITE_URL="$HOST" -t "$tag" "$SOURCE"; then
    printf '%s\n' "$sha" > "$ROOT/failed-revision"; exit 1
  fi
fi
# Verify that candidate has not become obsolete during compilation.
[[ "$(git ls-remote "$REPO" "refs/heads/$BRANCH" | awk 'NR==1 {print $1}')" == "$sha" ]] || { echo "Newer revision exists; skip promotion."; exit 0; }
docker exec "$DB" pg_dump -U postgres -Fc moriah_demo > "$ROOT/backups/auto-$sha.dump"
test -s "$ROOT/backups/auto-$sha.dump"
backup="moriah-premium-autorelease-rollback-$(date +%s)"
rollback() {
  trap - ERR
  echo "Deployment failed. Restoring $backup."
  docker rm -f "$APP" >/dev/null 2>&1 || true
  docker rename "$backup" "$APP"
  docker start "$APP"
  printf '%s\n' "$sha" > "$ROOT/failed-revision"
  exit 1
}
# Keep the previous container, not just its image.
docker stop "$APP"
if ! docker rename "$APP" "$backup"; then docker start "$APP"; exit 1; fi
trap rollback ERR
docker run -d --name "$APP" --restart unless-stopped --network "$NET" \
  -p 127.0.0.1:3007:3000 --env-file "$ROOT/session.env" \
  -e DATABASE_URL=postgresql://postgres@moriah-premium-demo-db:5432/moriah_demo \
  -e DIRECT_URL=postgresql://postgres@moriah-premium-demo-db:5432/moriah_demo \
  -e NEXT_PUBLIC_SITE_URL="$HOST" "$tag"
ok=0
for i in $(seq 1 30); do
  if curl -fsS --max-time 4 http://127.0.0.1:3007/api/health | python3 -c 'import json,sys;x=json.load(sys.stdin);assert x.get("ok") and x.get("database")=="up"'; then ok=1; break; fi
  sleep 2
done
[[ "$ok" == 1 ]]
curl -fsS --max-time 10 "$HOST/api/health" | python3 -c 'import json,sys;x=json.load(sys.stdin);assert x.get("ok") and x.get("database")=="up"'
trap - ERR
echo "Premium deployed successfully: $sha"
# Retention only for artifacts owned by this automation; never system-wide prune.
mapfile -t backups < <(docker ps -a --filter status=exited --format '{{.Names}}' | grep -E '^moriah-premium-autorelease-rollback-[0-9]+$' | sort -r || true)
for old in "${backups[@]:2}"; do docker rm "$old" || true; done
mapfile -t tags < <(docker images "$IMAGE" --format '{{.Repository}}:{{.Tag}}' | grep -E '^moriah-premium-release:[a-f0-9]{40}$' || true)
for old in "${tags[@]:3}"; do [[ "$old" == "$tag" ]] || docker image rm "$old" || true; done
# Preserve manual backups. Retain the latest three automated dumps.
mapfile -t dumps < <(find "$ROOT/backups" -maxdepth 1 -type f -name 'auto-*.dump' -printf '%T@ %p\n' | sort -nr | cut -d' ' -f2-)
for old in "${dumps[@]:3}"; do rm -- "$old"; done
