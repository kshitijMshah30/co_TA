# Week 15 (Nov 30 - Dec 4) - Eann Gatuna, Human Interface

## What I achieved / worked on this week
Our app now connects to the Intelligence team's `/v1/ask` API (PR #12, merged). Questions go through a relay on our student server, not straight from the browser. The relay only accepts signed-in students, sends only the four contract fields (lab, message, session id, last six turns of chat), limits how fast one student can ask, and adds the service token, so no key ever sits in the browser. Replies use the screens we already had: an emergency shows the red safety banner, and "escalate" or "not in the manual" shows the Ask a TA prompt. The old connection still works with one setting. I tested it against Intelligence's own `api.py` (mock model, with sample manual passages because their database isn't reachable locally). Their health check and all 9 request cases pass, both directly and through the relay, and the full flow works in the browser. All 358 tests pass.

I sent our contract reply as co_TA PR #4. It signs off on `/v1/ask` and asks for Lab 1 and 2 to be ingested, `course_id` sooner, a way to ingest TA-uploaded manuals, image input and a reply type later, and feedback keyed by `request_id`. I also added our app to co_TA as the `Interface` folder so every team can see and run it, and fixed a `.gitignore` rule that was hiding `src/data/` (PR #13).

## What I am blocked on
Only the Lab 5 manual is in Intelligence's database, so Lab 1 and 2 questions come back "not in the manual" until they add ours. No server is hosted yet for real use. The FERPA check for lab sessions is still open.

## What I plan to do next week
Follow up on PR #4 with Intelligence and Inference. Once Lab 1 and 2 are ingested, run the contract check against their real server. Rotate the class password before any real deployment, and agree with the team whether the private repo or co_TA is the main copy of the app.
