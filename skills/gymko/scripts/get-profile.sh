#!/usr/bin/env bash
set -euo pipefail
: "${GYMKO_URL:?set GYMKO_URL}"
: "${GYMKO_TOKEN:?set GYMKO_TOKEN}"
curl --fail-with-body --silent --show-error -H "Authorization: Bearer ${GYMKO_TOKEN}" "${GYMKO_URL%/}/v1/me/profile"
