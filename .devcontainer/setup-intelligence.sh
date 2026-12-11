#!/usr/bin/env bash
# Installs the Intelligence API (Intelligence/rag) into Intelligence/.venv so `npm run live`
# can start the REAL API on :8000 instead of the stub. Run once by Codespaces (postCreateCommand);
# safe to re-run by hand: bash .devcontainer/setup-intelligence.sh
#
# Never fatal: if anything here fails, `npm run live` falls back to the stub and says why.
set -u
repo="$(cd "$(dirname "$0")/.." && pwd)"
intel="$repo/Intelligence"
venv="$intel/.venv"
log() { echo "[intelligence setup] $*"; }

if [ ! -f "$intel/requirements.txt" ]; then
  log "No Intelligence/requirements.txt; skipping (live mode will use the stub)."
  exit 0
fi

if ! python3 -m venv --help >/dev/null 2>&1; then
  log "python3-venv missing; installing it."
  sudo apt-get update -qq && sudo apt-get install -y -qq python3-venv >/dev/null || {
    log "Could not install python3-venv; live mode will use the stub."; exit 0; }
fi

[ -x "$venv/bin/python" ] || python3 -m venv "$venv" || { log "venv failed; live mode will use the stub."; exit 0; }

# CPU-only torch first: the default Linux wheel pulls ~2.5 GB of CUDA libraries a codespace can't use.
"$venv/bin/pip" install -q --upgrade pip
"$venv/bin/pip" install -q torch --index-url https://download.pytorch.org/whl/cpu \
  && "$venv/bin/pip" install -q -r "$intel/requirements.txt" \
  || { log "pip install failed; live mode will use the stub."; exit 0; }

# Download the embedding model now (~90 MB) so the first student question doesn't time out.
"$venv/bin/python" -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2')" \
  >/dev/null 2>&1 && log "Embedding model cached." || log "Embedding model not cached; it downloads on the first question."

log "Done. The real API runs when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set (Codespaces secrets or Intelligence/.env)."
