### Overall Progress

Started preparing for fine-tuning. I wrote a harder held-out set of 24 questions and a checker that flags overlap between our training data and our evals, so we don't end up training on the test questions. I also wrote the schema for a training-data pipeline with three sources: TA Q&A, distillation from a larger teacher model, and course material.

### Current Blockers

I have no current blockers.

### Plans for Next Week

I want to build the backend so the frontend can call the models before our next class, and work with Pragun on fine-tuning.
