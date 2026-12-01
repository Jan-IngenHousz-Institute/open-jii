#!/bin/sh
# Builds function.zip for the Lambda package in the current directory from the files named,
# its package.json, and a flat node_modules of its production dependencies resolved from the
# workspace lockfile. Lambda needs real directories, hence the hoisted linker.
# Usage (from a Lambda's package.json): sh ../../../../scripts/bundle-lambda.sh index.js lib
set -eu

out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

pnpm --filter "$npm_package_name" deploy --prod --legacy \
  --config.node-linker=hoisted --config.allow-unused-patches=true "$out" > /dev/null

for file in "$@" package.json; do
  rm -rf "${out:?}/$file"
  cp -R "$file" "$out/$file"
done

rm -f function.zip
(cd "$out" && zip -Xqr - "$@" package.json node_modules \
  -x 'node_modules/.modules.yaml' 'node_modules/.pnpm/*') > function.zip
