/* ============================================================
   Matiks Friend Notifier — Background Service Worker
   ============================================================
   Manages state, polling, and notifications.
   
   KEY FEATURE: Auto-refreshes Firebase auth tokens using the
   captured refresh token, so the extension runs INDEFINITELY
   without needing to open Matiks again.
   
   API Details (from bundle analysis):
   - Endpoint: https://server.matiks.org/api
   - Auth: Bearer token (Firebase ID token, expires ~1hr)
   - Refresh: via securetoken.googleapis.com
   - GetFriends query with isOnline field
   ============================================================ */

// ── Hard-coded GraphQL queries extracted from Matiks bundle ──
const MATIKS_GRAPHQL_ENDPOINT = 'https://server.matiks.org/api';
const FIREBASE_TOKEN_ENDPOINT = 'https://securetoken.googleapis.com/v1/token';

const USER_PUBLIC_DETAIL_FRAGMENT = `
  fragment UserPublicDetailFields on UserPublicDetails {
    _id
    name
    username
    profileImageUrl
    avatarToken
    rating
    isGuest
    globalRank
    countryRank
    countryCode
    badge
    statikCoins
    timezone
    userStreaks {
      currentStreak
      longestStreak
      currentStreakWShieldDays
      currentStreakStatus
      lastPlayedDate
    }
    stats {
      hr
    }
    ratingV2 {
      globalRating
      flashAnzanRating
      abilityDuelsRating
      puzzleRating
    }
  }
`;

const FRIENDS_FRAGMENT = `
  fragment FriendsFragment on FriendsOutput {
    _id
    senderId
    receiverId
    acceptedAt
    isOnline
    currActivity
    friendInfo {
      ...UserPublicDetailFields
    }
  }
  ${USER_PUBLIC_DETAIL_FRAGMENT}
`;

const GET_FRIENDS_QUERY = `
  query GetFriends($page: Int, $pageSize: Int, $sortOption: SortOptions) {
    getFriends(page: $page, pageSize: $pageSize, sortOption: $sortOption) {
      results {
        ...FriendsFragment
      }
      pageNumber
      pageSize
      hasMore
      totalResults
    }
  }
  ${FRIENDS_FRAGMENT}
`;

const FRIENDS_PAGE_SIZE = 10;

// ── State ──
let apiState = {
  authHeader: null,
  endpoint: MATIKS_GRAPHQL_ENDPOINT,
  lastAuthCapture: null,
  // Firebase refresh token data (long-lived, lasts weeks/months)
  refreshToken: null,
  firebaseApiKey: null,
  lastTokenRefresh: null,
};

let watchedFriends = [];
let friendDataCache = [];
let isPolling = false;
let lastPollTime = null;
let pollErrors = 0;
let isRefreshing = false; // prevent concurrent refresh attempts

// ── Load persisted state ──
chrome.storage.local.get(
  ['apiState', 'watchedFriends', 'friendDataCache', 'lastPollTime'],
  (result) => {
    if (result.apiState) apiState = { ...apiState, ...result.apiState };
    if (result.watchedFriends) watchedFriends = result.watchedFriends;
    if (result.friendDataCache) friendDataCache = result.friendDataCache;
    if (result.lastPollTime) lastPollTime = result.lastPollTime;
    console.log('[Matiks Notifier BG] State loaded:', {
      hasAuth: !!apiState.authHeader,
      hasRefreshToken: !!apiState.refreshToken,
      hasApiKey: !!apiState.firebaseApiKey,
      watchedCount: watchedFriends.length,
      cachedFriends: friendDataCache.length
    });

    // Start polling if we have auth
    if (apiState.authHeader) {
      startPolling();
    }
    // If we have refresh token but no auth, auto-refresh immediately
    else if (apiState.refreshToken && apiState.firebaseApiKey) {
      console.log('[Matiks Notifier BG] 🔄 Have refresh token, auto-refreshing auth...');
      refreshAuthToken().then(success => {
        if (success) startPolling();
      });
    }
  }
);

// ── Save state ──
function saveState() {
  chrome.storage.local.set({
    apiState,
    watchedFriends,
    friendDataCache,
    lastPollTime
  });
}

// ══════════════════════════════════════════════════
// Firebase Token Auto-Refresh
// ══════════════════════════════════════════════════

