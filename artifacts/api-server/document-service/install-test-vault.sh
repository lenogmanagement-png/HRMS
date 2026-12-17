#!/usr/bin/env bash
# Replit x86_64 Linux, for the synthetic test cluster only.
set -euo pipefail
umask 077
[[ $(uname -sm) == 'Linux x86_64' ]]
dest="$HOME/.cache/fte-tools"
mkdir -p "$dest"
stage=$(mktemp -d "$dest/install.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
cd "$stage"
curl --proto '=https' --proto-redir '=https' -fsSL --max-time 90 \
  https://releases.hashicorp.com/vault/1.18.3/vault_1.18.3_linux_amd64.zip -o vault.zip
echo '405ec904a45c2261e2c091640fb805bf5904fd2fe8a991ebc58d2eb64f9a269e  vault.zip' | sha256sum -c -
python3 -m zipfile -e vault.zip .
chmod 700 vault
mv vault "$dest/vault"
