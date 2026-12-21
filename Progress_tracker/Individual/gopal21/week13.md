### Overall Progress

Helped Pragun get the unison sync with Rowdy working and went over his LoRA runs on five smaller Qwen models (1.7B to 8B). Validation loss dropped in every run, but the models still made up numbers, made calculation mistakes and gave incomplete safety advice, so I suggested giving the model the calculator and SymPy tools I built in October so it stops making up numbers. I also wrote the Inference team's summary for our research poster and completed the Oral Communication / Share with the World PD activity.

### Current Blockers

I'm still waiting on the latency results for Qwen3.6-35B-A3B.

### Plans for Next Week

I want to wire the calculator and SymPy tools into the gateway, score Pragun's adapters on the same 72-question benchmark instead of hand-checking 8 answers, and move fine-tuning toward the models that benchmarked best.