async function refreshAuthToken() {
  if (!apiState.refreshToken || !apiState.firebaseApiKey) {
    console.log('[Matiks Notifier BG] Cannot refresh — missing refresh token or API key');
    return false;
  }

  if (isRefreshing) {
    console.log('[Matiks Notifier BG] Already refreshing, skipping...');
    return false;
  }

  isRefreshing = true;
  console.log('[Matiks Notifier BG] 🔄 Refreshing Firebase auth token...');

  try {
    const response = await fetch(
      `${FIREBASE_TOKEN_ENDPOINT}?key=${apiState.firebaseApiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(apiState.refreshToken)}`
      }
    );

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      console.error(`[Matiks Notifier BG] Token refresh failed: HTTP ${response.status}`, errText.slice(0, 200));

      // If refresh token itself is invalid/expired, clear it
      if (response.status === 400 || response.status === 401) {
        const errData = JSON.parse(errText).error || {};
        if (errData.message === 'TOKEN_EXPIRED' || errData.message === 'INVALID_REFRESH_TOKEN') {
          console.log('[Matiks Notifier BG] ⚠️ Refresh token expired — need to visit Matiks once');
          apiState.refreshToken = null;
          saveState();
        }
      }
      return false;
    }

    const data = await response.json();

    if (data.id_token) {
      apiState.authHeader = `Bearer ${data.id_token}`;
      apiState.lastTokenRefresh = Date.now();
      apiState.lastAuthCapture = Date.now();
      // Update refresh token if a new one was issued
      if (data.refresh_token) {
        apiState.refreshToken = data.refresh_token;
      }
      pollErrors = 0;
      saveState();
      console.log('[Matiks Notifier BG] ✅ Auth token refreshed successfully!');
      return true;
    }

    return false;
  } catch (error) {
    console.error('[Matiks Notifier BG] Token refresh error:', error.message);
    return false;
  } finally {
    isRefreshing = false;
  }
}

// Set up proactive token refresh — refresh 5 min before expiry (every 55 min)
chrome.alarms.create('refreshToken', { periodInMinutes: 55 });

// ── Message handler ──
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('[Matiks Notifier BG] Message:', message.type);

  switch (message.type) {
    // From content script
    case 'AUTH_CAPTURED':
      apiState.authHeader = message.authHeader;
      apiState.lastAuthCapture = Date.now();
      if (message.endpoint) apiState.endpoint = message.endpoint;
      pollErrors = 0;
      saveState();
      console.log('[Matiks Notifier BG] 🔑 Auth token captured/updated');
      startPolling();
      break;

    case 'REFRESH_TOKEN_CAPTURED':
      const hadRefreshBefore = !!apiState.refreshToken;
      apiState.refreshToken = message.refreshToken;
      if (message.apiKey) apiState.firebaseApiKey = message.apiKey;
      if (message.idToken && !apiState.authHeader) {
        apiState.authHeader = `Bearer ${message.idToken}`;
        apiState.lastAuthCapture = Date.now();
      }
      saveState();
      console.log('[Matiks Notifier BG] 🔄 Refresh token saved' + (hadRefreshBefore ? ' (updated)' : ' (first time — auto-renewal enabled!)'));
      startPolling();
      break;

    case 'FRIEND_DATA_INTERCEPTED':
      if (message.friends && Array.isArray(message.friends)) {
        processFriendData(message.friends);
      }
      break;

    // From popup
    case 'GET_STATE':
      sendResponse({
        apiState: {
          ...apiState,
          authHeader: apiState.authHeader ? '••••••' + apiState.authHeader.slice(-8) : null,
          refreshToken: apiState.refreshToken ? '••••••' + apiState.refreshToken.slice(-6) : null,
          firebaseApiKey: apiState.firebaseApiKey ? apiState.firebaseApiKey.slice(0, 8) + '...' : null,
        },
        watchedFriends,
        friendDataCache,
        isPolling,
        lastPollTime,
        pollErrors
      });
      return true;

    case 'ADD_WATCHED_FRIEND':
      const username = (message.username || '').trim().toLowerCase();
      if (username && !watchedFriends.find(f => f.username.toLowerCase() === username)) {
        watchedFriends.push({
          username: username,
          displayName: message.displayName || username,
          wasOnline: false,
          lastNotified: 0,
          lastSeen: null,
          isOnline: false
        });
        saveState();
        checkForOnlineFriends(friendDataCache);
        sendResponse({ success: true, watchedFriends });
      } else {
        sendResponse({ success: false, error: username ? 'Already watching this friend' : 'Invalid username' });
      }
      return true;

    case 'REMOVE_WATCHED_FRIEND':
      watchedFriends = watchedFriends.filter(f =>
        f.username.toLowerCase() !== (message.username || '').toLowerCase()
      );
      saveState();
      sendResponse({ success: true, watchedFriends });
      return true;

    case 'FORCE_POLL':
      pollFriendStatus().then(() => {
        sendResponse({ success: true, lastPollTime });
      }).catch(err => {
        sendResponse({ success: false, error: err.message });
      });
      return true;

    case 'CLEAR_AUTH':
      apiState.authHeader = null;
      apiState.lastAuthCapture = null;
      apiState.refreshToken = null;
      apiState.firebaseApiKey = null;
      apiState.lastTokenRefresh = null;
      isPolling = false;
      pollErrors = 0;
      chrome.alarms.clear('pollFriendStatus');
      saveState();
      sendResponse({ success: true });
      return true;

    case 'SELECT_FRIEND_FROM_CACHE':
      const cachedFriend = friendDataCache.find(f =>
        f.username?.toLowerCase() === (message.username || '').toLowerCase()
      );
      if (cachedFriend && !watchedFriends.find(f => f.username.toLowerCase() === cachedFriend.username.toLowerCase())) {
        watchedFriends.push({
          username: cachedFriend.username,
          displayName: cachedFriend.name || cachedFriend.username,
          wasOnline: cachedFriend.isOnline || false,
          lastNotified: 0,
          lastSeen: cachedFriend.isOnline ? new Date().toISOString() : null,
          isOnline: cachedFriend.isOnline || false
        });
        saveState();
        sendResponse({ success: true, watchedFriends });
      } else {
        sendResponse({ success: false, error: 'Friend not found or already watching' });
      }
      return true;
  }
});

