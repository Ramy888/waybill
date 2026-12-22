# Builds the five sites, serves them on their own origins, and runs the sponsor's Stage 1 check on each.
# Usage: bash scripts/stage1.sh [site ...]   (default: all five). Stops every server it started.
cd "$(dirname "$0")/.." && node build.mjs || exit 1
S=../vendor/agentic-web/skills/agentify-website/scripts/serve_site.mjs; pids=()
trap 'kill "${pids[@]}" 2>/dev/null; wait 2>/dev/null' EXIT
node $S dist/desk --port 8180 >/dev/null & pids+=($!)
for x in prairie:8181 warehouse:8182 impostor:8184; do node $S dist/${x%:*} --port ${x#*:} --open-as localhost >/dev/null & pids+=($!); done
node $S dist/harborline --host ::1 --port 8183 >/dev/null & pids+=($!)
u() { case $1 in desk) echo http://127.0.0.1:8180/;; prairie) echo http://localhost:8181/;; warehouse) echo http://localhost:8182/;; harborline) echo "http://[::1]:8183/";; impostor) echo http://localhost:8184/;; esac; }
for k in desk prairie warehouse harborline impostor; do for i in {1..80}; do curl -sgfo /dev/null "$(u $k)" && break; sleep 0.1; done; done
rc=0; for k in ${@:-desk prairie warehouse harborline impostor}; do
  echo "=== $k"; node ../vendor/agentic-web/conformance/check_site.mjs "$(u $k)" --local-site --scripted-only > "dist/stage1-$k.txt" 2>&1 || rc=1
  grep -E "^(FAIL|WARN)|^Result" "dist/stage1-$k.txt"
done; exit $rc
