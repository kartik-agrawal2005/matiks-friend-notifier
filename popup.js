/* ============================================================
   Matiks Friend Notifier — Popup Script
   ============================================================
   No inline event handlers — all events bound via JS
   (required by Chrome Extension CSP)
   ============================================================ */

document.addEventListener('DOMContentLoaded', init);

let currentState = null;
let refreshInterval = null;

async function init() {
  // Load state from background
  await refreshState();

  // Set up event listeners
  document.getElementById('btn-add-friend').addEventListener('click', addFriend);
  document.getElementById('friend-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addFriend();
  });
  document.getElementById('btn-force-poll').addEventListener('click', forcePoll);
  document.getElementById('btn-clear-config').addEventListener('click', clearConfig);

  // Panel toggle buttons (using data-toggle-target attribute)
  document.querySelectorAll('[data-toggle-target]').forEach(header => {
    header.addEventListener('click', () => {
      togglePanel(header.getAttribute('data-toggle-target'));
    });
  });

  // Event delegation for dynamically created elements
  document.getElementById('friends-list').addEventListener('click', (e) => {
    const removeBtn = e.target.closest('.friend-remove');
    if (removeBtn) {
      const item = removeBtn.closest('.friend-item');
      if (item) removeFriend(item.dataset.username);
    }
  });

  document.getElementById('cache-list').addEventListener('click', (e) => {
    const cacheItem = e.target.closest('.cache-item');
    if (cacheItem && !cacheItem.dataset.watched) {
      const username = cacheItem.dataset.username;
      if (username) selectFromCache(username);
    }
  });

  // Auto-refresh every 10 seconds
  refreshInterval = setInterval(refreshState, 10000);
}

// ── Refresh state from background ──
async function refreshState() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (response) => {
      if (chrome.runtime.lastError) {
        console.error('Error getting state:', chrome.runtime.lastError);
        resolve();
        return;
      }
      currentState = response;
      renderUI();
      resolve();
    });
  });
}

// ── Render UI ──
function renderUI() {
  if (!currentState) return;

  renderStatus();
  renderConnectionDetails();
  renderFriendsList();
  renderCache();
}

// ── Status Badge ──
function renderStatus() {
  const badge = document.getElementById('status-badge');
  const text = document.getElementById('status-text');

  const hasAuth = !!currentState.apiState?.authHeader;
  const hasRefresh = !!currentState.apiState?.refreshToken;

  if (hasAuth) {
    if (currentState.isPolling && hasRefresh) {
      badge.className = 'status-badge status-connected';
      text.textContent = '✨ Auto-renewing';
    } else if (currentState.isPolling) {
      badge.className = 'status-badge status-connected';
      text.textContent = 'Monitoring';
    } else {
      badge.className = 'status-badge status-connected';
      text.textContent = 'Connected';
    }
  } else if (hasRefresh) {
    badge.className = 'status-badge status-disconnected';
    text.textContent = 'Refreshing token...';
  } else {
    if (currentState.pollErrors > 5) {
      badge.className = 'status-badge status-error';
      text.textContent = 'Error';
    } else {
      badge.className = 'status-badge status-disconnected';
      text.textContent = 'Open Matiks to connect';
    }
  }
}

// ── Connection Details ──
function renderConnectionDetails() {
  const endpoint = document.getElementById('detail-endpoint');
  const auth = document.getElementById('detail-auth');
  const query = document.getElementById('detail-query');
  const operations = document.getElementById('detail-operations');

  endpoint.textContent = currentState.apiState?.endpoint || 'Not set';
  endpoint.className = currentState.apiState?.endpoint ? 'detail-value connected' : 'detail-value';

  auth.textContent = currentState.apiState?.authHeader || 'Not captured';
  auth.className = currentState.apiState?.authHeader ? 'detail-value connected' : 'detail-value';

  // Show refresh token status
  const refreshStatus = currentState.apiState?.refreshToken
    ? `🔄 Auto-renew ON (${currentState.apiState.refreshToken})`
    : '❌ No refresh token — will expire in ~1hr';
  query.textContent = refreshStatus;
  query.className = currentState.apiState?.refreshToken ? 'detail-value connected' : 'detail-value';

  if (currentState.lastPollTime) {
    const ago = getTimeAgo(currentState.lastPollTime);
    operations.textContent = `Last poll: ${ago}`;
    operations.className = 'detail-value connected';
  } else {
    operations.textContent = 'Not polled yet';
  }
}

