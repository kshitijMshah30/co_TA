### Overall Progress

Ran the GB10 sweep over 19 model variants in 37 configurations. Qwen3.6-35B-A3B NVFP4 came out best, scoring 72/72 with a 14.19 s p90 latency with 8 students asking at once (212/216 over three seeds), while UkisAI's Swift Ornith-9B NVFP4 was the fastest at 68/72 and 9.6 s and could handle 35 students at 2k context compared to Qwen's 15. I also measured multi-token prediction over 80 checkpoint, reasoning-level and depth combinations, fixed a LaTeX grading bug that was marking correct answers wrong, and screened 19 more checkpoints, where gpt-oss-20b also scored 72/72 at 11.07 s p90. I published all the results and research reports on a searchable website.

### Current Blockers

I have no current blockers.

### Plans for Next Week

I want to set up the backend service so the frontend can actually call the models, and start preparing training data for fine-tuning.
