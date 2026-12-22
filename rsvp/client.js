(() => {
  'use strict';
  // This file is bundled only for the Supabase build. Never use a secret key here.
  const { url, key } = /*CONFIG*/null;
  let token;
  const messages = {
    duplicate:'Use a unique household name and a separate name for each guest.',
    closed:'RSVPs are closed right now. Please text Jackie or Meredith if you need help.',
    invitation:'We couldn’t find that invitation. Check the code or text Jackie or Meredith.',
    invalid:'Please check each person’s attendance and travel details and try again.',
    conflict:'Someone changed this invitation. Load the latest reply before editing again.',
    auth:'Check your sign-in details and planner access.',
    offline:'We couldn’t reach the RSVP service. Please try again or text Jackie or Meredith.'
  };
  function problem(code) {
    return Object.assign(new Error(messages[code] || messages.offline), {code});
  }
  async function request(path, data, access) {
    const headers = { apikey:key, 'Content-Type':'application/json' };
    if (access) headers.Authorization = 'Bearer ' + access;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url + path, {
        method:'POST', headers, body: JSON.stringify(data), signal:controller.signal,
        cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer', redirect:'error'
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403 ||
            (response.status === 400 && path.startsWith('/auth/'))) throw problem('auth');
        throw problem('offline');
      }
      if (response.status === 204 || path.startsWith('/auth/v1/logout')) return;
      const result = await response.json();
      if (result?.error) throw problem(result.error);
      if (!result) throw problem('offline');
      return result;
    } catch (err) {
      if (Object.hasOwn(messages, err.code)) throw err;
      throw problem('offline');
    } finally { clearTimeout(timer); }
  }
  const rpc = (fn, body, access) => request('/rest/v1/rpc/rsvp_' + fn, body, access);
  window.rsvpClient = {
    demo:false,
    lookup: code => rpc('lookup', {p_code:code}),
    save: (code, version, guests) => rpc('save', {
      p_code:code, p_version:version,
      p_guests:guests.map(({id,friday,saturday,dietary})=>({id,friday,saturday,dietary}))
    }),
    async login(email,password) {
      token = null;
      const session = await request('/auth/v1/token?grant_type=password', {email,password});
      if (!session.access_token) throw problem('auth');
      await rpc('claim', {}, session.access_token);
      token = session.access_token;
    },
    async manage(household) {
      if (!token) throw problem('auth');
      try { return await rpc('manage', {p_household:household}, token); }
      catch (err) {
        if (err.code === 'invalid') err.message = 'Check the household name and guest details.';
        throw err;
      }
    },
    async issue(id, version) {
      if (!token) throw problem('auth');
      return rpc('issue', {p_id:id,p_version:version}, token);
    },
    async list() {
      if (!token) throw problem('auth');
      const rows = await rpc('list', {}, token);
      if (!Array.isArray(rows)) throw problem('offline');
      return rows;
    },
    async logout() {
      const previous = token;
      token = null;
      if (previous) await request('/auth/v1/logout?scope=local', {}, previous);
    }
  };
  window.addEventListener('pagehide', () => { token = null; });
})();
