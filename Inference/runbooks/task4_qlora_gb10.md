# Task 4 Runbook: Quantization + QLoRA on the rowdy GB10

Mechanics are already validated off-GPU by task4/lora_loop_demo.py (train,
save, fresh-base reload, held-out eval, all real). This runbook spends GPU
minutes only on the parts that need silicon: the quantized baseline
comparison and the real QLoRA loop on the team's model.

Suggested base for the loop: the 4B candidate from the lead's brief (smaller
base = faster iteration; the task plan says the prototype does not require
actual docs, and task4/tutor_examples.jsonl provides 18 train + 6 held-out
synthetic tutor examples).

## Part A: baseline vs quantized comparison (engine side)
1. Serve the same checkpoint twice with vLLM: BF16, then a supported
   quantized build (FP8 first on Blackwell; then a 4-bit variant if one is
   published for the model).
2. Run the SAME fixed mini evaluation (the 6 held-out tutor questions plus
   the shared prompt suite) through loadgen.py against each.
3. Record per config: weights memory (nvidia-smi), TTFT and decode tok/s
   from the shared CSV, and the answers side by side for a quality eyeball.
   Coordinate with the vLLM owner: this is one serving session, two launches.

## Part B: QLoRA loop (training side, one GPU session)

    # prestage (login node): pip install peft transformers accelerate
    # bitsandbytes note: check for an arm64 wheel; if none installs cleanly
    # on the Grace CPU, fall back to bf16 LoRA (drop the 4-bit base) and
    # RECORD IT — an unsupported-wheel finding is a Task 4 deliverable, not
    # a failure. torchao int4 is the second fallback.

    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig
    import torch, time, json
    from peft import LoraConfig, get_peft_model

    bnb = BitsAndBytesConfig(load_in_4bit=True,
                             bnb_4bit_quant_type="nf4",
                             bnb_4bit_compute_dtype=torch.bfloat16)
    model = AutoModelForCausalLM.from_pretrained(MODEL_DIR,
              quantization_config=bnb, device_map="auto")
    tok = AutoTokenizer.from_pretrained(MODEL_DIR)
    lcfg = LoraConfig(r=16, lora_alpha=32, task_type="CAUSAL_LM",
                      target_modules=["q_proj","k_proj","v_proj","o_proj"])
    model = get_peft_model(model, lcfg)   # print trainable % for the writeup

    # train on tutor_examples.jsonl train split (chat-template the pairs),
    # ~1-3 epochs is plenty for a mechanics demo; time it:
    torch.cuda.reset_peak_memory_stats()
    t0 = time.time()
    # ... standard causal-LM loop or trl SFTTrainer ...
    print("train s:", time.time()-t0,
          "| peak GB:", torch.cuda.max_memory_allocated()/1e9)

    model.save_pretrained("adapters/tutor-v0")   # then reload + held-out eval,
                                                 # exactly as the off-GPU demo

## Part C: serving the adapter (closes the loop with the engine owners)
vLLM serves LoRA adapters natively:

    vllm serve $MODEL_DIR --enable-lora \
      --lora-modules tutor-v0=adapters/tutor-v0

Then request `"model": "tutor-v0"` through the SAME OpenAI client and
loadgen: adapter overhead becomes one more row in the shared comparison
table. TRT-LLM adapter support for this exact model is unverified; note it
in the comparability caveats rather than promising it.

## Bring to the meeting (maps 1:1 to the task plan's "Bring" list)
1. train-save-reload demo: the off-GPU run (already done) + the GPU rerun
2. baseline vs quantized table from Part A
3. sample outputs before vs after training on the held-out questions
4. train time + peak memory numbers from Part B
