"""Download the expanded model set into /scratch/rowdy/<purdue-user>/models/<short name>.

    python3 dl_models.py check      # size + gated status of every repo, no download
    python3 dl_models.py get [name ...]

Skips gated repos (no HF token here) and duplicate weight folders (original/, metal/, GGUF).
"""
import sys, time
from huggingface_hub import HfApi, snapshot_download

DEST = "/scratch/rowdy/<purdue-user>/models/"
REPOS = {
    # Qwen family: size ladder and quantization ladders
    "qwen3.5-2b": "Qwen/Qwen3.5-2B",
    "qwen3.5-9b-fp8-dynamic": "RedHatAI/Qwen3.5-9B-FP8-dynamic",
    "qwen3.5-9b-w8a8": "RedHatAI/Qwen3.5-9B-quantized.w8a8",
    "qwen3.6-27b-fp8": "Qwen/Qwen3.6-27B-FP8",
    "qwen3.6-27b-nvfp4": "nvidia/Qwen3.6-27B-NVFP4",
    "qwen3-8b": "Qwen/Qwen3-8B",
    "qwen3-8b-fp8": "Qwen/Qwen3-8B-FP8",
    "qwen3-8b-nvfp4": "nvidia/Qwen3-8B-NVFP4",
    "qwen3-8b-eagle3": "RedHatAI/Qwen3-8B-speculator.eagle3",
    # big model on one GPU
    "gpt-oss-120b": "openai/gpt-oss-120b",
    # other families
    "nemotron-3-nano-4b": "nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16",
    "nemotron-nano-9b-v2": "nvidia/NVIDIA-Nemotron-Nano-9B-v2",
    "ministral-3-3b": "mistralai/Ministral-3-3B-Instruct-2512",
    "ministral-3-8b": "mistralai/Ministral-3-8B-Instruct-2512",
    "mistral-small-3.2-24b-nvfp4": "RedHatAI/Mistral-Small-3.2-24B-Instruct-2506-NVFP4",
    "granite-4.1-3b": "ibm-granite/granite-4.1-3b",
    "smollm3-3b": "HuggingFaceTB/SmolLM3-3B",
    "olmo-3-7b-instruct": "allenai/Olmo-3-7B-Instruct",
    "gemma-3-4b": "google/gemma-3-4b-it",
}
SKIP = ["original/*", "metal/*", "*.gguf", "*.pth", "consolidated*"]
api = HfApi()


def info(repo):
    m = api.model_info(repo, files_metadata=True)
    size = sum((s.size or 0) for s in m.siblings if not any(s.rfilename.startswith(p.rstrip("*")) for p in ("original/", "metal/")) and not s.rfilename.endswith((".gguf", ".pth")) and not s.rfilename.startswith("consolidated"))
    return size / 1e9, bool(m.gated)


mode = sys.argv[1] if len(sys.argv) > 1 else "check"
names = sys.argv[2:] or list(REPOS)
total = 0
for n in names:
    repo = REPOS[n]
    try:
        gb, gated = info(repo)
    except Exception as e:
        print("%-28s %-50s MISSING (%s)" % (n, repo, str(e)[:60]), flush=True)
        continue
    total += 0 if gated else gb
    print("%-28s %-50s %6.1f GB %s" % (n, repo, gb, "GATED - skip" if gated else ""), flush=True)
    if mode == "get" and not gated:
        t0 = time.time()
        for attempt in range(3):
            try:
                snapshot_download(repo, local_dir=DEST + n, ignore_patterns=SKIP, max_workers=8)
                print("   done in %.0f s" % (time.time() - t0), flush=True)
                break
            except Exception as e:
                print("   attempt %d failed: %s" % (attempt + 1, str(e)[:120]), flush=True)
print("total (ungated) %.0f GB" % total)
