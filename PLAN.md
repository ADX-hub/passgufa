# Password manager: plan and database schema (stage 1)

Status: stage 1 approved with changes on 26 December 2026; those changes are included below. Nothing has been deployed and no cloud resources exist.

Cloudflare details were checked against its docs and the installed `cf` 1.4 on 26 December 2026.

## 1. How it fits together

| Part | Job | Sees readable data? |
|---|---|---|
| React app in the browser | All screens, all encryption, search, password generator | Yes, only while unlocked, only in memory |
| Hono API on a Cloudflare Worker, under `/api/` | Sign-up, login, sessions, saving encrypted items | No |
| D1 database, through Drizzle | Stores encrypted items and login records | No |
| Service worker | Stores the app's own files so it installs and opens quickly. Never touches `/api/` | No |

The project keeps the `cf` CLI and `cloudflare.config.ts`. It will not use `create-cloudflare` or `wrangler.jsonc`.

## 2. Encryption

### Keys

| Key | Made from | Used for | Reaches the server? |
|---|---|---|---|
| Master key | Password + random salt, through Argon2id (64 MiB, 3 iterations, 1 lane) | Only to make the next two keys | Never |
| Login key | Master key, through HKDF-SHA-256 | Proving you know the password | Sent over HTTPS at login; only its SHA-256 hash is stored |
| Unlocking key | Master key, through HKDF with a different label | Wrapping the vault key | Never |
| Vault key | 256 random bits | Encrypting all vault data | Only in wrapped (encrypted) form |
| Recovery key | 120 random bits, shown as 6 groups of 4 characters | Only to make the next two keys | Never |
| Recovery unlocking key | Recovery key, through HKDF | Wrapping a second copy of the vault key | Never |
| Recovery login key | Recovery key, through HKDF with a different label | Proving you hold the recovery key | Sent only during recovery; only its SHA-256 hash is stored |

**One addition to your spec:** the recovery login key. Without it, the server could not tell the real owner from a stranger asking to reset the password.

### Rules

- The password is normalised with Unicode NFKC before Argon2id, so the same password typed on different devices gives the same key. It is never trimmed or shortened, and spaces count.
- AES-256-GCM with a fresh random 96-bit IV for every encryption, including every re-save.
- Each encrypted item is tied to its user ID, item ID, purpose and `crypto_version`, using AES-GCM additional data. If the server swapped two items, decryption would fail.
- Both wrapped vault keys are tied to the user ID, purpose (password or recovery) and `crypto_version` in the same way. One copy cannot be passed off as the other, or as another user's.
- Item text is padded to steps of 256 bytes, so its size says less about the content.
- Argon2id runs in a background thread so the screen does not freeze.
- The browser refuses Argon2id settings weaker than those above, even if the server sends them.
- A plain SHA-256 hash is enough for the login key. It is not a password: every guess already costs a full Argon2id run. It also fits the Workers Free limit of 10 ms of CPU per request.

### Honest limits

- The server cannot check the password rules (length, common passwords, containing the username or phone number), because it never sees the password. The browser enforces them.
- Anyone who loses both the password and the recovery key loses the vault. Nobody can reset it.
- Like any web app, you trust the site to send honest code each time. The strict security policy reduces that risk but cannot remove it.
- JavaScript cannot guarantee that a password is wiped from memory. Locking drops every reference to keys and decrypted data.
- The server can see how many items a user has, their rough sizes and when they change. Pictures can be guessed by size.
- A dishonest server could return an older version of an item. This design does not detect that.

## 3. Database schema

Four tables. Times are whole numbers (milliseconds, UTC). Encrypted values, IVs, salts and hashes are base64url text, which avoids conversion work inside the 10 ms CPU limit.

### `users`: one row per person

| Column | Type | Rules | Meaning |
|---|---|---|---|
| `id` | text | primary key | Random ID made in the browser |
| `identifier` | text | required, unique | Lower-case username, or phone number in international format such as `+919876543210`; readable by the server |
| `identifier_type` | text | `username` or `phone` | Which kind it is; phone numbers are never treated as verified |
| `kdf_salt` | text | required | Random 16-byte salt for Argon2id |
| `kdf_memory_kib` | integer | required, 65536 | Argon2id memory |
| `kdf_iterations` | integer | required, 3 | Argon2id iterations |
| `kdf_parallelism` | integer | required, 1 | Argon2id lanes |
| `login_key_hash` | text | required | SHA-256 of the login key |
| `wrapped_vault_key` | text | required | Vault key encrypted with the unlocking key |
| `wrapped_vault_key_iv` | text | required | IV for the line above |
| `recovery_login_key_hash` | text | required | SHA-256 of the recovery login key |
| `recovery_wrapped_vault_key` | text | required | Vault key encrypted with the recovery unlocking key |
| `recovery_wrapped_vault_key_iv` | text | required | IV for the line above |
| `crypto_version` | integer | required, 1 | Lets the format be upgraded later; also bound into both wrapped keys |
| `recovery_confirmed_at` | integer | empty until confirmed | When the user confirmed saving the current recovery key; cleared whenever a new key is made |
| `created_at` | integer | required | |
| `updated_at` | integer | required | |

