# PassGufa

A zero-knowledge password manager that runs in the browser and can be installed like an app. Everything is encrypted on your own device before it is saved, so the server can't read it.

**[Open PassGufa](https://passgufa.gufalabs.workers.dev)** and tap **Try the demo** to look around with made-up data. You don't need an account, and nothing is saved or sent.

> **This is a demo project. Don't keep real passwords in it.** It was built with [Claude Code](https://claude.com/claude-code), an AI coding tool, and has had **no independent security review**. New sign-ups are closed.

Built by [Abhishek Debnath](https://www.linkedin.com/in/abhishek-debnath-adx).

| Sign in | Your vault | An account |
|---|---|---|
| ![The sign-in screen, with a Try the demo button](docs/screenshots/sign-in.png) | ![Three sections with app icons](docs/screenshots/vault.png) | ![An account with a hidden password](docs/screenshots/account.png) |

![The same vault on a wide screen, with the sections in a side menu](docs/screenshots/desktop.png)

All data in the pictures is made up.

## Features

- **Organise** accounts into sections and apps, with your own pictures or built-in brand icons. Rename, reorder, delete and undo.
- **Store** emails, phone numbers, usernames, passwords, websites, notes and your own fields. Passwords and your own fields stay hidden until you tap Show.
- **Search**, copy, and make strong passwords.
- **Lock** with a tap, after 5 minutes without activity, or on reload.
- **Recover** a forgotten password with a recovery key, shown once.
- **Export and import** everything as one encrypted file.
- **Delete** your account and all of its data for good.
- **Use it** on phones, tablets and computers, and install it to the home screen.

## How the encryption works

```mermaid
flowchart TD
  subgraph device["Your device"]
    P["Your password"] -->|Argon2id| M["Master key"]
    M --> L["Login key"]
    M --> U["Unlocking key"]
    U -->|"locks and unlocks"| V["Vault key (random)"]
    V -->|"AES-256-GCM"| I["Your encrypted items"]
  end
  subgraph server["The server"]
    H["A hash of the login key"]
    W["The locked vault key"]
    E["The encrypted items"]
  end
  L -->|"proves it's you"| H
  V -->|"only while locked"| W
  I --> E
```

The server never gets your password, the unlocking key or an unlocked vault key, so it has nothing that opens your items. The recovery key works the same way: it opens a second locked copy of the vault key.

| What | How |
|---|---|
| Your password | Argon2id (64 MiB, 3 rounds) turns it into keys in the browser. The server stores only a hash of the login key |
| Your vault | AES-256-GCM with a random key. Names, pictures and the way things are organised are encrypted too |
| Export files | Encrypted in the browser with a separate passphrase. They hold neither your password nor your vault key |
| Signing in | Guesses are limited, and the page can't read the sign-in cookie |
| The page | A strict security policy allows only the app's own files. No analytics and no other sites |
| Offline files | Only the app's own public files are kept on the device. Vault data never is, not even encrypted |

[PLAN.md](PLAN.md) has the full design and the author's own security checks.

## Built with

React, TypeScript and Vite in the browser. Hono on Cloudflare Workers, with a D1 database and Drizzle, on the server. Web Crypto and hash-wasm for the encryption. Vitest and Playwright for the tests.

## Run it on your computer

You need [Node.js](https://nodejs.org) 24.7 or newer. These commands only use a local database. `npm install` downloads the packages, and nothing else goes online.

```sh
npm install
npm run setup:local
npm run build:open
npm run preview -- --port 4173 --strictPort
```

Then open http://localhost:4173. `setup:local` makes a local secret and database. `build:open` allows new accounts, and `npm run build`, the default, doesn't.

While changing the code, `npm run dev` shows changes straight away, but without installing or offline support, and with sign-ups closed.

**Commands that start with `npm run online:`, and database commands without `--local`, change an online Cloudflare account.** To put up your own copy, use your own database ID. [DEPLOY.md](DEPLOY.md) explains each step.

## Tests

```sh
npm test
```

This runs every test: the encryption, the app, the API with a temporary database, and the built app in a real browser. The browser tests need Chrome or Edge, and use an empty profile. They also check that a fake account and export file from an earlier version still open.

`npm run lint` looks for common mistakes.

## Known limits

- **No independent security review.** The checks so far were done by the same AI that wrote the code.
- **If you lose both your password and your recovery key, your vault is gone.** Nobody can reset it. The same goes for an export file and its passphrase.
- As with any web app, you trust the site to send honest code each time you open or update it.
- The server can see your username or phone number, how many items you have, roughly how big they are and when they change.
- A dishonest server could send back an older version of an item, and the app wouldn't notice.
- Malware, a harmful browser extension or someone using your unlocked device can see what you see.
- Someone could use up the sign-in tries for your username and delay you by up to an hour.
- Clearing the clipboard after 30 seconds may not always work, and clipboard history can keep a copy.
- You need a connection to sign in, view and save. Only the demo works without one.
- A vault holds 5,000 items at most. A full one took about 35 seconds to open online.
- The free hosting plan may stop requests that need too much processing. Large imports are sent in small pieces, so **Try again** adds only what's missing.
- After an account is deleted, Cloudflare's database backups can keep the encrypted data for up to 30 days.

## Where things are

| Folder | Contents |
|---|---|
| `src/crypto` | Keys and encryption |
| `src/account`, `src/vault` | Sign-in, locking, saving, search, export and import |
| `src/demo` | The demo's made-up data, and its stand-in for the server |
| `src/ui` | The screens |
| `worker`, `migrations` | The API and database tables |
| `pwa` | The service worker and the build step that lists its files |
| `tests` | Tests for the encryption, app, API and real browser |

## Security

Found a problem? See [SECURITY.md](SECURITY.md). Please don't post it publicly first.

## Licence

The code of this project is under the [MIT licence](LICENSE), Copyright (c) 2026 Abhishek Debnath.

**That licence doesn't cover other people's work in here.** The brand icons, the font and the list of common passwords keep their own licences, listed below.

## Credits

- **Icons:** [Simple Icons](https://simpleicons.org) (CC0 1.0). The Android robot is by Google (CC BY 3.0). LinkedIn, Amazon, Microsoft, Yahoo, Slack and Skype are from [Font Awesome Free](https://fontawesome.com) (CC BY 4.0), with changed colours and margins.
- **Font:** [Figtree](https://github.com/erikdkennedy/figtree) by the Figtree Project Authors (SIL Open Font License 1.1).
- **Common passwords:** from [Pwdb-Public](https://github.com/ignis-sec/Pwdb-Public) by Ata Hakçıl, through [SecLists](https://github.com/danielmiessler/SecLists) (both MIT). They come from old public leaks, and are here so the app can refuse them. Entries shaped like email addresses were removed.

[public/licences.txt](public/licences.txt) has the full texts. Brand names and logos belong to their owners, who don't endorse this project.
