// Connect Google window: sends the client ID/secret to main, which opens the
// browser sign-in and stores everything encrypted.
const $ = (id) => document.getElementById(id);

window.api.googleStatus().then((s) => {
  $('id').value = s.clientId;
  // Already connected: the saved secret is kept if the field stays empty.
  if (s.connected) $('secret').placeholder = 'Saved (leave empty to keep it)';
});

$('f').onsubmit = async (e) => {
  e.preventDefault();
  $('go').disabled = true;
  $('msg').className = 'ok';
  $('msg').textContent = 'Finish signing in in your browser…';
  const res = await window.api.connectGoogle({ clientId: $('id').value, clientSecret: $('secret').value });
  $('go').disabled = false;
  if (!res.ok) { $('msg').className = ''; $('msg').textContent = res.message; }
};
