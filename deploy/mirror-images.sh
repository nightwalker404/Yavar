#!/usr/bin/env bash
set -euo pipefail

# Pull upstream images once and push them to a local or mirror Docker registry.
REGISTRY="${1:-localhost:5000}"
IMAGES=(
  "postgres:16-alpine"
  "nginx:1.27-alpine"
  "python:3.12-slim"
  "node:20-alpine"
)

for img in "${IMAGES[@]}"; do
  docker pull "$img"
  docker tag "$img" "${REGISTRY}/${img}"
  docker push "${REGISTRY}/${img}"
done

echo "Mirrored images to ${REGISTRY}/. Set REGISTRY_PREFIX=${REGISTRY}/ in .env"