### `sessions`: who is signed in

| Column | Type | Rules | Meaning |
|---|---|---|---|
| `token_hash` | text | primary key | SHA-256 of the cookie's random 256-bit token, so a leaked database cannot be used to sign in |
| `user_id` | text | required, links to `users.id`, removed with the user | |
| `created_at` | integer | required | |
| `expires_at` | integer | required | 12 hours after login at most; locking ends it sooner |

Indexes: `user_id`, `expires_at`.

### `vault_items`: every section, app, account and picture

| Column | Type | Rules | Meaning |
|---|---|---|---|
| `user_id` | text | required, links to `users.id`, removed with the user | Owner |
| `id` | text | required | Random ID made in the browser |
| `ciphertext` | text | required, up to 64 KB | The encrypted item |
| `iv` | text | required | Fresh for every save |
| `crypto_version` | integer | required, 1 | Also bound into the encryption |
| `revision` | integer | required, starts at 1 | Goes up on each save; stops two devices silently overwriting each other |
| `updated_at` | integer | required | |
| `deleted_at` | integer | empty unless deleted | Makes undo possible |

Primary key: `user_id` + `id`. Index: `user_id` + `deleted_at`.

**Why one table and not separate sections, apps and accounts tables?** Separate tables would show the server your structure: how many sections you have and which accounts belong to which app. Here the kind of item, its parent, its order and its name are all inside the encrypted part.

What is inside the encrypted part (the server never sees this):

| Kind | Contents |
|---|---|
| Section | name, order, picture ID |
| App | section ID, name, order, picture ID, icon name, tile colour |
| Account | app ID, name, order, ordered list of fields (ID, type, label for custom fields, value) |
| Picture | 128px image data: WebP, or JPEG where the browser cannot make a small enough WebP |

### `rate_limits`: slowing down password guessing

| Column | Type | Rules | Meaning |
|---|---|---|---|
| `key_hash` | text | primary key | Keyed hash of the action plus identifier and/or IP address; no raw IP is stored |
| `failures` | integer | required | Count in the current window |
| `window_started_at` | integer | required | |
| `expires_at` | integer | required, indexed | When the row can be cleared |

### Deleting and undo

Deleting a section also marks its apps, accounts and pictures as deleted, in one all-or-nothing step. The Undo message shows for 6 seconds, as in the mockup. Marked rows are erased for good on the first login or save more than one hour later. D1's own point-in-time backups can still hold the encrypted rows for up to 7 days on the Free plan or 30 days on the Paid plan.

## 4. Sign-in, lock and recovery

- **Usernames:** 3 to 32 letters, numbers, dots, dashes or underscores, with at least one letter. Capitals do not matter.
- **Phone numbers:** stored in international format. Spaces, dashes and brackets are ignored. A valid 10-digit Indian mobile number (starting with 6, 7, 8 or 9) is treated as +91. Any other number needs `+` and its country code.
- **Password rules, checked in the browser:** at least 12 characters, not on a list of common passwords bundled in the app, and not containing the username or phone number. The password is never sent out to be checked. The same rules apply when changing or recovering a password.
- **Confirming the recovery key:** after sign-up, recovery or making a new key, the user must confirm they saved it before continuing. If they close the app first, the next login says the key was never confirmed and offers to make a new one.
- **Unknown usernames:** login gives the same reply as for a wrong password, including a made-up but consistent salt. Sign-up must still say when a name is taken.
- **Login limits:** 5 failures per identifier and IP in 15 minutes, 30 per IP in 15 minutes, and 100 per identifier in 1 hour. Recovery has the same limits. Sign-ups are limited to 5 per IP per hour. Cloudflare's rate limiter also runs first as a rough filter; its counts are approximate, so the database holds the exact ones.
- **Trade-off:** someone could deliberately use up the limit for your username and delay your next login by up to an hour. They still could not get in.
- **Cookie:** `__Host-` prefix, HttpOnly, Secure, SameSite=Strict. The API also checks that changes come from this site.
- **Lock, auto-lock after 5 minutes without activity, and page refresh:** all clear keys and decrypted data. Lock and auto-lock also end the server session. Unlocking is a full login, so it needs a connection.
- **Auto-lock while hidden:** phones pause timers in background apps. When the app becomes visible again it first compares the clock with the last activity, and locks before showing any vault data if 5 minutes have passed.
- **Change password (signed in):** needs the current password. Makes a new salt and re-wraps the vault key, then ends all other sessions. The recovery key keeps working.
- **New recovery key (signed in):** needs the current password. The new key is shown once and the old one stops working.
- **Recovery:** enter identifier, recovery key and a new password. The vault key is re-wrapped, a new recovery key is shown once, the old one stops working, and every other session ends. Vault items do not need re-encrypting.

