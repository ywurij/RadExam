#!/bin/bash
set -eu
cd "$(dirname "$0")"
electron="../../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
if [ ! -x "$electron" ]; then
  echo "プロジェクト直下で npm ci を実行してください。"
  exit 1
fi
export LAB_ORIGIN=https://ywurij.github.io LAB_TAP=1
exec "$electron" "$PWD/main.cjs" --lan-test
