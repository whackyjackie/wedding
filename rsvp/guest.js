(() => {
  'use strict';

  const get = id => document.getElementById(id);
  const api = window.rsvpClient;
  const answers = get('answers');
  const lookup = get('lookup');
  const field = get('invite-code');
  const openButton = lookup.querySelector('[type=submit]');
  const closeButton = get('exit-invite');
  const reloadButton = get('reload-invite');
  const errorBox = get('reply-error');
  const video = JSON.parse(get('video-id').textContent);
  const days = ['friday', 'saturday'];
  const stops = {
    'friday-harbor-house': 'Friday Harbor House',
    'island-inn': 'Island Inn',
    'earthbox-inn': 'Earthbox Inn',
    undecided: 'Not sure yet'
  };
  const labels = { friday: 'Friday', saturday: 'Saturday' };
  const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const attending = answer => Boolean(answer && answer !== 'no');
  const going = guest => days.some(day => attending(guest[day]));
  const complete = guest => days.every(day =>
    guest[day] === 'no' || guest[day] === 'own' || Object.hasOwn(stops, guest[day]));

  let code = '';
  let party;
  let guests;
  let index = 0;
  let editing = null;
  let busy = false;

  const invite = new URLSearchParams(location.hash.slice(1)).get('invite');
  if (invite !== null) {
    // Keep private invitation links out of the address bar and any subsequent navigation.
    try { history.replaceState(null, '', location.pathname + location.search); }
    catch { location.hash = ''; }
  }

  if (!api) {
    errorBox.textContent = 'We couldn’t load the RSVP form. Please refresh or text Jackie or Meredith.';
    return;
  }
  if (api.demo) {
    get('demo-notice').hidden = false;
    get('demo-notice').insertAdjacentHTML('beforeend', ' · <a href="planner.html">Planner view</a>');
    field.value = api.demoCode;
    get('invite-help').textContent = 'A sample invitation is ready for you to try.';
    field.oninput = () => { get('demo-fill').hidden = field.value === api.demoCode; };
    get('demo-fill').onclick = () => {
      field.value = api.demoCode;
      lookup.requestSubmit();
    };
  }

  function lock(value) {
    busy = value;
    [field, closeButton, reloadButton, openButton, get('demo-fill'), ...answers.querySelectorAll('button')]
      .forEach(control => { control.disabled = value; });
    openButton.textContent = value ? 'Opening…' : 'Open invitation';
    reloadButton.textContent = value ? 'Loading…' : 'Load the latest reply';
  }

  function show(html) {
    answers.innerHTML = html;
    answers.hidden = false;
    closeButton.hidden = false;
    get('invitation').hidden = true;
    errorBox.textContent = '';
    reloadButton.hidden = true;
    answers.querySelector('h1').focus({ preventScroll: true });
    if (answers.getBoundingClientRect().top < 0) window.scrollTo({top:0});
  }

  function enter(data, saved = false) {
    if (!data?.guests?.length) throw new Error('We couldn’t find your invitation. Please text Jackie or Meredith.');
    party = data;
    guests = data.guests.map(guest => ({ ...guest }));
    field.value = '';
    editing = null;
    if (guests.every(complete)) showSummary(saved ? 'saved' : 'existing');
    else showGuest(0);
  }

  async function openInvitation(value) {
    if (busy) return;
    const cleaned = value.toUpperCase().replace(/[\s-]/g, '');
    if (!/^[A-HJ-NP-Z2-9]{16}$/.test(cleaned)) {
      field.setAttribute('aria-invalid', 'true');
      errorBox.textContent = 'Enter all 16 letters and numbers from your invitation.';
      field.focus();
      return;
    }
    lock(true);
    errorBox.textContent = '';
    field.removeAttribute('aria-invalid');
    try {
      const data = await api.lookup(cleaned);
      code = cleaned;
      enter(data);
    } catch (error) {
      errorBox.textContent = error.message || 'We couldn’t open the invitation. Please try again.';
    } finally {
      lock(false);
    }
  }

  lookup.onsubmit = event => {
    event.preventDefault();
    openInvitation(field.value);
  };
  reloadButton.onclick = () => openInvitation(code);
  closeButton.onclick = () => {
    const changed = guests.some((g, i) => [...days, 'dietary'].some(k => g[k] !== party.guests[i][k]));
    if (changed && !window.confirm('Close this invitation and discard your unsaved changes?')) return;
    party = guests = null;
    code = '';
    field.value = api.demo ? api.demoCode : '';
    get('demo-fill').hidden = true;
    field.removeAttribute('aria-invalid');
    answers.replaceChildren();
    answers.hidden = closeButton.hidden = reloadButton.hidden = true;
    get('invitation').hidden = false;
    errorBox.textContent = '';
    field.focus();
  };

  function eventMarkup(day) {
    const title = day === 'friday' ? 'Welcome event' : 'The wedding';
    const date = day === 'friday' ? 'Friday, July 30' : 'Saturday, July 31';
    return `<section class="reply-section">
      <h2 class="reply-event" id="${day}-event">${title} <span>${date}</span></h2>
      <div class="reply-choices" role="group" aria-labelledby="${day}-event">
        <button type="button" data-day="${day}" data-answer="yes">I’ll be there</button>
        <button type="button" data-day="${day}" data-answer="no">Can’t make it</button>
      </div>
      <fieldset id="${day}-ride" class="reply-ride" aria-describedby="${day}-issue" hidden>
        <legend>${labels[day]} transportation</legend>
        <div class="reply-choices">
          <label><input type="radio" name="${day}-ride" value="shuttle">Our shuttle</label>
          <label><input type="radio" name="${day}-ride" value="own">My own ride</label>
        </div>
        <fieldset id="${day}-stops" aria-describedby="${day}-issue" hidden>
          <legend>Where should we pick you up?</legend>
          <div class="reply-choices reply-stops">
            ${Object.entries(stops).map(([id, name]) => `<label><input type="radio" name="${day}-stop" value="${id}">${name}</label>`).join('')}
          </div>
        </fieldset>
      </fieldset>
      <div class="reply-issue" id="${day}-issue" role="alert"></div>
    </section>`;
  }

  // Render day selections in place so the active control keeps keyboard focus.
  function syncDay(day) {
    const answer = guests[index][day];
    const buttons = answers.querySelectorAll('[data-day="' + day + '"]');
    buttons[0].setAttribute('aria-pressed', String(attending(answer)));
    buttons[1].setAttribute('aria-pressed', String(answer === 'no'));
    const ride = get(day + '-ride');
    const pickup = get(day + '-stops');
    const shuttle = answer === 'shuttle' || Object.hasOwn(stops, answer);
    ride.hidden = !attending(answer);
    pickup.hidden = !shuttle;
    ride.querySelectorAll('input').forEach(input => {
      input.checked = input.value === 'shuttle' ? shuttle : input.value === answer;
    });
    ride.removeAttribute('aria-invalid');
    pickup.removeAttribute('aria-invalid');
    get(day + '-issue').textContent = '';
    get('food').hidden = !going(guests[index]);
  }

  function showGuest(i) {
    index = i;
    const guest = guests[i];
    const next = guests[i + 1];
    const copyFrom = guests[i - 1];
    const direct = editing || !next;
    show(`<div class="page-title">
        <div class="eyebrow">Guest ${i + 1} of ${guests.length}</div>
        <h1 tabindex="-1">${esc(guest.name)}</h1>
      </div>
      ${!editing && !i && next ? `<p class="reply-note">You’ll reply for ${guests.slice(1).map(g => esc(g.name)).join(', ')} next.</p>` : ''}
      ${copyFrom ? `<button type="button" class="reply-link" id="copy">Use ${esc(copyFrom.name)}’s attendance and rides</button>
        <div class="reply-note" id="copied" role="status"></div>` : ''}
      <form id="guest-form" autocomplete="off">
        ${days.map(eventMarkup).join('')}
        <div class="reply-section" id="food">
          <label for="diet">Allergies or dietary needs <span class="reply-note">(optional)</span></label>
          <input id="diet" maxlength="500" type="text" value="${esc(guest.dietary)}" placeholder="For ${esc(guest.name)} only">
        </div>
        <button type="submit" class="rsvpF__submit reply-main">${direct ? 'Review replies' : 'Next · ' + esc(next.name)}</button>
        ${editing || i ? `<button type="button" class="reply-link" id="back">${editing ? 'Cancel edit' : 'Back'}</button>` : ''}
      </form>`);
    days.forEach(syncDay);
    if (copyFrom) get('copy').onclick = () => {
      days.forEach(day => { guest[day] = copyFrom[day]; syncDay(day); });
      get('copied').textContent = 'Days and rides copied. Double-check them below.';
    };
    answers.querySelectorAll('[data-day]').forEach(button => {
      button.onclick = () => {
        const { day, answer } = button.dataset;
        if (answer === 'no' || !attending(guest[day])) guest[day] = answer;
        syncDay(day);
        if (copyFrom) get('copied').textContent = '';
      };
    });
    days.forEach(day => {
      get(day + '-ride').onchange = e => {
        guest[day] = e.target.value;
        syncDay(day);
        if (copyFrom) get('copied').textContent = '';
      };
    });
    get('diet').oninput = e => { guest.dietary = e.target.value; };
    if (get('back')) get('back').onclick = () => {
      if (editing) {
        guests[i] = editing.original;
        showSummary(editing.returnTo);
      } else showGuest(i - 1);
    };
    get('guest-form').onsubmit = event => {
      event.preventDefault();
      for (const day of days) {
        const missing = guest[day] === 'yes' ? 'ride' : guest[day] === 'shuttle' ? 'stops' : '';
        if (!guest[day] || missing) {
          get(day + '-issue').textContent = missing === 'stops'
            ? 'Choose a ' + labels[day] + ' pickup stop or select “Not sure yet.”'
            : missing === 'ride' ? 'Choose how you’ll get there on ' + labels[day] + '.'
            : 'Can you join us on ' + labels[day] + '?';
          if (missing) {
            const group = get(day + '-' + missing);
            group.setAttribute('aria-invalid', 'true');
            group.querySelector('input').focus();
          } else answers.querySelector('[data-day="' + day + '"]').focus();
          return;
        }
      }
      guest.dietary = going(guest) ? get('diet').value.trim() : '';
      if (direct) showSummary('review');
      else showGuest(i + 1);
    };
  }

  function describe(value) {
    if (value === 'no') return 'Declined';
    if (value === 'own') return 'Attending · Own ride';
    if (value === 'undecided') return 'Shuttle · Pickup undecided';
    return 'Shuttle · ' + stops[value];
  }

  function showSummary(state) {
    editing = null;
    const review = state === 'review';
    const attendingWeekend = guests.some(going);
    const title = review ? 'Check your replies' : state === 'existing' ? 'Your saved replies'
      : attendingWeekend ? 'See you in the islands!' : 'We’ll miss you.';
    const note = review ? 'Check each person’s days and rides before sending.'
      : 'Thanks for letting us know. You can reopen this invitation with your code to make changes.';
    show(`<div class="page-title reply-summary">
        <span class="eyebrow">${esc(party.label)}</span>
        ${state === 'saved' ? '<svg class="rsvpD__star" viewBox="0 0 34 34" width="26" height="26" aria-hidden="true"><path fill="currentColor" d="M16.28 4.62L18.92 12.43L26.29 8.79L21.74 15.66L29.16 18.99L20.97 19.88L22.99 27.83L17.25 21.95L12.06 28.52L13.31 20.26L4.94 20.31L12.08 16.15L6.87 9.61L14.6 12.7Z"/></svg>' : ''}
        <h1 tabindex="-1">${title}</h1>
      </div>
      <p class="reply-note">${state === 'saved' ? 'RSVP saved. ' : ''}${note}</p>
      ${guests.map((g, i) => `<section class="reply-section">
        <div class="reply-row">
          <h2>${esc(g.name)}</h2>
          <button type="button" class="reply-link" data-edit="${i}" aria-label="Edit ${esc(g.name)}">Edit</button>
        </div>
        <dl class="reply-grid">
          ${days.map(d => `<dt>${labels[d]}</dt><dd>${describe(g[d])}</dd>`).join('')}
          ${g.dietary ? `<dt>Dietary</dt><dd>${esc(g.dietary)}</dd>` : ''}
        </dl>
      </section>`).join('')}
      ${review ? '<button type="button" id="send" class="rsvpF__submit reply-main">Save RSVP</button>' : ''}
      ${state === 'saved' && attendingWeekend && !api.demo && /^[A-Za-z0-9_-]{11}$/.test(video)
        ? `<iframe class="reply-video" src="https://www.youtube-nocookie.com/embed/${video}?playsinline=1&amp;rel=0" title="A little something from us" allowfullscreen></iframe>` : ''}`);
    answers.querySelectorAll('[data-edit]').forEach(button => {
      button.onclick = () => {
        const i = Number(button.dataset.edit);
        editing = { original: { ...guests[i] }, returnTo: review ? 'review' : 'existing' };
        showGuest(i);
      };
    });
    if (review) get('send').onclick = save;
  }

  async function save() {
    if (busy || !guests.every(complete)) return;
    lock(true);
    const button = get('send');
    button.textContent = 'Saving…';
    errorBox.textContent = '';
    try {
      enter(await api.save(code, party.version, guests), true);
    } catch (error) {
      errorBox.textContent = error.message || 'We couldn’t confirm your reply. Please try again.';
      if (error.code === 'conflict') {
        button.hidden = true;
        answers.querySelectorAll('[data-edit]').forEach(edit => { edit.hidden = true; });
        reloadButton.hidden = false;
      } else button.textContent = 'Try saving again';
    } finally {
      lock(false);
    }
  }

  lock(false);
  if (invite) openInvitation(invite);
})();