"Plus current password" means the browser sends a login key freshly made from it, never the password. Wrong attempts count towards the login limits.

### API

| Address | Purpose | Needs login |
|---|---|---|
| `POST /api/auth/params` | Get salt and Argon2id settings | No |
| `POST /api/auth/signup` | Create user, start session | No |
| `POST /api/auth/login` | Check login key, start session, return wrapped vault key | No |
| `POST /api/auth/recovery/start` | Check recovery login key, return recovery-wrapped vault key | No |
| `POST /api/auth/recovery/finish` | Check it again, then save new password and recovery data | No |
| `POST /api/auth/logout` | End session (used by Lock) | Yes |
| `POST /api/account/password` | Change password, end all other sessions | Yes, plus current password |
| `POST /api/account/recovery-key` | Save a new recovery key's data | Yes, plus current password |
| `POST /api/account/recovery-confirmed` | Record that the recovery key was saved | Yes |
| `POST /api/account/delete` | Permanently delete the user and everything they stored | Yes, plus current password |
| `GET /api/vault/items` | Fetch encrypted items, in pages | Yes |
| `POST /api/vault/changes` | Create, update, delete or restore items in one step | Yes |

## 5. Design

The mockup's colours, sizes, wording and flow are kept: Figtree type, green `#0B5D4A`, page `#F2F5F4`, text `#14211D`, bottom action buttons, bottom sheets and the Undo message.

The mockup does not cover everything you asked for. My proposals:

| Gap | Proposal |
|---|---|
| No way to use the recovery key | "Forgot your password?" on the login screen, leading to a matching recovery screen |
| Fields can move up only; sections, apps and accounts cannot be reordered | Add a down arrow beside the up arrow, and an "Edit order" button on each list that shows the same arrows |
| Passwords are readable while editing | Mask them there too, with Show |
| Uploaded pictures cannot be removed | "Remove picture" beside "Change picture" |
| Font loads from Google | Bundle Figtree inside the app |
| Nowhere for change password, new recovery key, export, import and account deletion | A "Settings" screen in the same style, opened from the home screen |
| No desktop layout | Sections in a side menu, built in stage 5 |

**Icons:** about 150 popular brands from Simple Icons, matched by app name, shipped together in one file. Loading icons one at a time would reveal which apps you use. Simple Icons has Instagram, Facebook, X, YouTube and Gmail, but no longer LinkedIn, Amazon or Microsoft. Those, plus Yahoo, Slack and Skype, come from Font Awesome Free Brands (CC BY 4.0, credited in the icon file). Any other name gets a letter tile. `npm run icons` rebuilds the file.

**Clipboard:** 30 seconds after a password or custom field is copied, the app tries to clear the clipboard. The message says this may not always work: browsers can refuse when the app is in the background, and clipboard history may keep a copy. The app cannot see what is on the clipboard, so clearing can also remove something copied from another app in the meantime.

**Pictures:** PNG, JPEG or WebP up to 10 MB, judged by the file's contents and not its name. Each is redrawn at 128px, which drops location and other hidden data, before it is encrypted.

**The same thing changed on two devices:** edits to different things are combined. If both changed the same account's name or fields, the app shows both versions and asks which to keep. Nothing is deleted if something inside it changed elsewhere.

**Items that cannot be opened:** every decrypted item is checked before use. One that fails is listed on the home screen, and stays stored exactly as it was. Items whose section or app is gone are listed there too, with a button that moves them to a new section.

**Account list:** the hint under an account's name never shows a password, note or custom field.

**Custom fields:** may hold a PIN or another secret, so their values are hidden like passwords, with Show, and search never looks at them.

