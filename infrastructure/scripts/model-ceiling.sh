#!/bin/sh
# Shows or changes the limit per minute that one service principal has on a Databricks model
# service. Dev and prod share these services, and an update replaces the whole list of limits, so
# every other limit is sent back as it was read. Needs the Databricks CLI and jq.
#
# Usage: model-ceiling.sh SERVICE PRINCIPAL PROFILE CHANGE [--raise] [--apply]
#   SERVICE    such as system.ai.gpt-6-1-terra
#   PRINCIPAL  the service principal's application ID
#   PROFILE    the Databricks CLI profile
#   CHANGE     --set REQUESTS TOKENS   the new limit, where 0 0 blocks every call
#              --restore FILE          this principal's limit from a file an earlier run saved
#   --raise    allow a change that can let more through than now
#   --apply    send the change; without it, the script only shows it
#
# Each run first saves the service as it is to a new file that only you can read, in
# ${XDG_STATE_HOME:-$HOME/.local/state}/openjii/model-ceiling. It names other principals too.
set -eu

die() {
  echo "$*" >&2
  exit 1
}
usage() { die "$(sed -n 's/^# \{0,1\}//; /^Usage/,/--apply/p' "$0")"; }

[ $# -ge 5 ] || usage
service=$1 principal=$2 profile=$3
shift 3
case $1 in
  --set)
    [ $# -ge 3 ] || usage
    case "$2$3" in *[!0-9]*) die "Requests and tokens must be whole numbers." ;; esac
    [ -n "$2" ] && [ -n "$3" ] || usage
    change=$(jq -n --argjson requests "$2" --argjson tokens "$3" '{$requests, $tokens}')
    source=
    shift 3
    ;;
  --restore)
    source=$2 change=null
    [ -r "$source" ] || die "Cannot read $source."
    shift 2
    ;;
  *) usage ;;
esac
raise=false apply=false
for option in "$@"; do
  case $option in
    --raise) raise=true ;;
    --apply) apply=true ;;
    *) usage ;;
  esac
done

