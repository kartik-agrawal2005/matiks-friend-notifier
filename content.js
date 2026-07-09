/* ============================================================
   Matiks Friend Notifier — Content Script (ISOLATED world)
   ============================================================
   Relays messages from the MAIN world inject.js to the
   background service worker via chrome.runtime.sendMessage.
   
   inject.js (MAIN) → window.postMessage → content.js (ISOLATED)
                                          → chrome.runtime.sendMessage → background.js
   ============================================================ */

(function () {
  'use strict';

  const MSG_SOURCE = 'MATIKS_NOTIFIER_INJECT';
  let lastAuthSent = '';

  window.addEventListener('message', (event) => {
    // Only accept messages from our inject script
    if (event.source !== window || event.data?.source !== MSG_SOURCE) return;

    const { type, source, ...data } = event.data;

    switch (type) {
      case 'AUTH_TOKEN':
        if (data.authHeader && data.authHeader !== lastAuthSent) {
          lastAuthSent = data.authHeader;
          try {
            chrome.runtime.sendMessage({
              type: 'AUTH_CAPTURED',
              authHeader: data.authHeader,
              endpoint: data.endpoint
            });
            console.log('[Matiks Notifier] 🔑 Auth token relayed to background');
          } catch (e) { }
        }
        break;

      case 'REFRESH_TOKEN':
        if (data.refreshToken) {
          try {
            chrome.runtime.sendMessage({
              type: 'REFRESH_TOKEN_CAPTURED',
              refreshToken: data.refreshToken,
              apiKey: data.apiKey,
              idToken: data.idToken
            });
            console.log('[Matiks Notifier] 🔄 Refresh token relayed to background');
          } catch (e) { }
        }
        break;

      case 'FRIEND_DATA':
        if (data.friends && Array.isArray(data.friends)) {
          try {
            chrome.runtime.sendMessage({
              type: 'FRIEND_DATA_INTERCEPTED',
              friends: data.friends
            });
            console.log(`[Matiks Notifier] 👥 ${data.friends.length} friends relayed to background`);
          } catch (e) { }
        }
        break;
    }
  });

  console.log('[Matiks Notifier] ✅ Content script (ISOLATED) listening for messages from page');
})();