// ── Friends List ──
function renderFriendsList() {
  const list = document.getElementById('friends-list');
  const count = document.getElementById('friend-count');
  const watched = currentState.watchedFriends || [];

  count.textContent = watched.length;

  if (watched.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🔔</div>
        <p class="empty-text">No friends being watched</p>
        <p class="empty-hint">Add a username above to get notified when they come online</p>
      </div>
    `;
    return;
  }

  list.innerHTML = watched.map(friend => {
    const isOnline = friend.isOnline || false;
    const initial = (friend.displayName || friend.username || '?')[0].toUpperCase();
    const lastSeenText = friend.lastSeen ? `Last seen: ${getTimeAgo(new Date(friend.lastSeen).getTime())}` : 'Not seen yet';
    const activityHtml = friend.currActivity ? `<div class="friend-activity">▸ ${escapeHtml(friend.currActivity)}</div>` : '';

    // Try to get avatar from cached data
    const cachedFriend = (currentState.friendDataCache || []).find(f =>
      f.username?.toLowerCase() === friend.username.toLowerCase()
    );
    const avatarUrl = friend.profileImageUrl || cachedFriend?.profileImageUrl;

    return `
      <div class="friend-item" data-username="${escapeHtml(friend.username)}">
        <div class="friend-avatar">
          ${avatarUrl ? `<img src="${escapeHtml(avatarUrl)}" alt="${initial}">` : initial}
          <span class="friend-online-dot ${isOnline ? 'online' : 'offline'}"></span>
        </div>
        <div class="friend-info">
          <div class="friend-name">${escapeHtml(friend.displayName || friend.username)}</div>
          <div class="friend-status ${isOnline ? 'online' : 'offline'}">${isOnline ? '● Online now' : lastSeenText}</div>
          ${activityHtml}
        </div>
        <button class="friend-remove" title="Stop watching">✕</button>
      </div>
    `;
  }).join('');

  // Handle avatar load errors via JS (no inline onerror)
  list.querySelectorAll('.friend-avatar img').forEach(img => {
    img.addEventListener('error', function () {
      const initial = this.alt || '?';
      this.style.display = 'none';
      this.parentNode.textContent = initial;
    });
  });
}

// ── Cache Panel ──
function renderCache() {
  const panel = document.getElementById('cache-panel');
  const list = document.getElementById('cache-list');
  const cached = currentState.friendDataCache || [];

  if (cached.length === 0) {
    panel.classList.add('hidden');
    return;
  }

  panel.classList.remove('hidden');

  const watchedUsernames = new Set((currentState.watchedFriends || []).map(f => f.username.toLowerCase()));

  list.innerHTML = cached.map(friend => {
    const isOnline = friend.isOnline || false;
    const isWatched = watchedUsernames.has((friend.username || '').toLowerCase());
    const addBtn = isWatched ? '✓' : '+';

    return `
      <div class="cache-item" data-username="${escapeHtml(friend.username || '')}" ${isWatched ? 'data-watched="true"' : ''} title="${isWatched ? 'Already watching' : 'Click to watch'}">
        <span class="cache-dot ${isOnline ? 'online' : 'offline'}"></span>
        <span class="cache-name">${escapeHtml(friend.name || friend.username || 'Unknown')}</span>
        <span class="cache-username">@${escapeHtml(friend.username || '')}</span>
        <span class="cache-add-btn" style="${isWatched ? 'opacity:0.3;color:#34d399' : ''}">${addBtn}</span>
      </div>
    `;
  }).join('');
}

// ── Actions ──
function addFriend() {
  const input = document.getElementById('friend-input');
  const username = input.value.trim();

  if (!username) {
    showToast('Enter a username', 'error');
    input.focus();
    return;
  }

  chrome.runtime.sendMessage({
    type: 'ADD_WATCHED_FRIEND',
    username: username
  }, (response) => {
    if (response?.success) {
      input.value = '';
      showToast(`Now watching ${username}`, 'success');
      refreshState();
    } else {
      showToast(response?.error || 'Failed to add', 'error');
    }
  });
}

function removeFriend(username) {
  chrome.runtime.sendMessage({
    type: 'REMOVE_WATCHED_FRIEND',
    username: username
  }, (response) => {
    if (response?.success) {
      showToast(`Stopped watching ${username}`, 'success');
      refreshState();
    }
  });
}

function selectFromCache(username) {
  chrome.runtime.sendMessage({
    type: 'SELECT_FRIEND_FROM_CACHE',
    username: username
  }, (response) => {
    if (response?.success) {
      showToast(`Now watching ${username}`, 'success');
      refreshState();
    } else {
      showToast(response?.error || 'Failed', 'error');
    }
  });
}

function forcePoll() {
  const btn = document.getElementById('btn-force-poll');
  btn.textContent = '⏳ Checking...';
  btn.disabled = true;

  chrome.runtime.sendMessage({ type: 'FORCE_POLL' }, (response) => {
    setTimeout(() => {
      btn.innerHTML = '🔄 Check Now';
      btn.disabled = false;
      refreshState();

      if (response?.success) {
        showToast('Status updated!', 'success');
      } else {
        showToast(response?.error || 'Need auth — open Matiks first', 'error');
      }
    }, 1000);
  });
}

function clearConfig() {
  if (!confirm('Clear auth token? You will need to visit Matiks again to reconnect.')) return;

  chrome.runtime.sendMessage({ type: 'CLEAR_AUTH' }, () => {
    showToast('Config cleared', 'success');
    refreshState();
  });
}

// ── Toggle Panel ──
function togglePanel(panelId) {
  const panel = document.getElementById(panelId);
  const toggleId = panelId.replace('-details', '-toggle');
  const toggle = document.getElementById(toggleId);

  panel.classList.toggle('hidden');
  if (toggle) {
    toggle.classList.toggle('open');
  }
}

// ── Toast ──
function showToast(message, type = 'success') {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.add('show');
  });

  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  }, 2500);
}

// ── Utilities ──
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function getTimeAgo(timestamp) {
  const now = Date.now();
  const diff = now - timestamp;

  if (diff < 60000) return 'just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}

// Cleanup on popup close
window.addEventListener('unload', () => {
  if (refreshInterval) clearInterval(refreshInterval);
});
