// Firebase Authentication (client side). The Firebase ID token is sent to our server, which verifies it and sets its own cookie.
const FB = (() => {
  const VER = '10.12.2'; let mods = null, auth = null;
  async function load(cfg) {
    if (!mods) {
      const [app, au] = await Promise.all([import(`https://www.gstatic.com/firebasejs/${VER}/firebase-app.js`), import(`https://www.gstatic.com/firebasejs/${VER}/firebase-auth.js`)]);
      mods = { app, au };
    }
    if (!auth) { auth = mods.au.getAuth(mods.app.initializeApp(cfg)); auth.useDeviceLanguage(); }
    return { au: mods.au, auth };
  }
  const MSG = {
    'auth/popup-closed-by-user': 'Sign-in was cancelled.', 'auth/cancelled-popup-request': 'Sign-in was cancelled.',
    'auth/invalid-verification-code': 'Wrong OTP. Please check and try again.', 'auth/code-expired': 'OTP expired. Please send a new one.',
    'auth/invalid-phone-number': 'Please enter a valid 10-digit mobile number.', 'auth/too-many-requests': 'Too many tries. Please wait a while.',
    'auth/unauthorized-domain': 'Sign-in is not ready yet (site not added in Firebase).', 'auth/operation-not-allowed': 'This sign-in method is not turned on yet.',
    'auth/billing-not-enabled': 'Phone OTP is not active yet.', 'auth/quota-exceeded': 'OTP limit reached for today. Please use another way.',
    'auth/network-request-failed': 'No internet connection. Please try again.',
  };
  const friendly = (e) => new Error(MSG[e && e.code] || (e && e.message) || 'Sign-in failed');
  async function exchange(user, extra) {
    const idToken = await user.getIdToken(true);
    const r = await fetch('/api/auth/firebase', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ ...(extra || {}), idToken }) });
    let d = {}; try { d = await r.json(); } catch (_) {}
    try { await mods.au.signOut(auth); } catch (_) {}
    if (d.step) { d.idToken = idToken; return d; } // more details needed (link an account or add mobile/name/DOB); the token is reused once
    if (!r.ok || d.ok === false) throw new Error(d.error || 'Sign-in failed');
    return d;
  }
  // extra: optional fields sent with the token (the staff page sends { remember: true|false } for "Remember this phone")
  async function google(cfg, extra) {
    const { au, auth } = await load(cfg);
    const prov = new au.GoogleAuthProvider(); prov.setCustomParameters({ prompt: 'select_account' });
    try { return await exchange((await au.signInWithPopup(auth, prov)).user, extra); }
    catch (e) {
      if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) { sessionStorage.setItem('bp_fb_redirect', '1'); if (extra) sessionStorage.setItem('bp_fb_extra', JSON.stringify(extra)); else sessionStorage.removeItem('bp_fb_extra'); await au.signInWithRedirect(auth, prov); return null; }
      throw e.code ? friendly(e) : e;
    }
  }
  async function finishRedirect(cfg) {
    if (!sessionStorage.getItem('bp_fb_redirect')) return null;
    sessionStorage.removeItem('bp_fb_redirect');
    let extra = null; try { extra = JSON.parse(sessionStorage.getItem('bp_fb_extra') || 'null'); } catch (_) {} sessionStorage.removeItem('bp_fb_extra');
    const { au, auth } = await load(cfg);
    try { const res = await au.getRedirectResult(auth); return res && res.user ? await exchange(res.user, extra) : null; } catch (e) { throw e.code ? friendly(e) : e; }
  }
  async function phoneStart(cfg, number10, buttonEl) {
    const { au, auth } = await load(cfg);
    if (!window.__bpRecaptcha) window.__bpRecaptcha = new au.RecaptchaVerifier(auth, buttonEl, { size: 'invisible' });
    let conf;
    try { conf = await au.signInWithPhoneNumber(auth, '+91' + number10, window.__bpRecaptcha); }
    catch (e) { try { window.__bpRecaptcha.clear(); } catch (_) {} window.__bpRecaptcha = null; throw friendly(e); }
    return { confirm: async (code) => { try { return await exchange((await conf.confirm(code)).user); } catch (e) { throw e.code ? friendly(e) : e; } } };
  }
  return { google, finishRedirect, phoneStart };
})();
