const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const contentScript = fs.readFileSync(
  path.join(__dirname, '..', 'chrome', 'content.js'),
  'utf8'
);

function createInput({ type = 'text', id, name, value = '' }) {
  const prototype = {
    get value() {
      return this._value;
    },
    set value(nextValue) {
      this._value = nextValue;
    },
  };
  const input = Object.create(prototype);
  Object.assign(input, {
    type,
    tagName: 'INPUT',
    id,
    name,
    disabled: false,
    readOnly: false,
    _value: value,
    getAttribute(attribute) {
      return attribute === 'type' ? type : null;
    },
    closest() {
      return null;
    },
    dispatchEvent() {},
  });
  return input;
}

async function fillFields(fields, profile, credentials) {
  let fillListener;
  const formState = { submitted: false };
  const form = {
    submit() {
      formState.submitted = true;
    },
    requestSubmit() {
      formState.submitted = true;
    },
  };
  const sandbox = {
    window: {},
    document: {
      querySelector(selector) {
        return selector === 'form' ? form : null;
      },
      querySelectorAll() {
        return fields;
      },
    },
    CSS: { escape: (value) => value },
    Event: class {},
    chrome: {
      runtime: {
        lastError: null,
        onMessage: {
          addListener(listener) {
            fillListener = listener;
          },
        },
        sendMessage(message, callback) {
          callback({ ok: true, profile });
        },
      },
    },
  };

  vm.runInNewContext(contentScript, sandbox);

  let response;
  fillListener(
    { type: 'SMARTAPPLY_FILL', credentials },
    {},
    (result) => {
      response = result;
    }
  );
  await new Promise((resolve) => setImmediate(resolve));
  return { response, submitted: formState.submitted };
}

test('fills SauceDemo username and one-time password fields', async () => {
  const username = createInput({ id: 'user-name', name: 'user-name' });
  const password = createInput({
    id: 'password',
    name: 'password',
    type: 'password',
  });

  const result = await fillFields(
    [username, password],
    { full_name: 'Test Applicant', email: 'applicant@example.com' },
    { username: 'standard_user', password: 'secret_sauce' }
  );

  assert.equal(result.submitted, false);
  const { response } = result;
  assert.equal(response.ok, true);
  assert.equal(response.filledCount, 2);
  assert.equal(username.value, 'standard_user');
  assert.equal(password.value, 'secret_sauce');
});

test('does not overwrite filled fields and never reads a password from profile data', async () => {
  const username = createInput({
    id: 'user-name',
    name: 'user-name',
    value: 'keep-this-value',
  });
  const password = createInput({
    id: 'password',
    name: 'password',
    type: 'password',
  });
  const email = createInput({ id: 'email', name: 'email' });

  const result = await fillFields(
    [username, password, email],
    {
      email: 'applicant@example.com',
      password: 'must-not-be-used',
    },
    {}
  );

  assert.equal(result.submitted, false);
  const { response } = result;
  assert.equal(response.filledCount, 1);
  assert.equal(username.value, 'keep-this-value');
  assert.equal(password.value, '');
  assert.equal(email.value, 'applicant@example.com');
});
