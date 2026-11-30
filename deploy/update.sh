#!/bin/sh
# Pulls the latest image from GitHub and restarts the container if there is a new one.
set -eu
cd "$(dirname "$0")/.."

if docker compose version >/dev/null 2>&1; then
  COMPOSE="docker compose"
else
  COMPOSE="docker-compose"
fi

$COMPOSE pull --quiet
$COMPOSE up -d --remove-orphans # only restarts if the image changed
docker image prune -f >/dev/null # clean up old image versions
