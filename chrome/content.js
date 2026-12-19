// SmartApply Auto Fill - content script
// Injected into the active tab each time you click "Auto Fill". It waits for a
// "SMARTAPPLY_FILL" message, loads your profile from the SmartApply backend and
// fills BLANK form fields using label / name / id / placeholder heuristics.
// It never overwrites what is already typed and never submits the form.
//
// Everything lives inside one function with a guard flag: the popup injects this
// file on every click, and without the guard the second injection crashed with
// "Identifier 'FIELD_RULES' has already been declared".
(() => {
  if (window.__smartApplyLoaded) return;
  window.__smartApplyLoaded = true;

  // Order matters: specific rules must come BEFORE the general ones they overlap
  // with (e.g. "alternate email" before "email"), because the first match wins.
  const FIELD_RULES = [
    { key: 'full_name', patterns: ['full name', 'fullname', 'your name', 'candidate name', 'applicant name'] },
    { key: 'first_name', patterns: ['first name', 'firstname', 'fname', 'given name'] },
    { key: 'last_name', patterns: ['last name', 'lastname', 'lname', 'surname', 'family name'] },
    { key: 'username', patterns: ['username', 'user name', 'user id', 'login id'] },
    { key: 'alt_email', patterns: ['alternate email', 'alternative email', 'secondary email', 'alt email'] },
    { key: 'alt_mobile_number', patterns: ['alternate mobile', 'alternative mobile', 'alternate phone', 'alternative phone', 'secondary phone', 'alt mobile', 'alt phone'] },
    { key: 'email', patterns: ['email', 'e mail'] },
    { key: 'password', patterns: ['password'] },
    { key: 'mobile_number', patterns: ['mobile', 'phone', 'contact number', 'cell'] },
    { key: 'dob', patterns: ['date of birth', 'dob', 'birth date', 'birthday'] },
    { key: 'gender', patterns: ['gender', 'sex'] },
    { key: 'nationality', patterns: ['nationality'] },
    { key: 'perm_house_no', patterns: ['house no', 'house number', 'address line 1', 'address1'] },
    { key: 'perm_street', patterns: ['street'] },
    { key: 'perm_area', patterns: ['area', 'locality'] },
    { key: 'perm_city', patterns: ['city', 'town', 'current location'] },
    { key: 'perm_district', patterns: ['district'] },
    { key: 'perm_state', patterns: ['state', 'province'] },
    { key: 'perm_country', patterns: ['country'] },
    { key: 'perm_pincode', patterns: ['pincode', 'pin code', 'zip', 'zip code', 'postal code'] },
    { key: 'linkedin', patterns: ['linkedin'] },
    { key: 'github', patterns: ['github'] },
    { key: 'portfolio', patterns: ['portfolio', 'website'] },
    { key: 'career_objective', patterns: ['career objective', 'summary', 'about you', 'about me'] },
    { key: 'exp_job_role', patterns: ['current role', 'job title', 'current position', 'designation'] },
    { key: 'exp_company_name', patterns: ['current company', 'employer'] },
    { key: 'exp_total_experience', patterns: ['years of experience', 'total experience'] },
  ];

  // Short words match only as whole words ("sex" must not match "sextet",
  // "state" must not match "statement", "area" must not match "research area").
  const WORD_ONLY = new Set(['sex', 'dob', 'zip', 'area', 'town', 'cell', 'city', 'state']);

  // "emailId" -> "email id", "user-name" -> "user name", "Full_Name" -> "full name"
  function normalize(str) {
    return (str || '')
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[_\-.[\]]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function textOfLabels(field) {
    let text = '';
    if (field.labels && field.labels.length) {
      for (const label of field.labels) text += ' ' + label.textContent;
    } else if (field.id) {
      const label = document.querySelector(`label[for="${CSS.escape(field.id)}"]`);
      if (label) text += ' ' + label.textContent;
    }
    const parentLabel = field.closest('label');
    if (parentLabel) text += ' ' + parentLabel.textContent;
    return text;
  }

  function getFieldLabelText(field) {
    let text = textOfLabels(field);

    const labelledBy = field.getAttribute('aria-labelledby');
    if (labelledBy && typeof document.getElementById === 'function') {
      for (const id of labelledBy.split(/\s+/)) {
        const node = document.getElementById(id);
        if (node) text += ' ' + node.textContent;
      }
    }

    text += ' ' + (field.getAttribute('aria-label') || '');
    text += ' ' + (field.getAttribute('placeholder') || '');
    text += ' ' + (field.getAttribute('title') || '');
    text += ' ' + (field.name || '');
    text += ' ' + (field.id || '');
    return normalize(text);
  }

  function labelHasPattern(label, pattern) {
    if (WORD_ONLY.has(pattern)) return (' ' + label + ' ').includes(' ' + pattern + ' ');
    return label.includes(pattern);
  }

  function matchFieldKey(field) {
    if (field.type === 'password') return 'password'; // recognised by type, not just by label
    const label = getFieldLabelText(field);
    if (!label) return null;
    for (const rule of FIELD_RULES) {
      for (const pattern of rule.patterns) {
        if (labelHasPattern(label, pattern)) return rule.key;
      }
    }
    return null;
  }

  // Works with React/Vue/Angular inputs: use the native setter, then fire the
  // events frameworks listen to, so the value is not wiped on the next render.
  function setNativeValue(field, value) {
    const proto = Object.getPrototypeOf(field);
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    field.dispatchEvent(new Event('focus', { bubbles: true }));
    if (setter) {
      setter.call(field, value);
    } else {
      field.value = value;
    }
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    field.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  function pickOption(select, value) {
    const want = normalize(value);
    const options = Array.from(select.options || []);
    return (
      options.find((o) => normalize(o.textContent) === want || normalize(o.value) === want) ||
      options.find((o) => {
        const text = normalize(o.textContent);
        return text.length > 2 && want.length > 2 && (text.includes(want) || want.includes(text));
      })
    );
  }

  function fillRadioGroups(radios, valueMap, filledKeys) {
    const groups = new Map();
    for (const radio of radios) {
      const groupName = radio.name || radio.id;
      if (!groups.has(groupName)) groups.set(groupName, []);
      groups.get(groupName).push(radio);
    }
    let count = 0;
    groups.forEach((group) => {
      if (group.some((r) => r.checked)) return;
      const optionWords = (r) => normalize((r.value || '') + ' ' + textOfLabels(r)).split(' ');
      // A gender group is recognised by its name OR by having male/female options.
      const looksLikeGender =
        matchFieldKey(group[0]) === 'gender' ||
        group.some((r) => optionWords(r).some((w) => w === 'male' || w === 'female'));
      if (!looksLikeGender) return; // radios are only filled for gender
      const want = normalize(valueMap.gender);
      if (!want) return;
      const choice = group.find((r) => optionWords(r).includes(want));
      if (choice) {
        choice.click();
        filledKeys.push('gender');
        count++;
      }
    });
    return count;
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

  function isHidden(field) {
    // Skip fields the user cannot see (collapsed sections, hidden duplicates).
    return typeof field.getClientRects === 'function' && field.getClientRects().length === 0;
  }

  function fillFormFields(valueMap) {
    const fields = document.querySelectorAll(
      'input[type="text"], input[type="email"], input[type="tel"], input[type="password"], ' +
      'input:not([type]), input[type="date"], input[type="url"], input[type="number"], ' +
      'input[type="radio"], textarea, select'
    );
    const filledKeys = [];
    const radios = [];

    fields.forEach((field) => {
      if (field.disabled || field.readOnly || isHidden(field)) return;
      if (field.type === 'radio') {
        radios.push(field);
        return;
      }
      if (field.value && field.value.trim()) return; // never overwrite existing input

      const key = matchFieldKey(field);
      if (!key) return;
      const value = valueMap[key];
      if (!value) return;

      if (field.tagName === 'SELECT') {
        const option = pickOption(field, value);
        if (option) {
          field.value = option.value;
          field.dispatchEvent(new Event('change', { bubbles: true }));
          filledKeys.push(key);
        }
      } else {
        setNativeValue(field, value);
        filledKeys.push(key);
      }
    });

    fillRadioGroups(radios, valueMap, filledKeys);
    return filledKeys;
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type !== 'SMARTAPPLY_FILL') return;

    (async () => {
      try {
        const profile = await fetchProfile();
        const valueMap = buildProfileValueMap(profile);
        const credentials = message.credentials || {};
        valueMap.username = credentials.username || valueMap.username;
        valueMap.password = credentials.password || '';
        const filledKeys = fillFormFields(valueMap);
        sendResponse({ ok: true, filledCount: filledKeys.length, filledKeys });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();

    return true; // keep the message channel open for async sendResponse
  });
})();