// ── Process friend data ──
function processFriendData(results) {
  friendDataCache = results.map(item => ({
    _id: item._id,
    senderId: item.senderId,
    receiverId: item.receiverId,
    isOnline: item.isOnline ?? false,
    currActivity: item.currActivity,
    acceptedAt: item.acceptedAt,
    userId: item.friendInfo?._id,
    name: item.friendInfo?.name,
    username: item.friendInfo?.username,
    profileImageUrl: item.friendInfo?.profileImageUrl,
    avatarToken: item.friendInfo?.avatarToken,
    rating: item.friendInfo?.rating,
    ratingV2: item.friendInfo?.ratingV2,
    badge: item.friendInfo?.badge,
    countryCode: item.friendInfo?.countryCode,
  }));

  saveState();
  checkForOnlineFriends(friendDataCache);
}

// ── Check watched friends ──
function checkForOnlineFriends(currentFriends) {
  if (!currentFriends || currentFriends.length === 0) return;

  for (const watched of watchedFriends) {
    const match = currentFriends.find(f =>
      (f.username?.toLowerCase() === watched.username.toLowerCase()) ||
      (f.name?.toLowerCase() === watched.username.toLowerCase())
    );

    if (match) {
      const nowOnline = !!match.isOnline;
      const wasOffline = !watched.wasOnline;

      if (nowOnline && wasOffline) {
        const now = Date.now();
        if (now - (watched.lastNotified || 0) > 300000) {
          showNotification(match.name || match.username || watched.username, match.currActivity);
          watched.lastNotified = now;
        }
      }

      watched.wasOnline = nowOnline;
      watched.isOnline = nowOnline;
      watched.lastSeen = nowOnline ? new Date().toISOString() : (watched.lastSeen || null);
      watched.currActivity = match.currActivity;
      watched.profileImageUrl = match.profileImageUrl;
      watched.displayName = match.name || match.username || watched.displayName;
    }
  }

  saveState();
}

// ── Show desktop notification ──
function showNotification(friendName, activity) {
  console.log(`[Matiks Notifier BG] 🔔 ${friendName} is now ONLINE!`);

  const activityText = activity ? ` (${activity})` : '';
  chrome.notifications.create(`matiks-friend-${Date.now()}`, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: '🟢 Friend Online on Matiks!',
    message: `${friendName} just came online${activityText}! Time for a math duel! 🎯`,
    priority: 2,
    requireInteraction: true
  });
}

