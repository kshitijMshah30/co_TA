# Week 16 (Dec 7 - Dec 11) - Eann Gatuna, Human Interface

## What I achieved / worked on this week
I got our app ready for the final presentation. Anyone on the team can now run it from co_TA in one step: **Code > Codespaces > Create codespace on main**. I added a Codespaces setup at the root of co_TA, so every new codespace installs the `Interface` app and opens it in live mode by itself. A new `npm run live` command starts all three parts together (the Intelligence stub, our student server and the website), and Ctrl+C stops all of them. I tested it in a fresh codespace on campus Wi-Fi, and the app opened with the `live · intelligence` badge and answered questions through the relay. A fresh copy of co_TA passes all 358 tests and all 10 contract checks. I also copied the same setup back into our team repo (PR #14), so the two copies match again. Codespaces wouldn't load on my home internet. Microsoft was blocking that connection, not anything in our code, and it works on campus Wi-Fi or a phone hotspot.

For the final presentation, I'll demo the Student Interface live from a codespace: signing in, picking a lab, asking a question, getting a Socratic hint back through the relay, and the Ask a TA and safety screens.

## What I am blocked on
The live demo uses our Intelligence stub, not the real Intelligence API. The real one needs the Intelligence team's database keys and only has the Lab 5 manual so far. Our contract reply (co_TA PR #4) has no reviews yet. The FERPA check for lab sessions is still open, and the class password still needs to be changed before real students use the app.

## What I plan to do next
Give the final presentation. After that, connect the codespace to the real Intelligence API once the keys and Lab 1 and 2 are ready, fix two bugs I found while testing (archived chats can show the wrong lab, and the Solved count shows "—"), merge PR #4, and change the class password.
