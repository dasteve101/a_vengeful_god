#!/usr/bin/env bash
# Start llama-server (Vulkan, discrete GPU only) for the game / benchmark.
# Usage: tools/bench/run-server.sh <model.gguf> [slots=8] [ctx_per_slot=2048] [port=8080] [extra llama-server args...]
# Runs in the foreground; background it yourself (e.g. `... &` and keep $!).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BIN="${LLAMA_SERVER:-$ROOT/vendor/llama.cpp/current/llama-server}"
MODEL="${1:?usage: run-server.sh <model.gguf> [slots] [ctx_per_slot] [port] [extra args]}"
SLOTS="${2:-8}"
PER_SLOT="${3:-2048}"
PORT="${4:-8080}"
shift $(( $# < 4 ? $# : 4 ))
[[ -f "$MODEL" ]] || MODEL="$ROOT/models/$MODEL"
# Vulkan0 = RX 6700-series dGPU. Vulkan1 is the Ryzen iGPU; without --device llama.cpp may split layers onto it.
exec "$BIN" -m "$MODEL" \
  --device "${LLAMA_DEVICE:-Vulkan0}" -ngl 99 \
  -c $(( SLOTS * PER_SLOT )) -np "$SLOTS" \
  --flash-attn auto --reasoning off \
  --host 127.0.0.1 --port "$PORT" \
  --no-webui "$@"
