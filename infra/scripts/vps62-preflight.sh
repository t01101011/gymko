#!/usr/bin/env bash
set -euo pipefail
# Read-only by design: no systemctl restart/reload, package install, file write, or firewall mutation.
printf '%s\n' '== host ==' "$(hostname)"
printf '%s\n' '== capacity =='
df -h /
free -h
printf '%s\n' '== listening ports =='
ss -lntup
printf '%s\n' '== docker status =='
docker info --format '{{.ServerVersion}} {{.DockerRootDir}}' 2>/dev/null || printf '%s\n' 'docker unavailable'
printf '%s\n' '== caddy/nginx units (read only) =='
systemctl is-active caddy nginx 2>/dev/null || true
printf '%s\n' 'preflight complete; review before choosing a route or port'
