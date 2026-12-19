chrome.runtime.onInstalled.addListener(() => {
  console.log('[SmartApply] Extension installed.');
});

const DEFAULT_API_BASE_URL = 'https://smartapply-ukuh.onrender.com';

function getApiBaseUrl(value) {
  let url;
  try {
    url = new URL(value || DEFAULT_API_BASE_URL);
  } catch {
    throw new Error(`Use ${DEFAULT_API_BASE_URL} as the SmartApply URL, and paste your connection token in the separate token field.`);
  }
  const isLocalHttp = url.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1');

  if ((url.protocol !== 'https:' && !isLocalHttp) ||
      (url.origin !== DEFAULT_API_BASE_URL && !isLocalHttp)) {
    throw new Error(`Use ${DEFAULT_API_BASE_URL} as the SmartApply URL, and paste your connection token in the separate token field.`);
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('Enter the SmartApply website URL only. The connection token belongs in the separate token field.');
  }
  return url.origin;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type !== 'SMARTAPPLY_FETCH_PROFILE') return;

  (async () => {
    try {
      const settings = await new Promise((resolve) => {
        chrome.storage.sync.get(['apiBaseUrl', 'apiToken'], resolve);
      });
      if (!settings.apiToken) {
        throw new Error('No API token saved. Open the extension popup and paste your token.');
      }

      const baseUrl = getApiBaseUrl(settings.apiBaseUrl);
      let response;
      try {
        response = await fetch(`${baseUrl}/api/profile-data`, {
          headers: { Authorization: `Bearer ${settings.apiToken}` },
        });
      } catch {
        throw new Error('Could not connect to SmartApply. Check your internet connection and server URL.');
      }

      let body = {};
      try {
        body = await response.json();
      } catch {
        if (response.ok) throw new Error('The SmartApply server returned invalid JSON.');
      }
      if (!response.ok) {
        if (response.status === 401) {
          throw new Error('Connection token not accepted. Copy the API token from SmartApply /extension and paste it in the token field.');
        }
        if (response.status === 404) {
          throw new Error(`SmartApply profile endpoint not found. Use ${DEFAULT_API_BASE_URL} as the server URL.`);
        }
        if (response.status >= 500) {
          throw new Error('SmartApply is temporarily unavailable. Please try again shortly.');
        }
        throw new Error(body.error || `SmartApply returned HTTP ${response.status}.`);
      }

      sendResponse({ ok: true, profile: body });
    } catch (error) {
      sendResponse({ ok: false, error: error.message });
    }
  })();

  return true;
});