# Stops on anything but this service with an etag and a readable list of limits.
rules='
  def limits:
    if .name != "model-services/\($service)" then error("This is \(.name), not model-services/\($service).")
    elif (.etag | type) != "string" or .etag == "" then error("The service has no etag.")
    elif (.config | type) != "object" then error("The service has no config.")
    else .config.rate_limits
      | if . == null then []
        elif type == "array" and all(.[]; type == "object"
          and all(.requests, .tokens; . == null or (type == "number" and . >= 0))) then .
        else error("The limits are not a list this script can read.") end
    end;
  def is_ours: .key == "RATE_LIMIT_KEY_SERVICE_PRINCIPAL" and (.principal // "" | ascii_downcase) == ($principal | ascii_downcase)
    and .renewal_period == "RATE_LIMIT_RENEWAL_PERIOD_MINUTE";
  def ours: map(select(is_ours))
    | if length > 1 then error("This principal has more than one limit per minute.") else .[0] end;
  # The API means different things by zero, which refuses every call, and by no number at all.
  def is_unclear: . != null and .requests == null and .tokens == null;
  def is_block: . != null and (.requests == 0 or .tokens == 0);
  def amounts: [.requests, .tokens] | map(. // infinite);
  def words: if . == null then "no limit of its own"
    elif is_unclear then "unclear, a limit without any number"
    elif is_block then "blocked, 0 calls"
    else (if .renewal_period == "RATE_LIMIT_RENEWAL_PERIOD_HOUR" then "an hour" else "a minute" end) as $period
      | amounts | map(if isinfinite then "any number of" else tostring end)
      | "\(.[0]) requests and \(.[1]) tokens \($period)" end;
  # A limit of its own takes priority over these, so it can lift them.
  def inherited: map(select(.key == "RATE_LIMIT_KEY_USER_GROUP" or .key == "RATE_LIMIT_KEY_USER_DEFAULT"));
'
query() { jq --arg service "$service" --arg principal "$principal" "$@"; }

read_service() {
  databricks ai-gateway get-model-service "model-services/$service" --profile "$profile" -o json
}

now=$(read_service)
printf '%s' "$now" | query -e "$rules limits | ours | true" > /dev/null || die "Stopped. Nothing was changed."

umask 077
folder="${XDG_STATE_HOME:-$HOME/.local/state}/openjii/model-ceiling"
mkdir -p "$folder"
folder=$(cd "$folder" && pwd)
chmod 700 "$folder"
saved="$folder/$service.$(printf '%s' "$principal" | tr -c 'A-Za-z0-9-' _).$(date -u +%Y%m%dT%H%M%SZ).json"
# With -C the shell refuses to write over a file.
(set -C && printf '%s\n' "$now" > "$saved") || die "Stopped. Nothing was changed."

if [ -n "$source" ]; then
  change=$(query "$rules"'limits | ours
    | if is_unclear then error("The saved limit has no number, so it cannot be restored.") else . end' "$source") || die "Stopped. Nothing was changed."
fi

plan=$(query --argjson change "$change" "$rules"'
  limits as $all | ($all | ours) as $old | ($all | map(select(is_ours | not))) as $others
  | (if $change == null then null else {
      key: "RATE_LIMIT_KEY_SERVICE_PRINCIPAL", $principal,
      renewal_period: "RATE_LIMIT_RENEWAL_PERIOD_MINUTE"} + $change end) as $new
  | (if $old == null and $new != null then $others | inherited else [] end) as $lifted
  | {
      etag, now: ($old | words), new: ($new | words), others: ($others | length), had_none: ($all == []),
      lifted: ($lifted | map((if .key == "RATE_LIMIT_KEY_USER_GROUP" then "group \(.principal)" else "default" end)
        + ": " + words) | join("\n            ")),
      blocks: ($new | is_block),
      # A block never lets more through.
      raises: (($new | is_block | not) and ($lifted != [] or ($old | is_unclear)
        or ($old != null and ([$old, $new | amounts] | .[1][0] > .[0][0] or .[1][1] > .[0][1])))),
      body: {config: {rate_limits: ($others + [$new | values])}}
    }' "$saved") || die "Stopped. Nothing was changed."
field() { printf '%s' "$plan" | jq -r ".$1"; }

echo "Service:    $service"
echo "Principal:  $principal"
echo "Now:        $(field now)"
echo "New:        $(field new)"
if [ "$(field had_none)" = true ]; then
  echo "Others:     none, this service has no limits yet"
else
  echo "Others:     $(field others) kept as they are"
fi
[ -z "$(field lifted)" ] || echo "Overrides:  $(field lifted)"
echo "Saved:      $saved"

if [ "$(field raises)" = true ] && [ "$raise" = false ]; then
  die "Stopped. This can let more through than now. If that is what you want, add --raise."
fi
if [ "$apply" = false ]; then
  echo "Nothing was sent. Add --apply to send it."
  exit 0
fi

reply=$(databricks ai-gateway update-model-service "model-services/$service" config.rate_limits \
  --json "$(field body)" --etag "$(field etag)" --profile "$profile" -o json) ||
  die "The update failed. If someone else changed the service, run this again."
is_as_sent() {
  printf '%s' "$reply" | query -e --argjson plan "$plan" "$rules"'
    (limits | map(select(is_ours | not))) == ($plan.body.config.rate_limits | map(select(is_ours | not)))
    and (limits | ours | words) == $plan.new' > /dev/null 2>&1
}
is_as_sent || reply=$(read_service) || true
if ! is_as_sent; then
  shown=$(printf '%s' "$reply" | query -r "$rules limits | ours | words" 2> /dev/null) || shown=
  if [ "$(field blocks)" = true ] && [ "$shown" != "$(field new)" ]; then
    die "The block was sent but not confirmed. The service shows: ${shown:-nothing readable}. Check that a call is refused."
  fi
  die "Sent, but the service shows other limits than expected. Run this without --apply and look."
fi
echo "Done. To go back: --restore '$saved'"