**Undo:** works before Done, while it is saving and after. After Done, or from another screen, it saves the old value straight away. If it can't, an error stays on screen, with Try again where that can help. It never replaces a newer change without asking.

**Back button:** goes back one screen, closes an open sheet, or asks about unsaved changes. The browser's history holds only a step number, never a name or ID, and the address never changes. Locking goes back to the first step.

**Wide screens:** from 900px, the sections are in a side menu with Settings and Lock. Narrower screens, including most tablets, keep the phone layout. The menu asks about unsaved changes just as the Back button does.

**Installed app:** the service worker stores only the app's own public files, from a list made when the app is built. Each must match its SHA-256 hash, or the whole new version is refused. It ignores `/api/` and never stores a reply while running. A new version shows "Update available" and waits for a tap, which is refused while something is unsaved. It is a small file of our own in `pwa/` instead of `vite-plugin-pwa`, as that is easier to check.

## 6. Browser security

- Content Security Policy: everything blocked by default, then only the app's own files allowed. No inline scripts and no other sites. Uploaded pictures appear through temporary in-memory addresses.
- One exception is needed: `wasm-unsafe-eval`, because hash-wasm runs Argon2id as WebAssembly. It does not allow ordinary JavaScript `eval`.
- Also: no framing by other sites, no referrer, HTTPS only, and `no-store` on every API reply.
- Static files get these headers from a `_headers` file. Cloudflare does not apply that file to Worker replies, so the API sets its own.
- No analytics and no third-party scripts. All text is shown as text, never as HTML.

## 7. Cloudflare setup

| Need | How |
|---|---|
| API Worker | Add an entrypoint to `cloudflare.config.ts`, with `runWorkerFirst` for `/api/*` |
| Database | `bindings.d1()` in the same file |
| Rough rate limiter | `bindings.rateLimit()` |
| Server secret for made-up salts and hashed rate-limit keys | `bindings.secret()`; the local value stays in a git-ignored file |
| Table changes | Drizzle writes SQL files into `migrations/`; `cf d1 migrations apply` runs them |

Two safety points from the docs:

1. `cf d1 migrations apply` changes the **online** database unless `--local` is added. I will always use `--local` until you approve otherwise.
2. `cf deploy` can create missing databases by itself. I will not run it without your approval, and will use `--no-provision` when we do deploy.

To confirm in stage 3: the migration command asks for a database ID, and we will not have one until an online database exists. I will test how this works locally before relying on it.

### Export, import and account deletion (stage 5)

- **Export:** one encrypted file, made in the browser. Its key comes from a separate passphrase through Argon2id with its own random salt. The master password and vault key are not in the file. The current password is checked in the browser first. The passphrase follows the password rules, is typed twice and must differ from the password. One readable line holds the format, salt and IV, and is bound into the encryption.
- **Import:** the file is decrypted in the browser and every item is re-encrypted with this vault's key before being saved. Imported sections are added; nothing existing is overwritten. The whole file is checked before anything is sent, and every item gets a new ID. More than 50 items need several requests, so a lost connection can leave part of an import saved; trying again adds only what is missing.
- **Account deletion:** needs the current password and a clear warning. The user, sessions and all vault items go in one step, or none do, with no undo. Encrypted copies can remain in D1's backups for the 7 or 30 days noted in section 3.

Main packages, added only when a stage needs them: `hono`, `drizzle-orm`, `drizzle-kit`, `hash-wasm`, `vitest`, `@cloudflare/vitest-plugin`, `simple-icons`, `@fontsource-variable/figtree`, and `playwright-core` for tests in the Chrome or Edge already on this computer.

## 8. Stages

| Stage | Built | Checked by |
|---|---|---|
| 1. Plan | This document | Your approval |
| 2. Encryption | NFKC normalising, key derivation, wrapping, item encryption, recovery key, password generator | Published test vectors, round trips, wrong keys, altered data, swapped items, no repeated IVs, Argon2id timing |
| 3. Accounts | Database, API, sign-up, login, password rules, phone format, recovery, recovery-key confirmation, change password, new recovery key, lock, auto-lock | API tests, rate-limit tests, auto-lock after time in the background, and a check that nothing secret appears in any request or database row |
| 4. Vault | Sections, apps, accounts, fields, pictures, icons, search, undo, clipboard clearing | Tests plus a full walk-through against the mockup on a phone-sized screen |
| 5. Finish | PWA install, desktop side menu, encrypted export and import, account deletion, security review | Policy tested on the built app, service-worker cache inspected, dependency audit |

