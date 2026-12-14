#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 || ! -r "$1" ]]; then
  printf '%s\n' 'Deployment failed; remote details suppressed.'
  exit 0
fi

output_file=$1
if grep -Eiq 'Could not resolve hostname|Temporary failure in name resolution|Name or service not known' "$output_file"; then
  status='Deployment failed: host resolution; remote details suppressed.'
elif grep -Eiq 'Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED|No .*host key is known|Offending .*key' "$output_file"; then
  status='Deployment failed: host key verification; remote details suppressed.'
elif grep -Eiq 'Load key .*error in libcrypto|invalid format|Permission denied \(publickey\)|sign_and_send_pubkey:.*signing failed|Authentication failed' "$output_file"; then
  status='Deployment failed: SSH key or authentication; remote details suppressed.'
elif grep -Eiq 'Connection timed out|Operation timed out|No route to host|Network is unreachable|Connection refused|Connection reset by peer' "$output_file"; then
  status='Deployment failed: network connection; remote details suppressed.'
elif grep -Fq 'deploy-anixio:' "$output_file"; then
  status='Deployment failed: remote deployment command; remote details suppressed.'
else
  status='Deployment failed; remote details suppressed.'
fi

printf '%s\n' "$status"
