#!/bin/sh
if [ "$1" = ask ] && [ "$2" != --session ]; then
    shift
    id=$(ps -p "$PPID" -o lstart= | cksum | cut -d' ' -f1)
    set -- ask --session "${CODEX_RELAY_SESSION:-wsl-$PPID-$id}" "$@"
fi
exec node.exe 'ENTRY_PATH' "$@"
