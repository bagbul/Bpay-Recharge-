// v24: "Delete my account / data" request page. The request goes to the shop owner, who completes it in the admin.
(function () {
  var msg = document.getElementById('dmsg'), form = document.getElementById('dform'), err = document.getElementById('derr'), cancel = document.getElementById('dcancel');
  function call(path, body) {
    var init = { method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers: {} };
    if (body) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
    return fetch(path, init).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j.status = r.status; return j; }); });
  }
  function show() {
    call('/api/account/delete-request').then(function (j) {
      form.hidden = true; cancel.hidden = true;
      if (j.status === 401) { msg.innerHTML = 'To ask from the app, please <a href="/#/login">sign in</a> first, then come back to this page (Profile → Delete my account / data).'; return; }
      if (!j.ok) { msg.textContent = j.error || 'Something went wrong. Please try again.'; return; }
      var r = j.request;
      if (r && r.status === 'pending') { msg.textContent = 'Your delete request was sent on ' + String(r.created_at).slice(0, 10) + '. The shop will complete it soon.'; cancel.hidden = false; return; }
      if (r && r.status === 'rejected') msg.textContent = 'Your last request was not completed' + (r.note ? ': ' + r.note : '.') + ' You can ask again below.';
      else msg.textContent = 'You are signed in. Send your request below.';
      form.hidden = false;
    }, function () { msg.textContent = 'No internet connection. Please try again.'; });
  }
  form.onsubmit = function (e) {
    e.preventDefault(); err.textContent = '';
    call('/api/account/delete-request', { reason: document.getElementById('dreason').value, confirm: document.getElementById('dconf').value }).then(function (j) {
      if (j.ok) { show(); } else err.textContent = j.error || 'Something went wrong';
    });
  };
  cancel.onclick = function () { call('/api/account/delete-request/cancel', {}).then(function () { show(); }); };
  show();
})();
