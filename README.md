<div align="center">

![Matiks Friend Notifier Banner](assets/banner.png)

# 🔔 Matiks Friend Notifier

**Never miss when your friend comes online on [Matiks](https://www.matiks.in)!**

A Chrome extension that monitors your friends' online status on Matiks and sends you desktop notifications the moment they come online — even when you don't have Matiks open.

[![Chrome Extension](https://img.shields.io/badge/Platform-Chrome%20Extension-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-34A853?style=for-the-badge&logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow?style=for-the-badge)](LICENSE)

---

[Features](#-features) · [Installation](#-installation) · [How It Works](#-how-it-works) · [FAQ](#-faq) · [Contributing](#-contributing)

</div>

## ✨ Features

| Feature | Description |
|---------|-------------|
| 🔑 **Auto-Discovery** | Automatically captures your auth token when you visit Matiks — zero manual config |
| 🔄 **Auto-Renewing Tokens** | Captures Firebase refresh tokens to keep running **indefinitely** without re-login |
| 📡 **Background Polling** | Checks friend status every 30 seconds via Matiks GraphQL API |
| 🔔 **Desktop Notifications** | Native Chrome notifications with click-to-open Matiks |
| 🧠 **Smart Alerts** | 5-minute cooldown per friend to prevent notification spam |
| 👥 **Multiple Friends** | Watch as many friends as you want simultaneously |
| 📋 **Friend Cache** | See all your Matiks friends and click to watch any of them |
| 🎯 **Activity Tracking** | Shows what your friend is currently doing on Matiks |
| 🌙 **Works With Tab Closed** | Runs entirely in the background — no Matiks tab needed |

## 📦 Installation

### From Source (Developer Mode)

1. **Clone this repository**
   ```bash
   git clone https://github.com/kartik-agrawal2005/matiks-friend-notifier.git
   ```

2. **Open Chrome Extensions page**
   - Navigate to `chrome://extensions/`
   - Enable **Developer mode** (toggle in top-right corner)

3. **Load the extension**
   - Click **"Load unpacked"**
   - Select the cloned `matiks-friend-notifier` folder

4. **Pin the extension** (optional)
   - Click the puzzle icon 🧩 in Chrome toolbar
   - Pin "Matiks Friend Notifier"

## 🚀 Setup (One-Time)

1. After installing, go to [matiks.in](https://www.matiks.in) and **log in**
2. The extension **automatically captures** your auth token from network requests
3. Click the extension icon — the status badge should show **"✨ Auto-renewing"**
4. Type your friend's **username** and click **Watch**
5. **Close the Matiks tab** — the extension runs in the background!

> [!TIP]
> Once connected, expand the **"Live Friend Data"** section in the popup to see all your Matiks friends. Click any friend to start watching them instantly — no need to type usernames manually!

## ⚙️ How It Works

```
┌─────────────────────────────────────────────────────────┐
│                    FIRST VISIT ONLY                     │
│                                                         │
│  You visit Matiks ──→ Extension captures:               │
│                        • Bearer token (1hr)             │
│                        • Refresh token (weeks/months)   │
│                        • Firebase API key               │
└──────────────────────────┬──────────────────────────────┘
                           │
┌──────────────────────────▼──────────────────────────────┐
│                  RUNS FOREVER AFTER                     │
│                                                         │
│  Every 30s: Poll GetFriends API ──→ Check isOnline      │
│                                         │               │
│  Every 55min: Auto-refresh token        │               │
│                                         ▼               │
│  If 401: Auto-refresh ──→ Retry    Friend came online?  │
│                                    ──→ 🔔 Notification  │
└─────────────────────────────────────────────────────────┘
```

### Architecture

| Component | File | Role |
|-----------|------|------|
| **Manifest** | `manifest.json` | Extension config, permissions, content script registration |
| **Background Worker** | `background.js` | Polling, notifications, token refresh, state management |
| **Page Interceptor** | `inject.js` | Runs in Matiks page context to capture auth & refresh tokens |
| **Message Relay** | `content.js` | Bridges page context → extension background via messages |
| **Popup UI** | `popup.html/css/js` | Extension popup for managing watched friends |

### API Details

This extension reverse-engineered the Matiks GraphQL API:

- **Endpoint**: `https://server.matiks.org/api`
- **Query**: `GetFriends` with `FriendsFragment` (includes `isOnline`, `currActivity`)
- **Auth**: Firebase Bearer tokens via `securetoken.googleapis.com`
- **Fragments**: `UserPublicDetailFields` for user info (name, username, avatar, rating, etc.)

## 🤔 FAQ

<details>
<summary><b>Do I need to keep the Matiks tab open?</b></summary>

**No!** The extension runs entirely in the background. Just visit Matiks once to capture your auth token, then close the tab. The background service worker handles all polling independently.
</details>

<details>
<summary><b>How often do I need to re-login?</b></summary>

If the extension captures your **refresh token** (shown as "✨ Auto-renewing" in the popup), you **never** need to re-login. The refresh token lasts weeks/months and auto-renews the auth token every 55 minutes.

If it shows "Monitoring" instead, the auth token will expire in ~1 hour and you'll need to visit Matiks briefly.

**To ensure auto-renewal**: Log out of Matiks and log back in with the extension installed. This triggers the refresh token capture.
</details>

<details>
<summary><b>Can I watch multiple friends?</b></summary>

**Yes!** Add as many friends as you want. Each one is tracked independently with its own notification cooldown.
</details>

<details>
<summary><b>Will I get spammed with notifications?</b></summary>

**No.** There's a 5-minute cooldown per friend. If a friend goes offline and comes back online within 5 minutes, you won't get a duplicate notification.
</details>

<details>
<summary><b>What data does this extension access?</b></summary>

The extension only accesses:
- Your Matiks auth token (to make API calls on your behalf)
- The GetFriends API (to check who's online)
- Chrome notification & storage APIs (to show alerts and save settings)

It does **not** modify any data on Matiks, access any other websites, or send data to any third-party servers.
</details>

## 🛡️ Privacy

- **No data collection** — everything stays in your browser's local storage
- **No external servers** — only communicates with `server.matiks.org` (Matiks' own API)
- **No tracking** — zero analytics or telemetry
- **Open source** — audit the code yourself

## 🤝 Contributing

Contributions are welcome! Here's how:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

### Ideas for Contributions

- [ ] Sound alerts option
- [ ] Custom notification messages
- [ ] Friend grouping/categories
- [ ] Online history/analytics
- [ ] Firefox extension port
- [ ] Chrome Web Store listing

## 📄 License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.

## ⚠️ Disclaimer

This is an **unofficial** extension and is not affiliated with, endorsed by, or connected to Matiks in any way. It relies on Matiks' internal API which could change at any time. Use at your own discretion.

---

<div align="center">

**If this extension helped you catch your friend online, give it a ⭐!**

Made with ❤️ for the Matiks community

</div>
