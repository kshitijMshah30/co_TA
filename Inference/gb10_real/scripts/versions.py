import torch, transformers
print("torch", torch.__version__, "| cuda build", torch.version.cuda,
      "| transformers", transformers.__version__)
for mod in ("vllm", "tensorrt_llm", "tensorrt"):
    try:
        m = __import__(mod)
        print(mod, m.__version__)
    except Exception:
        pass
