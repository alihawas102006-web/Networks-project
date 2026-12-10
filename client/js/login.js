/**
 * login.js  (Student 3)  --  register / log in on the phone
 * ------------------------------------------------------------------
 * 1. POST /api/register or /api/login with { username, password }
 * 2. Derive this user's encryption key pair from username + password (e2e.js)
 *    and upload ONLY the public key to /api/keys.
 * 3. Save the session in localStorage and open the chat page.
 *
 * localStorage "chatSession" = { token, username, protocol, publicKey, secretKey }
 */
(() => {
  const $ = (id) => document.getElementById(id);
  const form = $('loginForm');
  const errorBox = $('loginError');

  // Remember the last chosen protocol.
  $('protocol').value = localStorage.getItem('lastProtocol') || 'ws';

  async function submit(mode) {
    errorBox.textContent = '';
    if (!form.reportValidity()) return;
    const username = $('username').value.trim().toLowerCase();
    const password = $('password').value;
    const protocol = $('protocol').value;

    setBusy(true);
    try {
      // ---- 1. register or log in
      const res = await fetch('/api/' + mode, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'request failed (' + res.status + ')');

      // ---- 2. encryption keys (secret key stays on this phone)
      const keys = E2E.deriveKeyPair(data.username, password);
      await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.token },
        body: JSON.stringify({ publicKey: keys.publicKey }),
      });

      // ---- 3. save session and go to the chat
      localStorage.setItem('lastProtocol', protocol);
      localStorage.setItem('chatSession', JSON.stringify({
        token: data.token,
        username: data.username,
        protocol,
        publicKey: keys.publicKey,
        secretKey: keys.secretKey,
      }));
      location.href = '/index.html';
    } catch (err) {
      errorBox.textContent = err.name === 'TypeError' ? 'Cannot reach the server. Same Wi-Fi?' : err.message;
    } finally {
      setBusy(false);
    }
  }

  function setBusy(busy) {
    $('loginBtn').disabled = busy;
    $('registerBtn').disabled = busy;
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); submit('login'); });
  $('registerBtn').addEventListener('click', () => submit('register'));
})();
