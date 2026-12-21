### Overall Progress

Built the Inference gateway, a FastAPI server that follows our API contract and speaks the OpenAI Chat Completions API, so the Intelligence team's RAG pipeline connects to it with no code changes. It starts and stops vLLM models on demand and has a mock model so teammates without a GPU can still develop against it. 196 tests pass, and a real GPU test passed on Rowdy. I also ran more model tests (an NVFP4 quantization of Ornith-9B and early runs on Swift-27B), and sent Pragun the lab manuals and my unison script so he can sync files with Rowdy for fine-tuning.

### Current Blockers

The gateway's default model, Gemma 4 31B, only decodes about 11.7 tokens/s, so it can't meet the contract's target of a 300-token reply in under 5 s. I queued a latency test of Qwen3.6-35B-A3B as a replacement, but it's still waiting in Rowdy's shared queue.

### Plans for Next Week

I want to get the Qwen latency results, go over Pragun's LoRA runs with him, and get the gateway into co_TA.
