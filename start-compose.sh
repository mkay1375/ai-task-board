#!/bin/sh
set -eu

cd "$(dirname "$0")"
if [ -z "${AI_BOARD_CODEX_HOME:-}" ]; then
  desktop_store="$HOME/.chatgpt-business/codex"
  if [ -n "${CODEX_HOME:-}" ]; then
    AI_BOARD_CODEX_HOME=$CODEX_HOME
  elif [ -d "$desktop_store/sessions" ]; then
    AI_BOARD_CODEX_HOME=$desktop_store
  else
    AI_BOARD_CODEX_HOME="$HOME/.codex"
  fi
fi
if [ -z "${AI_BOARD_GITHUB_TOKEN:-}" ]; then
  AI_BOARD_GITHUB_TOKEN=$(gh auth token --hostname github.com)
fi

AI_BOARD_UID=$(id -u)
AI_BOARD_GID=$(id -g)
export AI_BOARD_CODEX_HOME AI_BOARD_GITHUB_TOKEN AI_BOARD_UID AI_BOARD_GID
(umask 077; mkdir -p .board)
exec docker compose up -d --build "$@"
