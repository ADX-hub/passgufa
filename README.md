# PassGufa

A password manager that runs in the browser and can be installed like an app on a phone or computer. Everything is encrypted on your own device before it is saved, so the server cannot read it.

**Status:** online as a demo at https://passgufa.gufalabs.workers.dev, with sign-ups closed. Nobody independent has checked its security. Use fake data only, and don't keep real passwords in it.

## What it does

- **Organises** accounts into sections and apps, with your own pictures or built-in brand icons. You can rename, reorder, delete and undo.
- **Stores** emails, phone numbers, usernames, passwords, websites, notes and your own fields. Passwords and your own fields stay hidden until you tap Show.
- **Helps** with search, a password generator and copying.
- **Locks** when you tap Lock, after 5 minutes without activity, and when the page is reloaded.
- **Closes sign-ups** unless the server is set to allow them. Existing users can still sign in and recover.
- **Recovers** a forgotten password with a recovery key, shown once.
- **Exports and imports** everything as one encrypted file.
- **Deletes** your account and all of its data for good.
- **Works** on phones, tablets and computers, with a side menu on wide screens.

## How it protects your data

| What | How |
|---|---|
| Your password | Never leaves the browser. Argon2id (64 MiB, 3 rounds) turns it into keys. The server gets only a login key made from it, and stores only a hash of that |
| Your vault | Encrypted with AES-256-GCM under a random key. Names, pictures and the way things are organised are encrypted too |
| Your recovery key | Never leaves the browser. It opens a second encrypted copy of the vault key |
| Export files | Encrypted in the browser with a separate passphrase and a new salt. They hold neither your password nor your vault key |
| Signing in | Guesses are limited, and the sign-in cookie can't be read by the page |
| The page | A strict security policy allows only the app's own files. No analytics and no other sites |
| Offline files | Only the app's own public files are stored on the device, each checked against a hash. API replies and vault data never are, not even encrypted |

[PLAN.md](PLAN.md) has the full design and the security review.

## Known limits

- **If you lose both your password and your recovery key, your vault is gone.** Nobody can reset it. The same goes for an export file and its passphrase.
- You need an internet connection to sign in, view and save. Without one, the app opens and says so.
- As with any web app, you trust the site to send honest code each time you open or update it.
- The server can see your username or phone number, how many items you have, roughly how big they are and when they change.
- A dishonest server could send back an older version of an item, and the app would not notice.
- Malware, a harmful browser extension or someone using your unlocked device can see what you see.
- Clearing the clipboard after 30 seconds may not always work, and clipboard history can keep a copy.
- Someone could use up the sign-in tries for your username and delay you by up to an hour.
- A very full vault is slow: with 5,000 items, the most it can hold, it took about 35 seconds to open online.
- Large imports often go over the free plan's processing limit. None was stopped in testing, but Cloudflare may stop one.
- An import too big for one request is saved in parts. If the connection drops, some items may be added already. **Try again** adds only the rest.
- After an account is deleted, Cloudflare's database backups can keep the encrypted data for up to 30 days.

## Run it on your computer

You need [Node.js](https://nodejs.org) 24.7 or newer. None of these commands touch anything online, apart from `npm install`, which downloads the packages.

1. `npm install` downloads the packages.
2. `npm run setup:local` makes a local secret and a local database.
3. `npm run build:open` builds the app with sign-ups open, so you can make a fake account. `npm run build` builds it with sign-ups closed, which is the default.
4. `npm run preview -- --port 4173 --strictPort` starts it at http://localhost:4173.

While changing the code, `npm run dev` shows changes straight away, but without installing or offline support, and with sign-ups closed.

| Command | What it does |
|---|---|
| `npm test` | Runs every test. The real-browser ones need Chrome or Edge, and use an empty profile and a temporary database |
| `npm run test:browser` | Runs only the real-browser tests |
| `npm run lint` | Looks for common mistakes |
| `npm run icons` | Rebuilds the bundled brand icons |
| `npm run app-icons` | Redraws the installed app's icons |

**Commands that start with `npm run online:`, and database commands without `--local`, are for your online Cloudflare account.** [DEPLOY.md](DEPLOY.md) explains each one.

## Where things are

| Folder | Contents |
|---|---|
| `src/crypto` | Keys and encryption |
| `src/account`, `src/vault` | Sign-in, locking, saving, search, export and import |
| `src/ui` | The screens |
| `worker`, `migrations` | The API and database tables |
| `pwa` | The service worker and the build step that lists its files |
| `tests` | Tests for the encryption, app, API and real browser |
