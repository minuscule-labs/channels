#!/bin/sh
# Working-state identity for Search milestones: base SHA, changed/new files, SHA-256 of diff + new files.
set -eu
BASE=7190dd3adbc576ae1932dbe031fcb4e2cf1b141d
echo "base $BASE"
echo "changed:"; git diff --name-only "$BASE" | sed 's/^/  /'
echo "new:"; git ls-files --others --exclude-standard | sort | sed 's/^/  /'
{ git diff --binary "$BASE"; git ls-files --others --exclude-standard -z | sort -z \
  | xargs -0 -I{} sh -c 'printf "\n--- new: %s\n" "$1"; cat "$1"' _ {}; } | shasum -a 256 | sed 's/ .*//;s/^/sha256 /'
