// GENTILL Telegram Pairing Bot
// Send a WhatsApp phone number, get a WhatsApp pairing code back.
//
// How it works:
// - The bot reads its Telegram token ONLY from process.env.TELEGRAM_BOT_TOKEN.
// - When a user sends a phone number, Baileys requests a WhatsApp pairing
//   code for that number, fresh each time.
// - The socket stays connected for up to 3 minutes while the user enters
//   the code in WhatsApp — the code only works if the socket is still live,
//   because WhatsApp sends the credentials to that socket when the code is
//   entered. Only after the link completes (or the wait times out) is the
//   socket closed and the temporary auth state deleted.
// - No auth state, SESSION_ID or credential is stored for the paired number:
//   a temporary auth directory is created per request and deleted after the
//   wait ends (linked or timed out).
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const TelegramBot = require('node-telegram-bot-api');
const P = require('pino');
const { HttpsProxyAgent } = require('https-proxy-agent');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
} = require('@whiskeysockets/baileys');

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
if (!TOKEN) {
  console.error('ERROR: TELEGRAM_BOT_TOKEN is not set. Set the TELEGRAM_BOT_TOKEN environment variable to your Telegram bot token (from @BotFather) and restart.');
  process.exit(1);
}

const PORT = process.env.PORT || 3000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Health check (Render) ----------
const app = express();
app.get('/', (_req, res) => res.json({ ok: true }));
app.listen(PORT, () => console.log(`Health endpoint listening on port ${PORT}`));

// ---------- Telegram bot ----------
const bot = new TelegramBot(TOKEN, { polling: true });

const WELCOME = `👋 Welcome to the GENTILL pairing bot.\n\nSend me a WhatsApp phone number (country code, no +, e.g. 2348030559356) and I will send back a WhatsApp pairing code.\n\nThen open WhatsApp on that phone, go to Linked Devices > Link a device > Link with phone number, and enter the code.`;

bot.onText(/\/start/, (msg) => {
  bot.sendMessage(msg.chat.id, WELCOME).catch(() => {});
});

function normalizeNumber(text) {
  if (!text) return null;
  const cleaned = String(text).trim().replace(/[\s\-()]/g, '');
  const digits = cleaned.startsWith('+') ? cleaned.slice(1) : cleaned;
  if (!/^\d{10,15}$/.test(digits)) return null;
  return digits;
}

// Wait until the Baileys socket reports connection 'open' (the user entered
// the pairing code in WhatsApp and the link completed), or until `timeoutMs`
// passes. Resolves true on open, false on timeout.
function waitForLink(sock, timeoutMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve(false);
    }, timeoutMs);
    const onUpdate = ({ connection }) => {
      if (connection === 'open') {
        cleanup();
        resolve(true);
      }
    };
    const cleanup = () => {
      clearTimeout(timer);
      try { sock.ev.off('connection.update', onUpdate); } catch (_) { /* ignore */ }
    };
    sock.ev.on('connection.update', onUpdate);
  });
}

// Request a WhatsApp pairing code for `number` via Baileys, then keep the
// socket alive while the user enters the code in WhatsApp. The pairing code
// only works if the socket stays connected: when the code is entered,
// WhatsApp sends the credentials to that live socket and the connection
// opens. So the socket and its temporary auth dir are kept until the link
// completes or 180 seconds pass, then cleaned up.
// `onCode` is called with the code as soon as it is issued, so the user can
// enter it right away. Returns true if the number was linked, false if the
// 180s wait timed out.
async function requestPairingCode(number, onCode) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-pair-'));
  let sock = null;
  try {
    const { version } = await fetchLatestBaileysVersion();
    const { state, saveCreds } = await useMultiFileAuthState(tmpDir);
    sock = makeWASocket({
      version,
      logger: P({ level: 'silent' }),
      printQRInTerminal: false,
      auth: state,
      browser: ['Ubuntu', 'Chrome', '20.0.04'],
      agent: process.env.HTTPS_PROXY ? new HttpsProxyAgent(process.env.HTTPS_PROXY) : undefined,
    });
    sock.ev.on('creds.update', saveCreds);

    // Give the socket a moment to connect, then request the code (retry a few times).
    let code = null;
    let lastErr = null;
    for (let attempt = 1; attempt <= 6; attempt++) {
      await sleep(3000);
      try {
        code = await sock.requestPairingCode(number);
        if (code) break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!code) {
      throw new Error(lastErr ? lastErr.message : 'could not get a pairing code');
    }

    // Send the code to the user immediately, then wait for them to enter it.
    if (onCode) await onCode(code);

    // Wait for the link to complete (connection opens) or 180s, whichever first.
    return await waitForLink(sock, 180000);
  } finally {
    try { if (sock) sock.end(); } catch (_) { /* ignore */ }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
}

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const text = (msg.text || '').trim();
  if (!text) return;
  if (text.startsWith('/')) return; // commands handled above (/start); ignore others

  const number = normalizeNumber(text);
  if (!number) {
    await bot.sendMessage(chatId, 'Please send a valid WhatsApp number — country code, no +, digits only (10–15 digits), e.g. 2348030559356.').catch(() => {});
    return;
  }

  await bot.sendMessage(chatId, `Requesting a pairing code for ${number}…`).catch(() => {});
  try {
    const linked = await requestPairingCode(number, async (code) => {
      await bot.sendMessage(chatId, `Your WhatsApp pairing code is: ${code}\n\nOpen WhatsApp on ${number}, go to Linked Devices > Link a device > Link with phone number, and enter the code within a few minutes.`).catch(() => {});
    });
    if (linked) {
      await bot.sendMessage(chatId, `✅ ${number} is now linked to GENTILL. You can use the bot on WhatsApp.`).catch(() => {});
    } else {
      await bot.sendMessage(chatId, `The pairing code for ${number} expired — it was not entered in time. Send the number again and I will give you a new code.`).catch(() => {});
    }
  } catch (e) {
    await bot.sendMessage(chatId, 'Sorry, I could not get a pairing code for that number right now. Please check the number and try again in a minute.').catch(() => {});
  }
});

bot.on('polling_error', (err) => {
  console.log('Telegram polling error:', err && err.message ? err.message : err);
});

console.log('Telegram pairing bot started.');
