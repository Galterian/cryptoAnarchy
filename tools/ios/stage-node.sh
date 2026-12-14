#!/usr/bin/env bash
# Stages the node into ios/nodejs-project/ (the app bundle's folder: mobile-entry.mjs, cryptoAnarchy/{bin,src,web,rules,
# demo,…}, the data repos' definitions) — the Android stage script with the iOS place and build.json
# { name, code, mode, platform: 'ios' }. The demo is downloaded first when this checkout has none (tools/demo-fetch.sh).
#   CA_IOS_BUILD=<n> CA_IOS_MODE=debug|release bash tools/ios/stage-node.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
bash tools/demo-fetch.sh
CA_STAGE=ios/nodejs-project CA_PLATFORM=ios bash tools/android/stage-node.sh
