#!/usr/bin/env bash
# Start llama-server with Qwen3.8-27B (Unsloth UD-Q4_K_M) for Codex Studio.
# App expects OpenAI-compatible API at http://127.0.0.1:8080 (LLAMACPP_BASE_URL).
#
# IMPORTANT: Homebrew stable llama.cpp (e.g. b8680) cannot load Qwen3.8 —
# it errors with: missing tensor 'blk.64.ssm_conv1d.weight'
# Need a build that includes MTP-layer load fix (use: brew reinstall llama.cpp --HEAD)
#
# Usage:
#   ./scripts/llama-server.sh
#   pnpm llamacpp:server
#   ./scripts/llama-server.sh --no-mtp
#   ./scripts/llama-server.sh --draft-sidecar   # use separate MTP/*.gguf via -md
#   ./scripts/llama-server.sh /path/to/model.gguf
#
# Env:
#   LLAMACPP_BIN LLAMACPP_MODEL LLAMACPP_DRAFT LLAMACPP_MODEL_DIR
#   LLAMACPP_HF_REPO LLAMACPP_HF_FILE LLAMACPP_HF_DRAFT
#   LLAMACPP_HOST LLAMACPP_PORT LLAMACPP_CTX LLAMACPP_NGL
#   LLAMACPP_MIN_BUILD   default 9000 (reject older builds)

set -euo pipefail

HOST="${LLAMACPP_HOST:-127.0.0.1}"
PORT="${LLAMACPP_PORT:-8080}"
# Keep Settings → llama.cpp Context size equal to this (or lower).
# 32k was too tight for Agent (tools + history); 65k fits M3 Pro 30GB + Q4 + q8 KV.
CTX="${LLAMACPP_CTX:-65536}"
NGL="${LLAMACPP_NGL:-99}"
BIN="${LLAMACPP_BIN:-llama-server}"
HF_REPO="${LLAMACPP_HF_REPO:-unsloth/Qwen3.8-27B-GGUF}"
HF_FILE="${LLAMACPP_HF_FILE:-Qwen3.8-27B-UD-Q4_K_M.gguf}"
HF_DRAFT="${LLAMACPP_HF_DRAFT:-MTP/mtp-Qwen3.8-27B-Q4_0.gguf}"
MODEL_DIR="${LLAMACPP_MODEL_DIR:-${HOME}/.cache/codex-studio/models/Qwen3.8-27B}"
MIN_BUILD="${LLAMACPP_MIN_BUILD:-9000}"
ENABLE_MTP=1
USE_DRAFT_SIDECAR=0
MODEL="${LLAMACPP_MODEL:-}"
DRAFT="${LLAMACPP_DRAFT:-}"