// ── Notification click handler ──
chrome.notifications.onClicked.addListener((notificationId) => {
  if (notificationId.startsWith('matiks-friend-')) {
    chrome.tabs.create({ url: 'https://www.matiks.in/home?gameCategory=BLITZ' });
    chrome.notifications.clear(notificationId);
  }
});

// ── Polling ──
function startPolling() {
  if (isPolling) return;
  isPolling = true;
  console.log('[Matiks Notifier BG] 🔄 Starting polling (every 30s)');
  chrome.alarms.create('pollFriendStatus', { periodInMinutes: 0.5 });
  pollFriendStatus();
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'pollFriendStatus') {
    pollFriendStatus();
  }
  if (alarm.name === 'refreshToken') {
    // Proactively refresh token before it expires
    if (apiState.refreshToken && apiState.firebaseApiKey) {
      console.log('[Matiks Notifier BG] 🔄 Proactive token refresh (every 55 min)');
      refreshAuthToken();
    }
  }
});

async function pollFriendStatus() {
  if (!apiState.authHeader) {
    // Try to auto-refresh if we have the refresh token
    if (apiState.refreshToken && apiState.firebaseApiKey) {
      console.log('[Matiks Notifier BG] No auth token, attempting auto-refresh...');
      const success = await refreshAuthToken();
      if (!success) {
        console.log('[Matiks Notifier BG] Auto-refresh failed. Open Matiks to re-authenticate.');
        return;
      }
    } else {
      console.log('[Matiks Notifier BG] Cannot poll — no auth token. Open Matiks to capture it.');
      return;
    }
  }

  try {
    let allFriends = [];
    let page = 1;
    let hasMore = true;

    while (hasMore && page <= 20) {
      const variables = {
        page: page,
        pageSize: FRIENDS_PAGE_SIZE
      };

      const response = await fetch(apiState.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': apiState.authHeader,
        },
        body: JSON.stringify({
          operationName: 'GetFriends',
          query: GET_FRIENDS_QUERY,
          variables: variables
        })
      });

      if (!response.ok) {
        const statusText = await response.text().catch(() => '');
        console.error(`[Matiks Notifier BG] HTTP ${response.status}: ${statusText.slice(0, 200)}`);

        if (response.status === 401 || response.status === 403) {
          console.log('[Matiks Notifier BG] ⚠️ Auth expired, attempting auto-refresh...');

          // AUTO-REFRESH instead of giving up!
          if (apiState.refreshToken && apiState.firebaseApiKey) {
            const refreshed = await refreshAuthToken();
            if (refreshed) {
              console.log('[Matiks Notifier BG] ✅ Token refreshed, retrying poll...');
              // Retry this page with the new token
              continue;
            }
          }

          // Refresh failed or not available
          apiState.authHeader = null;
          isPolling = false;
          chrome.alarms.clear('pollFriendStatus');
          saveState();
          return;
        }
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();

      if (data.errors) {
        console.error('[Matiks Notifier BG] GraphQL errors:', JSON.stringify(data.errors));
        pollErrors++;
        break;
      }

      const friendsPage = data.data?.getFriends;
      if (friendsPage?.results && friendsPage.results.length > 0) {
        allFriends = allFriends.concat(friendsPage.results);
        hasMore = !!friendsPage.hasMore;
        page++;
      } else {
        hasMore = false;
      }
    }

    if (allFriends.length > 0) {
      lastPollTime = Date.now();
      pollErrors = 0;
      processFriendData(allFriends);
      console.log(`[Matiks Notifier BG] ✅ Polled ${allFriends.length} friends, ` +
        `${allFriends.filter(f => f.isOnline).length} online`);
    } else {
      lastPollTime = Date.now();
      console.log('[Matiks Notifier BG] Poll returned 0 friends');
      saveState();
    }

  } catch (error) {
    pollErrors++;
    console.error('[Matiks Notifier BG] Poll error:', error.message);
    if (pollErrors > 10) {
      console.log('[Matiks Notifier BG] Too many errors — stopping polling');
      isPolling = false;
      chrome.alarms.clear('pollFriendStatus');
    }
  }
}

console.log('[Matiks Notifier BG] ✅ Service worker initialized');
