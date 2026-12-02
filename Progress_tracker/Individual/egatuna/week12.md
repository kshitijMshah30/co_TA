# Week 12 (Nov 9 - Nov 13) - Eann Gatuna, Human Interface

## What I achieved / worked on this week
I reviewed the Intelligence team's draft API contract (`API_CONTRACT.md`, v0.1) and their first server code (`Intelligence/rag/api.py`) on co_TA, and compared them with what our app sends today. The new contract is simpler than the one we built against in week 4. It has one endpoint (`POST /v1/ask`) that takes the lab, the student's message, a session id and the recent chat history, and returns a reply with four flags: emergency, out of scope, escalate to a TA, and assessed question. It drops response types, lab steps, meter readings and images for now. I mapped each flag onto something our UI already has: emergency to the red safety banner, escalate and out of scope to the Ask a TA prompt. I also listed what our side has to change: a new adapter for the request and reply, history roles renamed to user/assistant, and a server-side relay, because their contract says the browser should not call them directly. I uploaded my week 11 update.

## What I am blocked on
The contract still needs Human Interface sign-off before we build against it as final. Their database only has the Lab 5 manual ingested, while our app has ECE 20007 Labs 1 and 2, so live questions about our labs would come back "out of scope". Lab sessions still need a FERPA check with the advisors before real students use them.

## What I plan to do next week
Write our reply to the contract as a PR on `API_CONTRACT.md`, as their process asks. Start the `/v1/ask` adapter and test it against their mock server. Prepare the Student Interface part of the poster for the undergrad event.
