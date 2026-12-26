# Putting PassGufa online

**Status:** nothing is online yet. This was checked against Cloudflare's documentation and version 1.4.0 of its `cf` tool on 26 December 2026. The steps marked ☁ change something online and have not been tried yet.

Run every command in PowerShell, in the project folder.

## What it costs

Everything here fits Cloudflare's **Workers Free** plan. On that plan you aren't charged for going over a limit: requests fail until the limit resets at midnight UTC (05:30 in India).

| Free plan limit | What it means here |
|---|---|
| 100,000 requests a day | Signing in, loading and saving count. The app's own files don't |
| 10 ms of processing per request | **The main risk.** Large imports may go over it, so they need testing online |
| 5 million database rows read and 100,000 written a day | Far more than a demo needs |
| 500 MB per database, 5 GB per account | Far more than a demo needs |
| 0.5 GB of logs a day, kept for 7 days | Logging stops for the day if this is reached |

**What could cost money or need a card:**

- **The Workers Paid plan**, at least $5 a month, plus charges for heavy use. If the dashboard suggests upgrading, say no.
- **An account already on Workers Paid.** The paid prices then apply. Check your plan in the dashboard before you start.
- **Your own domain name.** You don't need one: the `workers.dev` address is free.

Cloudflare asks for a payment method when you buy something. Its documentation doesn't mention one for the free plan. If it asks you for a card, stop there: something other than these steps is being bought.

## First release

### 1. Sign in

```powershell
npx cf auth login
```

Opens Cloudflare in your browser and lets the `cf` tool on this computer manage your account. Check that the code shown matches, then approve. Never paste a password, token or secret into a chat.

```powershell
npx cf auth whoami
```

Shows which account you're signed in to. Changes nothing.

Optional: `npx cf cli telemetry disable` stops the tool from sending usage statistics to Cloudflare.

### 2. Check that the name is free

```powershell
npx cf workers list
```

```powershell
npx cf d1 list
```

These list your Workers and databases, and change nothing. If there is already a Worker called `passgufa` or a database called `password-manager`, **stop**: this is the first release, so something else is using the name. Pages apps are not in these lists.

**The database keeps the name `password-manager`**, from before the app was called PassGufa. Never touch anything else in the account.

### 3. ☁ Create the database

```powershell
npx cf d1 create --name password-manager
```

Makes an empty online database, as close to you as possible. It prints an ID. Copy it into `cloudflare.config.ts`:

```ts
const ONLINE_DATABASE: string | null = 'the ID'
```

The ID isn't a secret, so it can go in git. Until it's there, every `online:` command except `online:secret` refuses to run.

### 4. ☁ Make the tables

```powershell
npx cf d1 migrations apply PASTE-THE-ID-HERE
```

Runs the files in `migrations` that this database hasn't had yet. The first time, that makes the empty tables. Without `--local`, this changes the **online** database.

### 5. Make the online secret

```powershell
npm run online:secret
```

Saves a new random `SERVER_SECRET` in `.cloudflare/online-secret.json`, a folder git ignores. It doesn't show it, and it isn't the local one.

The server uses this secret to scramble its sign-in limits and to hide which usernames exist. It can't open anyone's vault, so you don't need a copy.

### 6. Practise

```powershell
npm run online:check
```

Builds the app and shows what would be sent, without sending it. Look for `SIGN_UPS ("closed")`.

### 7. ☁ Deploy

```powershell
npm run online:first-deploy
```

Builds the app, then sends it and the secret to Cloudflare. If you've never used a `workers.dev` address, it asks you to choose one. That name is public, so don't use your real name unless you want to. It then prints the app's address, like `https://passgufa.your-name.workers.dev`.

```powershell
Remove-Item .cloudflare/online-secret.json
```

Deletes the secret from this computer. Cloudflare keeps its copy and uses it for later releases.

## Opening and closing sign-ups

**Every normal release has sign-ups closed.** People who already have an account can still sign in and recover it.

```powershell
npm run online:deploy-open
```

☁ Releases the app with sign-ups **open** to anyone who has the address.

```powershell
npm run online:deploy
```

☁ Releases the app with sign-ups **closed**.

To check, open the app and tap **Create an account**.

## Later releases

1. Run `npm test`. Every test should pass.
2. If there are new files in `migrations`, repeat step 4 **before** deploying.
3. Run `npm run online:deploy`.

People with the app open see **Update available**.

## Undoing a bad release

In the [Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/workers-and-pages):

1. Open **Workers & Pages**, then **passgufa**, then **Deployments**.
2. Next to the last good version, open the **⋯** menu and choose **Rollback**.

It can take a little while to reach everywhere. Take care:

- **Sign-ups go back too.** If that version was released with sign-ups open, they open again. Run `npm run online:deploy` from good code to close them.
- **The database doesn't go back.** Undoing a release never changes people's data.

### If the database itself is damaged

The free plan can restore it to any minute in the last 7 days. **Everything saved since that minute is lost, for everyone**, so take the app offline first.

```powershell
npx cf d1 time-travel get-bookmark PASTE-THE-ID-HERE
```

Shows a marker for the database as it is now. Keep it, as it lets you undo the restore.

```powershell
npx cf d1 time-travel restore PASTE-THE-ID-HERE --timestamp "2026-12-31T09:30:00Z"
```

☁ Puts the database back to that time, which is in UTC (India time minus 5 hours 30 minutes). Accounts deleted after that time come back too, so delete them again.

## Taking the app offline

**Fastest, in the dashboard:** open **Workers & Pages**, then **passgufa**, then **Settings**, then **Domains & Routes**. Next to `workers.dev`, choose **Disable**.

**Or with a command:**

```powershell
npm run online:off
```

☁ Releases a version with no web address.

Either way, no data is deleted, and `npm run online:deploy` puts the app back online. While it's off, nobody can sign in or export. Installed copies still open, but can't connect.

### Deleting it for good

Let people export first. Then:

```powershell
npx cf workers delete passgufa
```

☁ Deletes the app, but not its database.

```powershell
npx cf d1 delete PASTE-THE-ID-HERE
```

☁ Deletes the database, with every account and vault. Cloudflare can bring it back for 7 days (`npx cf d1 undelete PASTE-THE-ID-HERE`), and after that it's gone.

## When you've finished

```powershell
npx cf auth logout
```

Signs this computer out of Cloudflare. The app stays online.

## Good to know

- **Logs:** Cloudflare keeps request logs for 7 days. They can include visitors' IP addresses and random item IDs, but not vault contents.
- **Sign-in limits:** Cloudflare's quick limit of 60 requests a minute is approximate and counted separately in each region. The exact limits are in the app's own database.
- **Old versions have no address of their own.** `previewUrls: false` makes sure of that. Otherwise an old version with sign-ups open could still be reached.
