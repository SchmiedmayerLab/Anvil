#!/usr/bin/env bash
#
# This source file is part of the Anvil open-source project
#
# SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
#
# SPDX-License-Identifier: MIT
#

# Build the anvil app and upload it to an S3 bucket (static website hosting
# or behind CloudFront).
#
#   scripts/deploy-s3.sh <bucket> [prefix]
#
# Examples:
#   scripts/deploy-s3.sh my-bucket                 # s3://my-bucket/
#   scripts/deploy-s3.sh my-bucket tools/anvil     # s3://my-bucket/tools/anvil/
#
# Needs the AWS CLI with credentials for the bucket (AWS_PROFILE etc. are honoured).
# Hashed files under assets/ are cached for a year; index.html and the other
# top-level files are always revalidated, so a deploy shows up on reload.
set -euo pipefail

bucket="${1:?usage: scripts/deploy-s3.sh <bucket> [prefix]}"
prefix="${2:-}"
prefix="${prefix#/}"
prefix="${prefix%/}"
dest="s3://${bucket}/${prefix:+${prefix}/}"

cd "$(dirname "$0")/.."
npm ci
npm run build

dist="packages/anvil/dist"

# Assets first, so the new index.html never points at files that are not uploaded yet.
aws s3 sync "${dist}/assets" "${dest}assets" --delete \
  --cache-control "public, max-age=31536000, immutable"

aws s3 sync "${dist}" "${dest}" --delete --exclude "assets/*" \
  --cache-control "no-cache"

echo "Deployed to ${dest}"
