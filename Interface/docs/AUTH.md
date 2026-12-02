# Student sign-in

Status: **local accounts and server accounts (any device, docs/SERVER.md) work today; Purdue Login is ready to plug in once the team has access.**
Switching is one `.env` value. No component or store changes.

## 1. The idea in one picture

```
             ┌───────────────────────── src/auth/ ─────────────────────────┐
LoginPage ──►│ getAuthProvider()   chosen by VITE_AUTH_PROVIDER            │
App, TopBar  │   ├─ local   localProvider.ts   accounts in this browser    │
useAuthStore │   ├─ server  serverProvider.ts  accounts on the server ─────┼──► student server (/auth/*) ──► database
             │   └─ purdue  purdueProvider.ts  Purdue Login via server ────┼──► student server (/auth/*) ──► Purdue (SAML or CAS)
             └─────────────────────────────────────────────────────────────┘
                        │ returns a StudentIdentity {id, email, name?, source}
                        ▼
             useAuthStore → saved history is keyed by identity.id (lib/userStorage.ts)
```

This is the same pattern the app uses for the AI (`getAIClient()` picks mock or live).
Everything outside `src/auth/` only sees a `StudentIdentity`.

| File | What it does |
| --- | --- |
| `src/auth/types.ts` | The contract: `StudentIdentity`, `AuthProvider` (password or redirect kind), `AuthError` |
| `src/auth/index.ts` | `getAuthProvider()` picks the provider from `.env` |
| `src/auth/localProvider.ts` | Accounts in this browser: class password to sign up, personal password after (hashes in `lib/accounts.ts`) |
| `src/auth/serverProvider.ts` | Accounts on the student server: same screens, server checks the password (docs/SERVER.md) |
| `src/auth/purdueProvider.ts` | The whole browser side of Purdue Login: three HTTP calls, nothing else |
| `src/store/useAuthStore.ts` | `init()` on page load, `completeSignIn()`, `signOut()`; never knows which provider is active |
| `src/components/LoginPage.tsx` | Shows the password form or a "Sign in with Purdue" button, depending on the provider |
| `server/student-server.mjs` | The student server: these endpoints, plus a **test** Purdue page (`--test-sso`) so the Purdue path works before Purdue access exists |

## 2. Switching

```
VITE_AUTH_PROVIDER=local      # default: accounts in this browser
VITE_AUTH_PROVIDER=server     # accounts + chat history on the student server (npm run dev:server)
VITE_AUTH_PROVIDER=purdue     # Purdue Login through the student server (npm run dev:purdue-test)
VITE_AUTH_BASE_URL=           # only if the sign-in server is on another origin (avoid; see section 5)
```

Try the Purdue path today:

```bash
npm run server:test-sso    # terminal 1: student server with a TEST Purdue page on :8001
npm run dev:purdue-test    # terminal 2: website using the Purdue flow; Vite forwards /auth to the server
```

## 3. Why a server is needed for Purdue

Purdue offers **SAML (Shibboleth)** and **CAS** to web applications
([Purdue authentication options](https://www.purdue.edu/securepurdue/identity-access/authentication-options.php)).
Both finish on a server: Purdue sends the login result to a server URL, and the server must
validate it. A static site (our `dist/` on Netlify) cannot do that alone. So a small server
does the Purdue exchange and gives the browser a session cookie. The browser only ever talks
to that server, never to Purdue.

## 4. The contract the sign-in server must follow

`server/student-server.mjs` implements exactly this (with `--test-sso` standing in for Purdue), and `src/auth/__tests__/purdueProvider.test.ts`
checks it over real HTTP. A real server is correct if it behaves the same way.

| Endpoint | Does | Returns |
| --- | --- | --- |
| `GET /auth/login?return_to=<url>` | Starts Purdue Login (SAML AuthnRequest or CAS redirect). After Purdue sends the student back, creates a session and redirects to `return_to`. | 302/303 redirect. **Only redirect to our own origin** (the stub shows how). |
| `GET /auth/me` | Reads the session cookie. | `200 {"id": "...", "email": "...@purdue.edu", "name": "..."}` or `401` when signed out. `id` and `email` are required. |
| `POST /auth/logout` | Ends the session and clears the cookie. | `204`, or `200 {"redirect": "<Purdue logout URL>"}` to also end the Purdue session. |

Session cookie: `HttpOnly; Secure; SameSite=Lax; Path=/`. The browser code never reads it.

### Choosing the `id`

`id` is the key for the student's saved history, so it must never change for the same person.

* Return the **lowercased @purdue.edu email** if Purdue releases it, and history saved with local
  accounts carries over automatically (the stub does this).
* Or return a stable Purdue identifier. That works too; old local history just won't follow
  (it was test data anyway).

Ask Purdue which attributes they release to the app. Don't send the email or Purdue id to the
AI backend; the app keeps sending its random `studentId` there.

## 5. Building the real server (when access is granted)

The student server already exists (`server/student-server.mjs`); Purdue Login is added to it.
The short version is in **docs/SERVER.md section 6**. The background:

1. **Request access** from Purdue: SAML via the
   [Shibboleth service](https://www.purdue.edu/securepurdue/identity-access/shibboleth-service.php)
   (recommended for cloud-hosted apps), or CAS via the
   [CAS information page](https://www.purdue.edu/securepurdue/identity-access/multifactor/CAS-information.php)
   (needs an SLA). Contact: accounts@purdue.edu.
2. **Write the server** with the three endpoints in section 4. Use a maintained SAML or CAS
   library rather than hand-written parsing (for example `@node-saml/passport-saml` in Node, or
   `python3-saml` with FastAPI if it lives next to the Intelligence server; these are suggestions,
   not team decisions).
3. **Serve the app and `/auth/*` from the same host** (for example the server also serves `dist/`,
   or a reverse proxy routes `/auth`). Then cookies just work, there is no CORS, and the CSP in
   `netlify.toml` (`connect-src 'self'`) needs no change. Locally, `vite.config.ts` does the same
   thing with a proxy.
4. Set `VITE_AUTH_PROVIDER=purdue` for that deployment. Done on the browser side.
5. Delete the local-accounts code only when nobody needs offline testing any more; it can stay as
   the default for development.

If the sign-in server must live on a different origin, set `VITE_AUTH_BASE_URL`, allow that
origin in CORS with `Access-Control-Allow-Credentials: true`, use `SameSite=None; Secure`
cookies, and add it to `connect-src`. Same origin is much simpler.

## 6. Where chat history is saved

With `VITE_AUTH_PROVIDER=local`, in this browser (localStorage, one slot per `identity.id`).
With `server` or `purdue`, in the student server's database (`VITE_HISTORY_STORE=server`,
`src/lib/history.ts`), so it follows the student to any device. See docs/SERVER.md.

The AI backend calls (`services/intelligenceClient.ts`) do not send the session cookie yet. If the
Intelligence server should know who is asking, serve it on the same origin (cookie is sent
automatically) or add `credentials: 'include'` there once CORS allows it.
