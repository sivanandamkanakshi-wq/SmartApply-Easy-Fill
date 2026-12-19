const apiBaseUrlInput = document.getElementById('apiBaseUrl');
const apiTokenInput = document.getElementById('apiToken');
const saveBtn = document.getElementById('saveBtn');
const fillBtn = document.getElementById('fillBtn');
const statusEl = document.getElementById('status');
const pageUsernameInput = document.getElementById('pageUsername');
const pagePasswordInput = document.getElementById('pagePassword');
const DEFAULT_API_BASE_URL = 'https://smartapply-6spr.onrender.com';

function showStatus(message, isError) {
  statusEl.textContent = message;
  statusEl.className = isError ? 'err' : 'ok';
}

function normalizeApiBaseUrl(value) {
  const url = new URL(value.trim());
  const isLocalHttp = url.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  if ((url.protocol !== 'https:' && !isLocalHttp) ||
      (url.origin !== DEFAULT_API_BASE_URL && !isLocalHttp) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error(`Use ${DEFAULT_API_BASE_URL} as the website URL. Paste the connection token in the separate token field.`);
  }
  return url.origin;
}

// Load saved values when popup opens
chrome.storage.sync.get(['apiBaseUrl', 'apiToken'], (data) => {
  if (chrome.runtime.lastError) {
    showStatus('Could not load your saved connection. Check Chrome storage permissions.', true);
    return;
  }

  let apiBaseUrl = DEFAULT_API_BASE_URL;
  let correctedSavedUrl = false;
  if (data.apiBaseUrl) {
    try {
      apiBaseUrl = normalizeApiBaseUrl(data.apiBaseUrl);
    } catch {
      correctedSavedUrl = true;
    }
  }

  apiBaseUrlInput.value = apiBaseUrl;
  apiTokenInput.value = data.apiToken || '';
  if (correctedSavedUrl) {
    chrome.storage.sync.set({ apiBaseUrl }, () => {
      if (chrome.runtime.lastError) {
        showStatus('The saved website URL was incorrect. Enter the official URL and save the connection.', true);
        return;
      }
      showStatus('Corrected the website URL. Your saved connection token was kept.', false);
    });
  }
});

saveBtn.addEventListener('click', () => {
  let apiBaseUrl;
  try {
    apiBaseUrl = normalizeApiBaseUrl(apiBaseUrlInput.value);
  } catch (error) {
    showStatus(error.message, true);
    return;
  }

  const apiToken = apiTokenInput.value.trim();

  if (!apiToken) {
    showStatus('Please paste your API token first.', true);
    return;
  }

  chrome.storage.sync.set({ apiBaseUrl, apiToken }, () => {
    if (chrome.runtime.lastError) {
      showStatus('Could not save your settings. Check Chrome storage permissions and try again.', true);
      return;
    }
    showStatus('Saved! You can now use Auto Fill on any job page.', false);
  });
});

fillBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) {
    showStatus('No active tab found.', true);
    return;
  }

  const credentials = {
    username: pageUsernameInput.value.trim(),
    password: pagePasswordInput.value,
  };
  pageUsernameInput.value = '';
  pagePasswordInput.value = '';

  try {
    // Explicitly (re)inject the content script into this tab first — this
    // makes Auto Fill work even on tabs that were open before the
    // extension was installed or reloaded, not just newly-opened ones.
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    });
  } catch (err) {
    showStatus('Cannot run on this page (browser-restricted page).', true);
    return;
  }

  chrome.tabs.sendMessage(tab.id, { type: 'SMARTAPPLY_FILL', credentials }, (response) => {
    if (chrome.runtime.lastError) {
      showStatus('Could not reach this page. Try refreshing it.', true);
      return;
    }
    if (response && response.ok) {
      const names = [...new Set(response.filledKeys || [])]
        .map((k) => k.replace(/^perm_/, '').replace(/_/g, ' '))
        .join(', ');
      showStatus(
        response.filledCount
          ? `Filled ${response.filledCount} field(s): ${names}. Nothing was submitted.`
          : 'No blank matching fields found. Check your SmartApply profile is filled in. Nothing was submitted.',
        false
      );
    } else {
      showStatus((response && response.error) || 'Something went wrong.', true);
    }
  });
});