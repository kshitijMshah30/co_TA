### Overall Progress

Finished setting up vLLM and Hugging Face on the Rowdy GB10 nodes inside an Apptainer container, since Rowdy's Rocky 9 is too old for TensorRT. I wrote a sweep plan for the GB10 nodes that crosses the model, weight format (bf16 or NVFP4), QLoRA on or off, 4 reasoning levels and 4 multi-token prediction depths, and implemented most of the harness for it (streaming evals, a grader, capacity stress tests and Pareto charts). I also built a load generator and measured 176 workloads across 8 serving setups, built calculator and SymPy tool servers the model can call, and wrote ece2k7, a set of 72 original ECE 20007-style questions that are graded by rules instead of by another model.

### Current Blockers

I have no current blockers. Rowdy's OS was too old for some of the software I needed, but the container fixed that.

### Plans for Next Week

I want to run the full sweep and show which model is the best fit for the TA in terms of accuracy, latency and memory.
