#!/usr/bin/env bash
set -euo pipefail

readonly image='anixio:stremio-config-object'
readonly rollback_image='anixio:stremio-config-object-rollback'
readonly project_dir='/opt/anixio'
readonly compose_file='/opt/anixio/compose.yaml'
readonly health_url='http://anixio:7000/manifest.json'
readonly health_attempts=15
readonly health_delay=2

status() {
  printf '%s\n' "$1"
}

compose_anixio() {
  docker compose --project-directory "$project_dir" -f "$compose_file" up -d --no-deps --force-recreate anixio >/dev/null 2>&1
}

check_health() {
  local attempt
  for ((attempt = 1; attempt <= health_attempts; attempt++)); do
    if docker exec caddy wget -q -O /dev/null "$health_url" >/dev/null 2>&1; then
      return 0
    fi
    sleep "$health_delay"
  done
  return 1
}

restore_previous() {
  docker image tag "$old_image_id" "$image" >/dev/null 2>&1 || return 1
  compose_anixio || return 1
  check_health
}

fail_after_switch() {
  if restore_previous; then
    docker image rm "$rollback_image" >/dev/null 2>&1 || true
    status 'deploy-anixio: failed; previous image restored'
  else
    status 'deploy-anixio: failed; rollback failed'
  fi
  exit 1
}

if (( $# != 0 )); then
  status 'deploy-anixio: arguments are not accepted'
  exit 64
fi

if ! old_image_id=$(docker image inspect --format '{{.Id}}' "$image" 2>/dev/null) || [[ -z "$old_image_id" ]]; then
  status 'deploy-anixio: current image unavailable'
  exit 1
fi

if ! docker image tag "$old_image_id" "$rollback_image" >/dev/null 2>&1; then
  status 'deploy-anixio: could not preserve current image'
  exit 1
fi

if ! load_output=$(docker load 2>/dev/null); then
  docker image tag "$old_image_id" "$image" >/dev/null 2>&1 || true
  docker image rm "$rollback_image" >/dev/null 2>&1 || true
  status 'deploy-anixio: image load failed'
  exit 1
fi

if ! grep -Fqx "Loaded image: $image" <<<"$load_output"; then
  docker image tag "$old_image_id" "$image" >/dev/null 2>&1 || true
  docker image rm "$rollback_image" >/dev/null 2>&1 || true
  status 'deploy-anixio: expected image tag missing'
  exit 1
fi

if ! new_image_id=$(docker image inspect --format '{{.Id}}' "$image" 2>/dev/null) || [[ -z "$new_image_id" ]]; then
  docker image tag "$old_image_id" "$image" >/dev/null 2>&1 || true
  docker image rm "$rollback_image" >/dev/null 2>&1 || true
  status 'deploy-anixio: expected image tag missing'
  exit 1
fi

if ! compose_anixio; then
  fail_after_switch
fi

if ! check_health; then
  fail_after_switch
fi

docker image rm "$rollback_image" >/dev/null 2>&1 || true
status 'deploy-anixio: deployed'
