#!/usr/bin/env bash
# curl.sh - one set with curl alone: make an upload, send the video, start the set, wait, print the answer.
#
#   FITNDEX_API_KEY=fx_live_... bash curl.sh squat.mov squat
#
# The answer is the set as JSON. If it has "lift_check", the set asks which lift it was:
#   curl -X POST "$API/v1/sets/<id>/lift" -H "Authorization: Bearer $FITNDEX_API_KEY" -H "Content-Type: application/json" -d '{"lift":"deadlift"}'
set -euo pipefail
API="${FITNDEX_API_URL:-https://api.fitndex.com}"
KEY="${FITNDEX_API_KEY:?Set FITNDEX_API_KEY to your key first.}"
FILE="${1:?Like this: bash curl.sh squat.mov squat}"; LIFT="${2:?Like this: bash curl.sh squat.mov squat}"
case "${FILE##*.}" in mov|MOV) TYPE=mov; CT=video/quicktime;; *) TYPE=mp4; CT=video/mp4;; esac
field() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p"; }        # one text field from the API's JSON, without jq

# 1. make an upload
up=$(curl -sS -X POST "$API/v1/uploads" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d "{\"type\":\"$TYPE\"}")
video=$(field video <<<"$up"); url=$(field url <<<"$up")
[ -n "$video" ] && [ -n "$url" ] || { echo "$up" >&2; exit 1; }

# 2. send the video to the upload link (no key on this one), trying again if the connection breaks
curl -sS --fail --retry 4 --retry-delay 2 -T "$FILE" -H "Content-Type: $CT" "$url" >/dev/null

# 3. start the set
set=$(curl -sS -X POST "$API/v1/sets" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d "{\"video\":\"$video\",\"lift\":\"$LIFT\"}")
id=$(field id <<<"$set")
[ -n "$id" ] || { echo "$set" >&2; exit 1; }

# 4. read it every two seconds until it is done or failed
while :; do
  case "$(field status <<<"$set")" in queued|running) sleep "${FITNDEX_POLL_S:-2}";; *) break;; esac
  set=$(curl -sS "$API/v1/sets/$id" -H "Authorization: Bearer $KEY")
done
echo "$set"
