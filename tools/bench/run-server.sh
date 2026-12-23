#!/usr/bin/env bash
# Start llama-server on the GPU for the game / benchmark (see README.md, "Villager minds").
# Usage: tools/bench/run-server.sh <model.gguf> [slots=8] [ctx_per_slot=8192] [port=8080] [extra llama-server args...]
# Runs in the foreground; background it yourself (e.g. `... &` and keep $!).
#
# Any GPU llama.cpp supports will do: AMD, NVIDIA, Intel or Apple, with a build made for it.
#   LLAMA_SERVER=/path/to/llama-server   use another build than vendor/llama.cpp/current
#   LLAMA_DEVICE=CUDA1                   use another device than the first one listed ("none" = CPU only)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BIN="${LLAMA_SERVER:-$ROOT/vendor/llama.cpp/current/llama-server}"
MODEL="${1:?usage: run-server.sh <model.gguf> [slots] [ctx_per_slot] [port] [extra args]}"
SLOTS="${2:-8}"
PER_SLOT="${3:-8192}"
PORT="${4:-8080}"
shift $(( $# < 4 ? $# : 4 ))
[[ -f "$MODEL" ]] || MODEL="$ROOT/models/$MODEL"

# One device only: left to itself llama.cpp may split the model with a slow integrated GPU.
# The first one listed is usually the graphics card.
DEVICE="${LLAMA_DEVICE:-$("$BIN" --list-devices 2>/dev/null | sed -n 's/^  *\([A-Za-z]*[0-9][0-9]*\): .*/\1/p' | head -n 1)}"
if [[ -z "$DEVICE" ]]; then
  echo "run-server.sh: this llama-server finds no GPU, so it will run on the CPU (slow). Is it the right build for your GPU?" >&2
  DEVICE=none
fi
echo "run-server.sh: using device $DEVICE (LLAMA_DEVICE=... picks another; llama-server --list-devices lists them)" >&2

# MiniCPM5 thinks before it answers unless told not to: slower, and when tried it made the same choices.
TEMPLATE=()
case "$(basename "$MODEL")" in
  MiniCPM5*) TEMPLATE=(--chat-template-file "$ROOT/tools/bench/minicpm5-no-thinking.jinja") ;;
esac

exec "$BIN" -m "$MODEL" \
  --device "$DEVICE" -ngl 99 \
  -c $(( SLOTS * PER_SLOT )) -np "$SLOTS" \
  --flash-attn auto --reasoning off \
  --host 127.0.0.1 --port "$PORT" \
  --no-webui ${TEMPLATE[@]+"${TEMPLATE[@]}"} "$@"
