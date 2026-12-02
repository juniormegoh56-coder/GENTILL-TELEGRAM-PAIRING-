# GENTILL Telegram Pairing Bot

A Telegram bot that issues WhatsApp pairing codes. Send it a WhatsApp phone
number and it sends back a pairing code to enter in WhatsApp.

## How to use

1. Open the Telegram bot and send `/start`.
2. Send a WhatsApp phone number — country code, no `+`, digits only,
   e.g. `2348030559356`.
3. The bot replies with a pairing code, e.g. `XXXX-XXXX`.
4. On that phone, open WhatsApp, go to **Linked Devices > Link a device >
   Link with phone number**, and enter the code within a few minutes.

The code is requested fresh from WhatsApp each time. No session, auth file
or credential is stored for the paired number — a temporary auth state is
created per request and deleted right after the code is issued.

## Deploy on Render (free tier)

1. Push this folder to a GitHub repo (or use Render's Blueprint from the repo).
2. In Render, create a new **Web Service** from the repo (or apply this
   `render.yaml` as a Blueprint). Build command is `npm install`, start
   command is `node index.js`, health check path is `/`.
3. Set the environment variable **`TELEGRAM_BOT_TOKEN`** in the Render
   dashboard (Environment tab) to the token from @BotFather on Telegram.
   Do not put the token in any file or commit it — set it only in Render.
4. Deploy. The bot starts polling Telegram once the service is live.

If `TELEGRAM_BOT_TOKEN` is missing, the service exits with a clear error
telling you to set it.

## Run locally

```bash
npm install
TELEGRAM_BOT_TOKEN=your-token-from-BotFather node index.js
```