usage() {
  cat <<'EOF'
Start llama-server with Qwen3.8-27B (Unsloth UD-Q4_K_M) for Codex Studio.

Usage:
  ./scripts/llama-server.sh
  ./scripts/llama-server.sh --no-mtp
  ./scripts/llama-server.sh --draft-sidecar
  ./scripts/llama-server.sh /path/to/Qwen3.8-27B-UD-Q4_K_M.gguf

Options:
  --no-mtp          Disable speculative / MTP decoding
  --draft-sidecar   Use MTP/*.gguf as --model-draft (needs recent llama.cpp)
  -h, --help        Show help

If load fails with missing tensor 'blk.64.ssm_conv1d.weight':
  brew reinstall llama.cpp --HEAD
  # or build latest from https://github.com/ggml-org/llama.cpp
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --no-mtp) ENABLE_MTP=0; shift ;;
    --draft-sidecar) USE_DRAFT_SIDECAR=1; shift ;;
    --local) shift ;; # kept for compatibility; local cache is always preferred
    --)
      shift
      break
      ;;
    -*)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *) MODEL="$1"; shift ;;
  esac
done

if ! command -v "$BIN" >/dev/null 2>&1; then
  echo "Error: '$BIN' not found on PATH. Set LLAMACPP_BIN or install llama.cpp." >&2
  exit 1
fi

# llama-server --help/--version can exit ≠0 after Metal init.
server_text() {
  "$BIN" "$@" 2>&1 || true
}

has_flag() {
  grep -F -- "$1" <<<"$(server_text --help)" >/dev/null
}

# Prefer build number from --version / startup banner (b8680, version: 8680, …).
detect_build() {
  local text
  text="$(server_text --version)"
  if [[ "$text" =~ [Bb]uild[^0-9]*([0-9]{3,5}) ]]; then
    echo "${BASH_REMATCH[1]}"
    return 0
  fi
  if [[ "$text" =~ \bb([0-9]{3,5})\b ]]; then
    echo "${BASH_REMATCH[1]}"
    return 0
  fi
  if [[ "$text" =~ version:[[:space:]]*([0-9]{3,5}) ]]; then
    echo "${BASH_REMATCH[1]}"
    return 0
  fi
  # Fall back to help banner (Homebrew prints build_info: b8680-…)
  text="$(server_text --help)"
  if [[ "$text" =~ b([0-9]{3,5})- ]]; then
    echo "${BASH_REMATCH[1]}"
    return 0
  fi
  echo ""
}

BUILD="$(detect_build || true)"
if [[ -n "$BUILD" ]]; then
  echo "llama-server build: b${BUILD} ($BIN)"
  if (( BUILD < MIN_BUILD )); then
    cat >&2 <<EOF
Error: llama.cpp b${BUILD} is too old for Qwen3.8-27B.
It looks for SSM tensors on the MTP block and fails with:
  missing tensor 'blk.64.ssm_conv1d.weight'

Upgrade, then re-run this script:
  brew reinstall llama.cpp --HEAD
  # or: LLAMACPP_BIN=/path/to/newer/llama-server ./scripts/llama-server.sh

To bypass this check (not recommended): LLAMACPP_MIN_BUILD=0
EOF
    exit 1
  fi
else
  echo "Warning: could not detect llama-server build number; continuing." >&2
fi

resolve_downloaded() {
  local dir="$1" file="$2"
  if [[ -f "$dir/$file" ]]; then
    printf '%s\n' "$dir/$file"
    return 0
  fi
  if [[ -f "$dir/$(basename "$file")" ]]; then
    printf '%s\n' "$dir/$(basename "$file")"
    return 0
  fi
  return 1
}

download_hf_file() {
  local repo="$1" file="$2" dest_dir="$3"
  mkdir -p "$dest_dir"
  if resolve_downloaded "$dest_dir" "$file" >/dev/null; then
    echo "Cached: $(resolve_downloaded "$dest_dir" "$file")"
    return 0
  fi
  if ! command -v huggingface-cli >/dev/null 2>&1; then
    echo "Error: huggingface-cli required to download $file (pip install -U huggingface_hub)." >&2
    exit 1
  fi
  echo "Downloading $repo /$file → $dest_dir …"
  huggingface-cli download "$repo" "$file" --local-dir "$dest_dir"
}

ARGS=(
  --jinja
  -ngl "$NGL"
  -fa on
  -c "$CTX"
  -ctk q8_0
  -ctv q8_0
  --parallel 1
  --host "$HOST"
  --port "$PORT"
  -fit off
)

if [[ -n "$MODEL" ]]; then
  [[ -f "$MODEL" ]] || { echo "Error: model not found: $MODEL" >&2; exit 1; }
  ARGS+=(-m "$MODEL")
  echo "Model: $MODEL"
else
  # Always use local GGUF (already downloaded or fetch now). Avoids -hf quirks.
  download_hf_file "$HF_REPO" "$HF_FILE" "$MODEL_DIR"
  MAIN="$(resolve_downloaded "$MODEL_DIR" "$HF_FILE")" || {
    echo "Error: $HF_FILE missing under $MODEL_DIR after download" >&2
    exit 1
  }
  ARGS+=(-m "$MAIN")
  echo "Model: $MAIN"
fi

if [[ "$ENABLE_MTP" -eq 1 ]]; then
  # Unsloth UD-Q4_K_M already embeds nextn/MTP tensors in the main GGUF.
  # Prefer native MTP speculative flags; optional sidecar via --draft-sidecar.
  if [[ "$USE_DRAFT_SIDECAR" -eq 1 ]]; then
    if [[ -z "$DRAFT" ]]; then
      download_hf_file "$HF_REPO" "$HF_DRAFT" "$MODEL_DIR"
      DRAFT="$(resolve_downloaded "$MODEL_DIR" "$HF_DRAFT" || true)"
    fi
    if [[ -n "${DRAFT:-}" && -f "$DRAFT" ]]; then
      ARGS+=(--model-draft "$DRAFT" --draft-n 2 --n-gpu-layers-draft "$NGL")
      echo "Draft sidecar: $DRAFT (--draft-n 2)"
    else
      echo "Warning: --draft-sidecar requested but draft GGUF missing." >&2
    fi
  elif has_flag '--spec-type'; then
    if grep -F -- 'draft-mtp' <<<"$(server_text --help)" >/dev/null; then
      ARGS+=(--spec-type draft-mtp --spec-draft-n-max 2)
      echo "MTP: --spec-type draft-mtp --spec-draft-n-max 2"
    elif grep -F -- 'mtp' <<<"$(server_text --help)" >/dev/null; then
      ARGS+=(--spec-type mtp --draft-n 2)
      echo "MTP: --spec-type mtp --draft-n 2"
    else
      echo "Warning: --spec-type present but MTP mode unknown; starting without it." >&2
    fi
  else
    echo "Note: this llama-server has no --spec-type; MTP tensors in the main GGUF are unused." >&2
    echo "      Upgrade llama.cpp HEAD for speculative MTP, or pass --draft-sidecar." >&2
  fi
fi

echo "Starting: $BIN ${ARGS[*]}"
echo "Codex Studio: provider=llama.cpp, Base URL=http://${HOST}:${PORT}, Context size≤${CTX}"
exec "$BIN" "${ARGS[@]}"
