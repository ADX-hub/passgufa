# Putting PassGufa online

**Status:** online since 26 December 2026 at **https://passgufa.gufalabs.workers.dev**, with sign-ups **closed**. It is a demo for fake data only.

The first release followed these steps, with version 1.4.0 of Cloudflare's `cf` tool. [What happened](#what-happened-on-26-december-2026) has the results. The steps marked ☁ change something online. Restoring the database, rolling back, taking the app offline and deleting it have not been tried.

Run every command in PowerShell, in the project folder.

## What it costs

Everything here fits Cloudflare's **Workers Free** plan. On that plan you aren't charged for going over a limit: requests fail until the limit resets at midnight UTC (05:30 in India).

| Free plan limit | What it means here |
|---|---|
| 100,000 requests a day | Signing in, loading and saving count. The app's own files don't |
| 10 ms of processing per request | **The main risk.** Large imports regularly went over it in testing. They now send fewer items per request, but that version hasn't been measured online. Cloudflare may stop requests that go over |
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
npx cf auth login --scopes account:read user:read workers_scripts:write d1:write workers_observability:read
```

Opens Cloudflare in your browser and lets the `cf` tool on this computer use your account. Check that the code shown matches, then approve within 5 minutes, or it expires. Never paste a password, token or secret into a chat.

**Keep the `--scopes` part.** Without it, the tool asks for hundreds of permissions, including billing. These five are enough: read the account, read your user details, change Workers, change D1 databases, and read logs. The Workers and database permissions still cover everything of that kind in the account, not only PassGufa.

The tool may save the sign-in as a readable file on this computer, so sign out when you've finished.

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

Builds the app, then sends it and the secret to Cloudflare, and prints the app's address.

Choose your account's `workers.dev` name in the dashboard first, under **Workers & Pages**, because the tool can't show it. That name is public, so don't use your real name unless you want to. This account's is `gufalabs`.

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

To check, open the app and tap **Create an account**. Or open https://passgufa.gufalabs.workers.dev/api/auth/signup, which shows `{"open":false}` when they are closed.

While sign-ups are open, **anyone** with the address can make an account, so close them as soon as you can.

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

Signs this computer out of Cloudflare. The app stays online. `npx cf auth whoami` should then say you're not logged in.

## Good to know

- **Logs:** Cloudflare keeps request logs for 7 days. They can include visitors' IP addresses and random item IDs, but not vault contents.
- **Sign-in limits:** Cloudflare's quick limit of 60 requests a minute is approximate, counted separately in each region, and a few seconds late. The exact limits are in the app's own database.
- **Old versions have no address of their own.** `previewUrls: false` makes sure of that. Otherwise an old version with sign-ups open could still be reached.

## What happened on 26 December 2026

1. Put online with sign-ups closed, and checked that new accounts were refused.
2. Opened sign-ups for testing with fake data, then deleted every test account.
3. Closed sign-ups again. Three correctly formed sign-ups were refused (`403 sign_ups_closed`), the app showed "Sign-ups are closed" with no form, and the number of accounts didn't change.
4. Later the same day, released the demo and smaller import requests (stage 7), with sign-ups closed. The app files online matched the build. A complete sign-up was refused, the demo sent and saved nothing, and the security headers were in place. No import was run online with this version.

Nothing else in the Cloudflare account was changed. No payment card was asked for, and the plan wasn't changed.

### What worked

- Sign-up, sign-in, recovery, export and account deletion. The old password and old recovery key stopped working after recovery.
- An import of 5,000 items with 60 pictures (4.7 MB), the most a vault can hold, in about 25 seconds. This was the first version, which sent up to 200 items per request.
- The sixth wrong sign-in or recovery try was refused for about 15 minutes, and pretending to have another address didn't help.
- The security headers were on every page checked, and requests from another site were refused.

### What to know

- **A full vault takes about 35 seconds to open.**
- **The quick limit is late.** A burst of 100 requests all got through. Steady requests were refused after about 5 seconds.
- **Not tested online:** the limit of 5 new accounts an hour from one address. It passes its local tests.
- One test account was removed directly in the database, because the test script had lost its password.

### Processing time against the 10 ms limit

| Request | Measured | Typical | Highest | Over 10 ms |
|---|---|---|---|---|
| Saving, nearly all from large imports | 57 | 15 ms | 43 ms | **49** |
| Creating an account | 3 | 18 ms | 21 ms | **2** |
| Loading the vault | 134 | 3 ms | 14 ms | 4 |
| Starting recovery | 8 | 5 ms | 16 ms | 1 |
| Signing in | 15 | 6 ms | 12 ms | 1 |
| Finishing recovery | 1 | 8 ms | 8 ms | 0 |
| Deleting an account | 2 | 8 ms | 8 ms | 0 |

Every one of these requests finished. Cloudflare may still stop requests that go over, with error 1102. If that happens during an import, **Try again** adds only what's missing.

**These figures are from the first version**, which sent up to 200 items per request. Imports now send at most 50. That version hasn't been measured online, so its processing time and total import time there aren't known. On a computer, it imported 5,000 fake items with one lost answer, and **Try again** finished the import without duplicates.
