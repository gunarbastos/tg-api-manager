#!/bin/sh
# Run only inside a throwaway Debian container. apt verifies the signed
# Sources index and source archive hashes. No packages are installed.
set -eu
if [ "${1:-}" = postgres ];then
 sed -i "s/^deb /deb-src /" /etc/apt/sources.list.d/pgdg.list
 rm /etc/apt/sources.list.d/debian.sources
 apt-get update
 cd /out
 apt-get source --only-source --download-only postgresql-common=297.pgdg12+1 postgresql-19=19.0-2.pgdg12+1
 sha256sum * > /tmp/hashes
 cp /tmp/hashes SHA256SUMS
 exit
fi
sed -i 's/^Types: deb$/Types: deb-src/' /etc/apt/sources.list.d/debian.sources
apt-get update
cd /out
cut -f3,4 /input/*.tsv | sort -u | while read -r package version; do
  case "$version" in *pgdg*) continue;; esac
  mkdir -p "$package"
  (cd "$package"; apt-get source --only-source --download-only "$package=$version") || echo "$package $version" >> /tmp/incomplete
done
if [ -f /tmp/incomplete ]; then cat /tmp/incomplete; exit 1; fi
find . -type f -exec sha256sum {} + | sort > /tmp/hashes
cp /tmp/hashes /out/SHA256SUMS
