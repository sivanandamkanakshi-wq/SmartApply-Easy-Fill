// SmartApply Auto Fill — content script
// Runs on every page. Waits for a "SMARTAPPLY_FILL" message from the popup,
// fetches the user's profile from the SmartApply backend, then matches and
// fills form fields on the current page using label/name/id heuristics.

// ---- Heuristic map: profile key -> patterns to match against a field's
// name, id, placeholder, aria-label, or associated <label> text -----------
const FIELD_RULES = [
  { key: 'full_name', patterns: ['full name', 'fullname', 'full_name', 'your name', 'candidate name'] },
  { key: 'first_name', patterns: ['first name', 'firstname', 'fname', 'given name'] },
  { key: 'last_name', patterns: ['last name', 'lastname', 'lname', 'surname', 'family name'] },
  { key: 'username', patterns: ['username', 'user name', 'user id', 'login id'] },
  // More specific rules must come BEFORE the general ones they overlap with,
  // otherwise "alternate email" would be filled with the primary email.
  { key: 'alt_email', patterns: ['alternate email', 'alternative email', 'secondary email', 'alt email'] },
  { key: 'alt_mobile_number', patterns: ['alternate mobile', 'alternative mobile', 'alternate phone', 'alternative phone', 'secondary phone', 'alt mobile', 'alt phone'] },
  { key: 'email', patterns: ['email', 'e-mail'] },
  { key: 'password', patterns: ['password'] },
  { key: 'mobile_number', patterns: ['mobile', 'phone', 'contact number', 'cell'] },
  { key: 'dob', patterns: ['date of birth', 'dob', 'birth date'] },
  { key: 'gender', patterns: ['gender', 'sex'] },
  { key: 'nationality', patterns: ['nationality'] },
  { key: 'perm_house_no', patterns: ['house no', 'house number', 'address line 1', 'address1'] },
  { key: 'perm_street', patterns: ['street'] },
  { key: 'perm_area', patterns: ['area', 'locality'] },
  { key: 'perm_city', patterns: ['city', 'town'] },
  { key: 'perm_district', patterns: ['district'] },
  { key: 'perm_state', patterns: ['state', 'province'] },
  { key: 'perm_country', patterns: ['country'] },
  { key: 'perm_pincode', patterns: ['pincode', 'pin code', 'zip', 'zip code', 'postal code'] },
  { key: 'linkedin', patterns: ['linkedin'] },
  { key: 'github', patterns: ['github'] },
  { key: 'portfolio', patterns: ['portfolio', 'website'] },
  { key: 'career_objective', patterns: ['career objective', 'summary', 'about you', 'about me'] },
  { key: 'exp_job_role', patterns: ['current role', 'job title', 'current position'] },
  { key: 'exp_company_name', patterns: ['current company', 'employer'] },
  { key: 'exp_total_experience', patterns: ['years of experience', 'total experience'] },
];

function normalize(str) {
  return (str || '').toLowerCase().replace(/[_\-]/g, ' ').trim();
}

function getFieldLabelText(field) {
  // Try <label for="id">, then aria-label, then placeholder, then name/id
  let text = '';
  if (field.id) {
    const label = document.querySelector(`label[for="${CSS.escape(field.id)}"]`);
    if (label) text += ' ' + label.textContent;
  }
  const parentLabel = field.closest('label');
  if (parentLabel) text += ' ' + parentLabel.textContent;

  text += ' ' + (field.getAttribute('aria-label') || '');
  text += ' ' + (field.getAttribute('placeholder') || '');
  text += ' ' + (field.name || '');
  text += ' ' + (field.id || '');

  return normalize(text);
}

// Short patterns ('sex', 'area', 'cell', ...) cause false positives as substrings
// ("research area", "excellent"), so they must match as whole words.
function labelHasPattern(label, pattern) {
  if (pattern.length > 4) return label.includes(pattern);
  return (' ' + label + ' ').includes(' ' + pattern + ' ');
}

function matchFieldKey(field) {
  const label = getFieldLabelText(field);
  if (!label) return null;

  for (const rule of FIELD_RULES) {
    for (const pattern of rule.patterns) {
      if (labelHasPattern(label, pattern)) return rule.key;
    }
  }
  return null;
}

function setNativeValue(field, value) {
  const proto = Object.getPrototypeOf(field);
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(field, value);
  } else {
    field.value = value;
  }
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

function buildProfileValueMap(profile) {
  const parts = (profile.full_name || '').trim().split(/\s+/);
  return {
    full_name: profile.full_name || '',
    first_name: parts[0] || '',
    last_name: parts.length > 1 ? parts.slice(1).join(' ') : '',
    username: profile.username || profile.email || '',
    email: profile.email || '',
    alt_email: profile.alt_email || '',
    mobile_number: profile.mobile_number || '',
    alt_mobile_number: profile.alt_mobile_number || '',
    dob: profile.dob || '',
    gender: profile.gender || '',
    nationality: profile.nationality || '',
    perm_house_no: profile.perm_house_no || '',
    perm_street: profile.perm_street || '',
    perm_area: profile.perm_area || '',
    perm_city: profile.perm_city || '',
    perm_district: profile.perm_district || '',
    perm_state: profile.perm_state || '',
    perm_country: profile.perm_country || '',
    perm_pincode: profile.perm_pincode || '',
    linkedin: profile.linkedin || '',
    github: profile.github || '',
    portfolio: profile.portfolio || '',
    career_objective: profile.career_objective || '',
    exp_job_role: profile.exp_job_role || '',
    exp_company_name: profile.exp_company_name || '',
    exp_total_experience: profile.exp_total_experience || '',
    password: '',
  };
}

async function fetchProfile() {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'SMARTAPPLY_FETCH_PROFILE' }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error('Could not reach the SmartApply extension service worker.'));
        return;
      }
      if (!response || !response.ok) {
        reject(new Error((response && response.error) || 'Could not load your profile.'));
        return;
      }
      resolve(response.profile);
    });
  });
}

function fillFormFields(valueMap) {
  const fields = document.querySelectorAll('input[type="text"], input[type="email"], input[type="tel"], input[type="password"], input:not([type]), input[type="date"], input[type="url"], textarea, select');
  let filledCount = 0;

  fields.forEach((field) => {
    if (field.disabled || field.readOnly) return;
    if (field.value && field.value.trim()) return; // don't overwrite existing input

    const key = matchFieldKey(field);
    if (!key) return;

    const value = valueMap[key];
    if (!value) return;

    if (field.tagName === 'SELECT') {
      const option = Array.from(field.options).find(
        (o) => normalize(o.textContent) === normalize(value) || normalize(o.value) === normalize(value)
      );
      if (option) {
        field.value = option.value;
        field.dispatchEvent(new Event('change', { bubbles: true }));
        filledCount++;
      }
    } else {
      setNativeValue(field, value);
      filledCount++;
    }
  });

  return filledCount;
}

if (!window.__smartApplyListenerRegistered) {
  window.__smartApplyListenerRegistered = true;

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type !== 'SMARTAPPLY_FILL') return;

    (async () => {
      try {
        const profile = await fetchProfile();
        const valueMap = buildProfileValueMap(profile);
        const credentials = message.credentials || {};
        valueMap.username = credentials.username || valueMap.username;
        valueMap.password = credentials.password || '';
        const filledCount = fillFormFields(valueMap);
        sendResponse({ ok: true, filledCount });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();

    return true; // keep the message channel open for async sendResponse
  });
}