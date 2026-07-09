/* ============================================================
   Matiks Friend Notifier — MAIN World Injected Script
   ============================================================
   Runs in the PAGE's JS context (world: "MAIN") to intercept
   the page's actual fetch/XHR calls.
   
   Captures:
   1. Authorization Bearer tokens from request headers
   2. Firebase refresh tokens + API key from multiple sources:
      - securetoken.googleapis.com responses
      - identitytoolkit.googleapis.com responses  
      - IndexedDB (firebaseLocalStorageDb)
      - localStorage (firebase:authUser:*)
   3. GraphQL responses containing friend data
   ============================================================ */

(function () {
  'use strict';

  const MSG_SOURCE = 'MATIKS_NOTIFIER_INJECT';
  let refreshTokenSent = false;

  function postToContentScript(type, data) {
    window.postMessage({ source: MSG_SOURCE, type, ...data }, '*');
  }

  function sendRefreshToken(refreshToken, apiKey, idToken) {
    if (!refreshToken) return;
    refreshTokenSent = true;
    console.log('[Matiks Notifier] 🔄 Sending refresh token to background (apiKey:', apiKey ? apiKey.slice(0, 8) + '...' : 'none', ')');
    postToContentScript('REFRESH_TOKEN', {
      refreshToken: refreshToken,
      apiKey: apiKey,
      idToken: idToken
    });
  }

  // ══════════════════════════════════════════════════
  // 1. Scan ALL IndexedDB databases for Firebase auth
  // ══════════════════════════════════════════════════

  function scanIndexedDB(dbName) {
    try {
      const request = indexedDB.open(dbName);
      request.onsuccess = (event) => {
        try {
          const db = event.target.result;
          const storeNames = Array.from(db.objectStoreNames);
          console.log(`[Matiks Notifier] Scanning IndexedDB "${dbName}", stores:`, storeNames);
          
          for (const storeName of storeNames) {
            if (storeName.toLowerCase().includes('firebase') || 
                storeName.toLowerCase().includes('auth') ||
                storeName.toLowerCase().includes('storage')) {
              try {
                const tx = db.transaction(storeName, 'readonly');
                const store = tx.objectStore(storeName);
                const getAllReq = store.getAll();
                const getKeysReq = store.getAllKeys();

                getAllReq.onsuccess = () => {
                  const entries = getAllReq.result || [];
                  for (const entry of entries) {
                    // Try different structures Firebase might use
                    const candidates = [
                      entry?.value,           // { fbase_key, value: { stsTokenManager } }
                      entry,                  // Direct user object
                      entry?.value?.value,    // Nested
                    ];

                    for (const user of candidates) {
                      if (user?.stsTokenManager?.refreshToken) {
                        const rt = user.stsTokenManager.refreshToken;
                        const apiKey = user.apiKey || null;
                        const idToken = user.stsTokenManager.accessToken || user.stsTokenManager.idToken;
                        console.log(`[Matiks Notifier] ✅ Found refresh token in IndexedDB "${dbName}"/"${storeName}"`);
                        sendRefreshToken(rt, apiKey, idToken);
                        return;
                      }
                    }
                  }
                };
              } catch (e) { }
            }
          }
          db.close();
        } catch (e) { }
      };
      request.onerror = () => { };
    } catch (e) { }
  }

  function scanAllIndexedDB() {
    // Try known Firebase database names
    const dbNames = [
      'firebaseLocalStorageDb',
      'firebaseLocalStorage', 
      'firebase-auth-db',
      'firebase-heartbeat-database',
    ];
    
    for (const name of dbNames) {
      scanIndexedDB(name);
    }

    // Also use the databases() API if available to find all DBs
    if (indexedDB.databases) {
      indexedDB.databases().then(dbs => {
        for (const db of dbs) {
          if (db.name && (
            db.name.toLowerCase().includes('firebase') ||
            db.name.toLowerCase().includes('auth')
          )) {
            if (!dbNames.includes(db.name)) {
              console.log(`[Matiks Notifier] Found additional DB: ${db.name}`);
              scanIndexedDB(db.name);
            }
          }
        }
      }).catch(() => {});
    }
  }

  // Scan localStorage for Firebase auth (older SDK versions)
  function scanLocalStorage() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;

        // Firebase auth user: firebase:authUser:{apiKey}:{appName}
        if (key.startsWith('firebase:authUser:')) {
          try {
            const val = JSON.parse(localStorage.getItem(key));
            if (val?.stsTokenManager?.refreshToken) {
              const apiKey = key.split(':')[2];
              const idToken = val.stsTokenManager.accessToken || val.stsTokenManager.idToken;
              console.log('[Matiks Notifier] ✅ Found refresh token in localStorage');
              sendRefreshToken(val.stsTokenManager.refreshToken, apiKey, idToken);
              return;
            }
          } catch (e) { }
        }

        // Also check for raw Firebase persistence keys
        if (key.includes('firebase') && key.includes('token')) {
          try {
            const val = localStorage.getItem(key);
            if (val && val.length > 50) {
              console.log(`[Matiks Notifier] Potential Firebase token key: ${key}`);
            }
          } catch (e) { }
        }
      }
    } catch (e) { }
  }

  // Run scans after page loads and periodically retry
  function runAllScans() {
    if (refreshTokenSent) return;
    console.log('[Matiks Notifier] 🔍 Scanning for Firebase refresh token...');
    scanAllIndexedDB();
    scanLocalStorage();
  }

  if (document.readyState === 'complete') {
    setTimeout(runAllScans, 1500);
  } else {
    window.addEventListener('load', () => setTimeout(runAllScans, 1500));
  }

  // Retry scans periodically in case Firebase writes data after initial load
  let scanRetries = 0;
  const scanInterval = setInterval(() => {
    if (refreshTokenSent || scanRetries >= 10) {
      clearInterval(scanInterval);
      return;
    }
    scanRetries++;
    runAllScans();
  }, 5000); // retry every 5 seconds for up to ~50 seconds

  // ══════════════════════════════════════════════════
  // 2. Intercept Fetch — auth, refresh tokens, friend data
  // ══════════════════════════════════════════════════

  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const [resource, options] = args;
    const url = typeof resource === 'string' ? resource
      : (resource instanceof Request ? resource.url : String(resource));

    // Extract auth from headers
    if (options?.headers) {
      let auth = null;
      if (options.headers instanceof Headers) {
        auth = options.headers.get('authorization') || options.headers.get('Authorization');
      } else if (Array.isArray(options.headers)) {
        const entry = options.headers.find(([k]) => k.toLowerCase() === 'authorization');
        if (entry) auth = entry[1];
      } else if (typeof options.headers === 'object') {
        auth = options.headers['authorization'] || options.headers['Authorization'];
      }

      if (auth && auth.startsWith('Bearer ')) {
        postToContentScript('AUTH_TOKEN', { authHeader: auth, endpoint: url });
      }
    }

    if (resource instanceof Request) {
      const auth = resource.headers.get('authorization') || resource.headers.get('Authorization');
      if (auth && auth.startsWith('Bearer ')) {
        postToContentScript('AUTH_TOKEN', { authHeader: auth, endpoint: url });
      }
    }

    const response = await originalFetch.apply(this, args);

    // ── Intercept Firebase token endpoints ──
    if (url && (url.includes('securetoken.googleapis.com') || url.includes('identitytoolkit.googleapis.com'))) {
      try {
        const apiKey = (() => { try { return new URL(url).searchParams.get('key'); } catch(e) { return null; } })();
        const cloned = response.clone();
        cloned.json().then(data => {
          // securetoken uses snake_case: refresh_token, id_token
          // identitytoolkit uses camelCase: refreshToken, idToken
          const rt = data.refresh_token || data.refreshToken;
          const it = data.id_token || data.idToken;
          if (rt) {
            console.log('[Matiks Notifier] ✅ Captured refresh token from Firebase network call');
            sendRefreshToken(rt, apiKey, it);
          }
        }).catch(() => { });
      } catch (e) { }
    }

    // ── Intercept Matiks API responses for friend data ──
    if (url && (url.includes('matiks') || url.includes('/api'))) {
      try {
        const cloned = response.clone();
        cloned.text().then(text => {
          try {
            const data = JSON.parse(text);
            if (data?.data?.getFriends?.results) {
              postToContentScript('FRIEND_DATA', {
                friends: data.data.getFriends.results
              });
            }
          } catch (e) { }
        }).catch(() => { });
      } catch (e) { }
    }

    return response;
  };

  // ══════════════════════════════════════════════════
  // 3. Intercept XMLHttpRequest
  // ══════════════════════════════════════════════════

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__matiksUrl = url;
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    if (name.toLowerCase() === 'authorization' && value?.startsWith('Bearer ')) {
      postToContentScript('AUTH_TOKEN', { authHeader: value, endpoint: this.__matiksUrl });
    }
    return origSetHeader.call(this, name, value);
  };

  XMLHttpRequest.prototype.send = function (body) {
    this.addEventListener('load', function () {
      const url = this.__matiksUrl || '';

      // Firebase token endpoints
      if (url.includes('securetoken.googleapis.com') || url.includes('identitytoolkit.googleapis.com')) {
        try {
          const apiKey = (() => { try { return new URL(url).searchParams.get('key'); } catch(e) { return null; } })();
          const data = JSON.parse(this.responseText);
          const rt = data.refresh_token || data.refreshToken;
          const it = data.id_token || data.idToken;
          if (rt) {
            sendRefreshToken(rt, apiKey, it);
          }
        } catch (e) { }
      }

      // Matiks friend data
      if (url.includes('matiks') || url.includes('/api')) {
        try {
          const data = JSON.parse(this.responseText);
          if (data?.data?.getFriends?.results) {
            postToContentScript('FRIEND_DATA', {
              friends: data.data.getFriends.results
            });
          }
        } catch (e) { }
      }
    });
    return origSend.call(this, body);
  };

  console.log('[Matiks Notifier] ✅ MAIN world inject active — intercepting auth + refresh tokens');
})();
