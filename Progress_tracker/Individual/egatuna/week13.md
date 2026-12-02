# Week 13 (Nov 16 - Nov 20) - Eann Gatuna, Human Interface

## What I achieved / worked on this week
I presented the Student Interface section of our team poster at the undergraduate event on Nov 17. I wrote a short speaker script from the poster. It covers what students can do at the bench (chat with their lab info attached, add a circuit photo and meter readings, sign in on any device, use the resistor, capacitor/inductor and pinout tools, and press Ask a TA), what TAs can do (upload lab manuals, set a class password, choose tools, and get an anonymous summary after a lab), and how the three teams connect: the interface sends the question and lab context to Intelligence for manual search and guardrails, and Inference runs the model. I was clear that this connection was the planned design and not live yet.

## What I am blocked on
Same as last week: the Intelligence contract (v0.1) still needs sign-off, and only the Lab 5 manual is in their database. The FERPA check for lab sessions is still open.

## What I plan to do next week
Build the `/v1/ask` connection with a relay on our student server, keeping the old connection behind a setting so we can switch back. Send our contract reply to Intelligence and Inference.
