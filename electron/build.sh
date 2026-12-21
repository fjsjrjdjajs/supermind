#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."
printf '%s\n' '1/3. Сборка веб-интерфейса'
(
    cd web
    bun install --frozen-lockfile
    bun run build
)

binary=supermind
case "$OSTYPE" in
    darwin*) target=build:mac ;;
    linux*) target=build:linux ;;
    msys*|cygwin*|win32*) target=build:win; binary=supermind.exe ;;
    *) target=build ;;
esac

printf '%s\n' '2/3. Сборка сервера SuperMind'
export GOWORK=off
profile="$(go list -m -f '{{.Dir}}' github.com/MoeForge/moejs)/default.pgo"
CGO_ENABLED=1 go build -pgo="$profile" -ldflags="-s -w" -o "$binary" .

printf '%s\n' '3/3. Упаковка приложения Electron'
cd electron
npm ci --include=dev
npm run "$target"

printf '%s\n' 'Готовые пакеты находятся в electron/dist/'