Each stage ends with a stop for your approval, then a git commit. Only fake data is used.

## 9. Not included

Because you did not ask for them: offline access to the vault, sharing between users, browser autofill, and importing from other password managers.

## 10. Security review (stage 5, 26 December 2026)

Done by the same assistant that wrote the code, on the built app with a local database. It does not replace an independent review.

| Checked | How | Result |
|---|---|---|
| Nothing secret is sent or stored readable | Tests search every request and the whole database for passwords, keys, names and pictures | Passed |
| Every vault query uses the signed-in user's ID | Read each query, and tests with a second user | Passed |
| Security policy | Real browser: inline scripts, `eval`, other sites and outside code are blocked, and the app works without breaking the policy | Passed |
| Service worker | Real browser: its store was listed after using a vault, and searched for API replies | Only the app's public files |
| Browser storage, history and address | Real browser and a rule that fails the tests if the code uses them | Empty; history holds only step numbers |
| Export files | Wrong passphrase, changed bytes, weaker settings and badly formed contents | All refused, nothing changed |
| Account deletion | Made each step fail in turn, and changed the password at the same moment | All or nothing |
| Packages | `npm audit` | None in what users receive; one problem in a development tool, below |

### Still unsolved

1. **Development tool:** `drizzle-kit`, which writes the database files, uses an old `esbuild` with a moderate warning. It affects only that tool's development server, which this project never starts, and it is not in the app. The offered fix is a much older version, so it was left.
2. **Over the free plan's 10 ms limit:** tested online in stage 6. 49 of 57 saves, nearly all from large imports, and 2 of 3 sign-ups went over. None was stopped, but Cloudflare may stop them. Imports now send fewer items at a time (section 12). That version has not been measured online.
3. **No recorded test on a real phone:** installing, saving an export file and the Back gesture were tested only in Chrome on a computer.
4. **No independent review** of the encryption or the code.
5. **Built into this design:** the honest limits in section 2, sign-up showing which names are taken, and someone being able to delay another person's sign-in.
6. **Export files can be guessed at offline** by anyone who has a copy, without any limit on tries. Only a strong passphrase protects them.
7. **Cloudflare settings that rewrite pages** must stay off for this site. The service worker would refuse the changed page, and updates would stop arriving.
8. **Request logs:** Cloudflare's logs are on in `cloudflare.config.ts`. They can hold visitor addresses and random item IDs, but no vault contents.

## 11. Going online (stage 6)

- **Sign-ups** are closed unless the server setting `SIGN_UPS` is exactly `open`. The server refuses new accounts before reading anything sent, so it says nothing about which names exist. Only the build modes `local-open` and `online-open` open them.
- **Online builds** need a build mode starting with `online`. All others use a made-up database ID, so a plain `cf deploy` cannot reach the real database.
- **The sign-up screen** says that this is a demo and not to store real passwords in it.
- **Online since 26 December 2026** at https://passgufa.gufalabs.workers.dev, with sign-ups closed after testing. Sign-up, sign-in, recovery, sign-in limits, export, a 5,000-item import and account deletion worked with fake data.
- **The quick limiter reacts late** and let a burst of 100 requests through, so the exact limits in the app's database are the ones to rely on.
- **The app is now called PassGufa.** The encryption labels, export format and database keep the old name, `password-manager`. Changing the labels or format could make existing vaults and exports unreadable.
- [DEPLOY.md](DEPLOY.md) has the test results, steps, costs, and how to undo a release or go offline.

## 12. Smaller imports, demo and public code (stage 7)

- **Imports** send at most 50 items and about 300,000 encrypted characters per request, instead of 200 and 1.5 million. The API, database and saved data are unchanged, and other saves work as before. IDs are fixed before the first request, so trying again cannot add an item twice. Tested on a computer with 5,000 fake items and one lost answer. Not measured online.
- **The demo** is the normal vault code with a random key and a stand-in for the server that lives in the page's memory (`src/demo`). It has no account, so Settings and Lock are left out, and leaving does not even send a sign-out. Tests check that it makes no API request and leaves nothing in the browser's storage, and that the stand-in accepts and refuses the same changes as the real API.
- **Older accounts:** `tests/fixtures` holds a fake account and export file made before this stage. Tests open both, so a change that would break existing data fails. The fixtures must never be made again to get a test to pass.
- **Licences** of other people's work that is sent to browsers are in `public/licences.txt`, written by `npm run licences`.
