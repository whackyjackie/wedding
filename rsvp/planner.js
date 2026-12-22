(() => {
  'use strict';
  const client = window.rsvpClient;
  const $ = id => document.getElementById(id);
  const choice = group => $(group).querySelector('input:checked').value;
  const stops = new Map([
    ['friday-harbor-house', 'Friday Harbor House'],
    ['island-inn', 'Island Inn'],
    ['earthbox-inn', 'Earthbox Inn'],
    ['undecided', 'Pickup undecided']
  ]);
  const days = { friday: 'Friday', saturday: 'Saturday' };
  const headings = {
    guests: 'Guest list', pending: 'Waiting for a reply', shuttles: 'Shuttle manifest',
    kitchen: 'Dietary notes', review: 'Needs review', archived: 'Archived invitations'
  };
  const dateFormat = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
  });
  let households = [];
  let view = 'guests';
  let generation = 0;
  let csv = [];
  let editing = null;
  let dirty = false;
  let busy = false;
  let origin = null;

  function node(tag, value) {
    const el = document.createElement(tag);
    if (value != null) el.textContent = value;
    return el;
  }

  function message(id, text = '') {
    $(id).textContent = text;
    $(id).hidden = !text;
  }

  const norm = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const tally = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  const attending = choice => choice === 'own' || stops.has(choice);
  const hasReplied = g => Boolean(g.friday && g.saturday);
  const complete = h => Boolean(h.guests.length && h.guests.every(hasReplied));
  const state = h => h.status || 'active';
  function display(choice) {
    if (choice === 'own') return 'Own ride';
    if (choice === 'no') return 'Declined';
    if (choice === 'undecided') return 'Shuttle · undecided';
    return stops.has(choice) ? 'Shuttle' : 'Pending';
  }

  function totals(active, guests) {
    const replies = active.filter(complete).length;
    const onHold = households.filter(h => state(h) === 'review').flatMap(h => h.guests).length;
    $('roster-size').textContent = tally(guests.length + onHold, 'guest') + ' on the list · ' +
      guests.length + ' active · ' + onHold + ' awaiting review';
    $('review-count').textContent = '(' + households.filter(h => state(h) === 'review').length + ')';
    $('archive-count').textContent = '(' + households.filter(h => state(h) === 'archived').length + ')';
    function metric(label, count, note) {
      const box = node('div');
      box.append(node('span', label), node('b', count), node('small', note));
      return box;
    }
    const events = Object.entries(days).map(([key, day]) => {
      const riders = guests.filter(g => stops.has(g[key])).length;
      return metric(day + ' guests', guests.filter(g => attending(g[key])).length, tally(riders, 'shuttle rider'));
    });
    $('totals').replaceChildren(
      metric('Replies', replies, 'of ' + tally(active.length, 'household')),
      metric('Outstanding', active.length - replies, tally(guests.filter(g => !g.replied).length, 'guest')),
      ...events
    );
  }

  function table(headers, rows, title, editable) {
    if (title) $('results').append(node('h3', title));
    const el = node('table');
    el.setAttribute('aria-label', title || $('title').textContent);
    const head = el.createTHead().insertRow();
    for (const text of headers) {
      const th = node('th', text);
      th.scope = 'col';
      head.append(th);
    }
    const body = el.createTBody();
    rows.forEach((values, rowIndex) => {
      const row = body.insertRow();
      values.forEach((value, index) => {
        const td = row.insertCell();
        td.dataset.heading = headers[index];
        if (editable && index === 0) {
          const household = editable[rowIndex];
          const edit = node('button', value);
          edit.type = 'button';
          edit.dataset.edit = household.id;
          edit.setAttribute('aria-label', 'Edit invitation for ' + value);
          edit.addEventListener('click', () => openEditor(household, edit));
          td.append(edit);
        } else td.textContent = value;
      });
    });
    $('results').append(el);
  }

  function render() {
    const term = norm($('search').value);
    const day = choice('day');
    const selectedStop = choice('stop');
    const byEvent = view === 'shuttles' || view === 'kitchen';
    $('options').hidden = !byEvent;
    $('stop-option').hidden = view !== 'shuttles';
    $('title').textContent = headings[view] + (byEvent ? ' · ' + days[day] : '');
    $('results').replaceChildren();
    const active = households.filter(h => state(h) === 'active');
    const all = active.flatMap(h => h.guests.map(g => ({
      name: g.name, household: h.label, record: h, updated: h.updatedAt, replied: hasReplied(g),
      friday: g.friday, saturday: g.saturday,
      dietary: (g.dietary || '').trim()
    }))).sort((a,b) => a.name.localeCompare(b.name));
    totals(active, all);
    const guests = all.filter(g => norm(g.name).includes(term) || norm(g.household).includes(term));
    const matches = h => norm(h.label).includes(term) || h.guests.some(g => norm(g.name).includes(term));
    $('other-matches').replaceChildren();
    if (term && ['guests','review','archived'].includes(view)) {
      for (const [key, name] of [['active','Guests'],['review','Review'],['archived','Archived']]) {
        const tab = key === 'active' ? 'guests' : key;
        if (tab === view) continue;
        const count = households.filter(h => state(h) === key && matches(h)).length;
        if (!count) continue;
        const link = node('button', 'See ' + count + (count === 1 ? ' match' : ' matches') + ' in ' + name);
        link.className = 'text';
        link.type = 'button';
        link.onclick = () => document.querySelector('[data-view="' + tab + '"]').click();
        $('other-matches').append(link);
      }
    }
    let summary;
    let editable;
    csv = [];

    if (view === 'shuttles') {
      // Export the same projection as the manifest, never the underlying guest records.
      csv.push(['Event', 'Pickup', 'Guest']);
      let undecided = 0;
      for (const [key, label] of stops) {
        if (selectedStop && key !== selectedStop) continue;
        const riders = guests.filter(g => g[day] === key);
        if (!riders.length) continue;
        if (key === 'undecided') undecided = riders.length;
        table(['Guest'], riders.map(g => [g.name]), label + ' · ' + tally(riders.length, 'seat'));
        for (const g of riders) csv.push([days[day], label, g.name]);
      }
      summary = tally(csv.length - 1, 'rider') + (undecided ? ' · ' + undecided + ' awaiting pickup choice' : '');
    } else {
      if (view === 'review' || view === 'archived') {
        editable = households.filter(h => state(h) === view && matches(h));
        csv.push(view === 'review' ? ['Household','Guests','Check before activating'] : ['Household','Guests']);
        for (const h of editable) {
          const row = [h.label, h.guests.map(g => g.name).join(', ')];
          if (view === 'review') row.push(h.reviewNote || 'Confirm guest details');
          csv.push(row);
        }
        summary = tally(editable.length, 'household') + ' · ' + tally(editable.reduce((n,h) => n + h.guests.length, 0), 'guest')
          + ' · Excluded from headcounts';
      } else if (view === 'pending') {
        editable = active.filter(h => !complete(h) && matches(h));
        csv.push(['Household', 'Awaiting replies from', 'Outstanding']);
        let waiting = 0;
        for (const h of editable) {
          const pending = h.guests.filter(g => !hasReplied(g));
          waiting += pending.length;
          csv.push([h.label, pending.map(g => g.name).join(', '), pending.length]);
        }
        summary = tally(editable.length, 'household') + ' · ' + tally(waiting, 'guest');
      } else if (view === 'kitchen') {
        const meals = guests.filter(g => attending(g[day]));
        csv.push(['Guest', 'Event', 'Dietary note']);
        for (const g of meals) if (g.dietary) csv.push([g.name, days[day], g.dietary]);
        summary = tally(csv.length - 1, 'note') + ' · ' + tally(meals.length, 'guest') + ' attending' + (term ? ' in this search' : '');
      } else {
        editable = guests.map(g => g.record);
        csv.push(['Guest', 'Household', 'Friday', 'Saturday', 'Updated (PT)']);
        for (const g of guests) {
          const date = g.replied && g.updated && new Date(g.updated);
          csv.push([g.name, g.household, display(g.friday), display(g.saturday),
            date && Number.isFinite(+date) ? dateFormat.format(date) : '—']);
        }
        summary = tally(guests.length, 'guest') + ' · ' + guests.filter(g => g.replied).length + ' with replies · Select a name to edit';
      }
      if (csv.length > 1) table(csv[0], csv.slice(1), null, editable);
    }
    message('summary', summary);
    $('export').disabled = csv.length < 2;
    if (csv.length < 2) {
      const empty = term ? 'No matches. Try a different name.' :
        !households.length ? 'No invitations yet.' :
        view === 'review' ? 'No invitations need review.' :
        view === 'archived' ? 'No archived invitations.' :
        view === 'guests' ? 'No active invitations.' :
        view === 'kitchen' ? 'No dietary notes for this event.' :
        view === 'shuttles' ? 'No riders for this selection.' : 'All households have replied.';
      $('results').append(node('p', empty));
    }
  }

  function exportCSV() {
    if (csv.length < 2) return;
    function quote(value) {
      const s = String(value);
      // Treat user-entered notes as text when the file is opened in a spreadsheet.
      return '"' + (/^\s*[=+@\-\t\r\n]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"';
    }
    const content = csv.map(row => row.map(quote).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', content], { type:'text/csv;charset=utf-8' }));
    const link = node('a');
    link.href = url;
    link.download = (client.demo ? 'sample-' : '') + view + ($('options').hidden ? '' : '-' + choice('day'))
      + (view === 'shuttles' && choice('stop') ? '-' + choice('stop') : '') + '.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  const metadata = {
    address: 'Mailing address', tier: 'Tier', owner: 'Follow-up owner',
    family: 'Family', printed: 'Save the date printed'
  };
  function addGuest(guest = {}) {
    if ($('members').childElementCount >= 30) return;
    const block = node('fieldset');
    const legend = node('legend');
    const index = $('members').childElementCount;
    block.append(legend);
    function field(parent, key, title, maxLength) {
      const label = node('label', title);
      const input = node(key === 'address' ? 'textarea' : 'input');
      if (key !== 'address') input.type = 'text';
      input.name = key;
      input.value = guest[key] || '';
      input.required = key === 'name';
      input.maxLength = maxLength;
      label.append(input);
      parent.append(label);
      return input;
    }
    const name = field(block, 'name', 'Individual guest name', 200);
    const info = node('details');
    info.append(node('summary', 'Address and planning details'));
    const grid = node('div');
    grid.className = 'guest-meta';
    for (const [key, title] of Object.entries(metadata)) {
      field(grid, key, title, key === 'address' ? 1000 : 100);
    }
    info.append(grid);
    block.append(info);
    if (!guest.id && index > 0) {
      const undo = node('button', 'Remove new guest');
      undo.type = 'button';
      undo.className = 'text';
      undo.addEventListener('click', () => {
        block.remove();
        renumber();
        changed();
        $('add-guest').focus();
      });
      block.append(undo);
    }
    $('members').append(block);
    renumber();
    return name;
  }

  function renumber() {
    Array.from($('members').children).forEach((block, i) => {
      block.querySelector('legend').textContent = 'Guest ' + (i + 1);
    });
    $('add-guest').disabled = $('members').childElementCount >= 30;
  }

  function forgetCode() {
    $('private-code').value = '';
    $('issued').hidden = $('replace').hidden = true;
    $('copy-result').textContent = '';
    $('issue').hidden = false;
  }

  function updateEditor() {
    const status = choice('state');
    const previous = state(editing);
    const revoking = editing.codeIssued && status !== 'active';
    const changingStatus = status !== previous;
    const hints = {
      active: previous === 'review' ? 'Saving as active resolves the review and includes these guests in headcounts.' :
        'Active invitations count toward weekend totals and can receive a private code.',
      review: 'On hold until you confirm the guest details. Excluded from counts and RSVP access.',
      archived: 'Kept on file with any replies. Excluded from counts and RSVP access.'
    };
    $('state-hint').textContent = hints[status] + (revoking ? ' Saving will permanently disable the current code and its private links.' : '');
    $('state-hint').classList.toggle('warning', Boolean(revoking));
    $('save-household').textContent = busy ? 'Saving…' : revoking ? 'Save and disable code' :
      changingStatus && status === 'archived' ? 'Archive invitation' :
      changingStatus && status === 'active' ? (previous === 'review' ? 'Resolve and activate' : 'Restore invitation') :
      'Save invitation';
    $('save-household').disabled = busy || (!dirty && Boolean(editing.id));
    $('cancel-changes').hidden = !dirty;
    $('access').hidden = !editing.id || previous !== 'active' || status !== 'active' || dirty;
    $('issue').textContent = editing.codeIssued ? 'Replace private code' : 'Create private code';
    $('access-hint').textContent = editing.codeIssued ?
      'A code has been issued. If you lost it, you can replace it here.' :
      'Create one code for this household. Nothing will be sent automatically.';
    $('access-hint').hidden = !$('issued').hidden;
  }

  function changed() {
    if (!editing) return;
    dirty = true;
    forgetCode();
    message('editor-success');
    message('manage-error');
    updateEditor();
  }

  function openEditor(household, button) {
    if (button) origin = button;
    editing = household || {id:null, version:null, label:'', status:'active', guests:[]};
    dirty = false;
    forgetCode();
    $('overview').hidden = true;
    $('editor').hidden = false;
    $('reload-household').hidden = true;
    $('editor-heading').textContent = household ? 'Edit invitation' : 'New invitation';
    $('editor-summary').textContent = household ?
      household.guests.filter(hasReplied).length + ' of ' + household.guests.length + ' guests replied' : '';
    $('household-label').value = editing.label;
    $('state').querySelectorAll('input').forEach(r => { r.checked = r.value === state(editing); });
    message('review-note', state(editing) === 'review' ?
      (editing.reviewNote || 'Check the names and guest details.') + ' Choose Active to resolve.' : '');
    message('editor-success');
    message('manage-error');
    $('members').replaceChildren();
    if (editing.guests.length) editing.guests.forEach(g => addGuest(g));
    else addGuest();
    updateEditor();
    $('editor-heading').focus({preventScroll:true});
    window.scrollTo(0,0);
  }

  function closeEditor() {
    forgetCode();
    $('overview').hidden = false;
    $('editor').hidden = true;
    $('household-label').value = '';
    $('members').replaceChildren();
    for (const id of ['review-note','manage-error','editor-success','editor-summary']) $(id).textContent = '';
    editing = origin = null;
    dirty = false;
    setBusy(false);
  }

  function validate() {
    const label = $('household-label').value.trim();
    const key = s => s.trim().toLowerCase().replace(/\s+/g, ' ');
    function invalid(input, reason) {
      message('manage-error', reason);
      input.focus();
      return null;
    }
    if (!label || label.length > 250) return invalid($('household-label'), 'Enter a household name of up to 250 characters.');
    if (households.some(h => h.id !== editing.id && key(h.label) === key(label))) {
      return invalid($('household-label'), 'This invitation name is already in use. Choose a distinct household name.');
    }
    const names = new Set(), guests = [];
    for (const block of $('members').children) {
      const field = block.querySelector('[name=name]');
      const name = field.value.trim();
      if (!name || name.length > 200) return invalid(field, 'Enter each guest’s name, up to 200 characters.');
      if (names.has(key(name))) return invalid(field, 'Use a distinct name for each guest on this invitation.');
      names.add(key(name));
      // Original rows stay in place. Only unsaved additions can be removed.
      const row = { id:editing.guests[guests.length]?.id ?? null, name };
      for (const property of Object.keys(metadata)) {
        row[property] = block.querySelector('[name=' + property + ']').value.trim();
      }
      guests.push(row);
    }
    return {id:editing.id, version:editing.version, label, status:choice('state'), guests};
  }

  function setBusy(value) {
    busy = value;
    for (const id of ['fields','planner-back','issue','confirm-issue','cancel-issue','cancel-changes','reload-household']) $(id).disabled = value;
    if (editing) updateEditor();
  }

  async function changeRecord(operation, data) {
    if (!editing || busy) return;
    const request = ++generation;
    setBusy(true);
    message('editor-success');
    message('manage-error');
    try {
      let saved, code;
      if (operation === 'save') saved = await client.manage(data);
      else if (operation === 'issue') {
        const issued = await client.issue(editing.id, editing.version);
        saved = issued.household;
        code = issued.code;
      } else {
        const latest = await client.list();
        if (request !== generation) return;
        households = latest;
        saved = latest.find(h => h.id === editing.id);
      }
      if (request !== generation) return;
      if (!saved) {
        closeEditor();
        render();
        return;
      }
      const index = households.findIndex(h => h.id === saved.id);
      if (index < 0) households.push(saved);
      else households[index] = saved;
      render();
      openEditor(saved);
      if (code) {
        $('issue').hidden = true;
        $('issued').hidden = false;
        $('private-code').value = code;
        $('copy-link').hidden = client.demo;
        $('private-code').focus();
        $('private-code').select();
      } else {
        message('editor-success', operation === 'save' ? 'Invitation saved.' : 'Latest details loaded.');
      }
    } catch (error) {
      if (request !== generation) return;
      if (error.code === 'auth') {
        clear();
        message('error', 'Your session expired. Please sign in again.');
        void client.logout().catch(() => {});
        return;
      }
      const reasons = {
        duplicate: 'Use a unique household name and a distinct name for each guest on this invitation.',
        invalid: 'Check the invitation details and make sure every guest has an individual name.',
        conflict: 'Someone changed this invitation. Reload the latest details before editing again.',
        offline: 'Couldn’t confirm the change. Check the latest list before retrying.'
      };
      message('manage-error', reasons[error.code] || reasons.offline);
      $('reload-household').hidden = !editing.id || !['conflict','offline'].includes(error.code);
      $('manage-error').scrollIntoView?.({block:'nearest'});
    } finally {
      if (request === generation) setBusy(false);
    }
  }

  async function copyCode(link) {
    const code = $('private-code').value;
    if (!code || (link && client.demo)) return;
    const value = link ? 'https://www.jackieandmeredith.com/rsvp.html#invite=' + encodeURIComponent(code) : code;
    try {
      await navigator.clipboard.writeText(value);
      if ($('private-code').value === code) $('copy-result').textContent = link ? 'Private link copied.' : 'Code copied.';
    } catch {
      if ($('private-code').value !== code) return;
      $('private-code').select();
      $('copy-result').textContent = 'Clipboard access unavailable. Copy the selected code manually.';
    }
  }

  function clear() {
    generation++;
    closeEditor();
    households = [];
    csv = [];
    $('results').replaceChildren();
    $('other-matches').replaceChildren();
    $('roster-size').textContent = $('archive-count').textContent = $('review-count').textContent = '';
    $('totals').replaceChildren();
    $('dashboard').hidden = $('logout').hidden = true;
    $('signin').hidden = client.demo;
    $('login').reset();
    $('search').value = '';
    for (const group of ['day','stop']) $(group).querySelector('input').checked = true;
    $('login').querySelector('button').disabled = false;
    for (const id of ['status', 'error', 'summary', 'refreshed']) message(id);
  }

  async function load(credentials) {
    if (busy) return;
    if (editing) {
      if (dirty) return;
      closeEditor();
    }
    const request = ++generation;
    const initial = $('dashboard').hidden;
    const submit = $('login').querySelector('button');
    submit.disabled = $('refresh').disabled = true;
    $('refresh').textContent = 'Refreshing…';
    if (initial) message('status', 'Loading replies…');
    message('error');
    try {
      if (credentials) await client.login(...credentials);
      const records = await client.list();
      if (request !== generation) return;
      households = records;
      render();
      message('status');
      message('refreshed', 'Checked ' + dateFormat.format(new Date()) + ' PT');
      $('signin').hidden = true;
      $('logout').hidden = client.demo;
      $('dashboard').hidden = false;
      if (initial) $('dashboard').querySelector('h1').focus();
    } catch (error) {
      if (request !== generation) return;
      message('status');
      if (error.code === 'auth' && !initial) {
        clear();
        message('error', 'Your session expired. Please sign in again.');
        void client.logout().catch(() => {});
      } else {
        message('error', (error.message || 'Unable to load replies.') +
          (initial ? '' : ' Showing the last successful refresh.'));
      }
    } finally {
      if (request === generation) {
        submit.disabled = $('refresh').disabled = false;
        $('refresh').textContent = 'Refresh';
      }
    }
  }

  if (!client) {
    message('status', 'Planner unavailable. Please reload this page.');
    return;
  }
  for (const [code, label] of stops) {
    const option = node('label');
    const radio = node('input');
    radio.type = 'radio';
    radio.name = 'stop';
    radio.value = code;
    option.append(radio, label);
    $('stop').append(option);
  }
  const buttons = document.querySelectorAll('[data-view]');
  for (const button of buttons) button.addEventListener('click', () => {
    view = button.dataset.view;
    for (const b of buttons) b.setAttribute('aria-pressed', String(b === button));
    render();
  });
  $('search').addEventListener('input', render);
  $('day').addEventListener('change', render);
  $('stop').addEventListener('change', render);
  $('export').addEventListener('click', exportCSV);
  $('refresh').addEventListener('click', () => load());
  // Refresh only the visible list, never an open editor or a one-time code.
  if (!client.demo) {
    function checkForChanges() {
      if (document.visibilityState !== 'visible' || editing || busy || $('dashboard').hidden ||
          $('refresh').disabled || $('results').contains(document.activeElement)) return;
      void load();
    }
    window.setInterval(checkForChanges, 60000);
    document.addEventListener('visibilitychange',checkForChanges);
  }
  $('new-household').addEventListener('click', () => openEditor(null, $('new-household')));
  $('planner-back').addEventListener('click', () => {
    if (dirty && !window.confirm('Discard unsaved changes to this invitation?')) return;
    const target = origin?.isConnected ? origin : Array.from($('results').querySelectorAll('[data-edit]')).find(b => b.dataset.edit === editing.id);
    closeEditor();
    (target || $('new-household')).focus();
  });
  $('cancel-changes').addEventListener('click', () => openEditor(editing.id ? editing : null));
  $('reload-household').addEventListener('click', () => {
    if (!dirty || window.confirm('Replace your unsaved changes with the latest details?')) changeRecord('reload');
  });
  $('fields').addEventListener('input', changed);
  $('fields').addEventListener('change', changed);
  $('add-guest').addEventListener('click', () => {
    const input = addGuest();
    changed();
    input?.focus();
  });
  $('manage').addEventListener('submit', event => {
    event.preventDefault();
    if (busy || !editing || (!dirty && editing.id)) return;
    const payload = validate();
    if (payload) changeRecord('save', payload);
  });
  $('issue').addEventListener('click', () => {
    if (!editing?.id || dirty || state(editing) !== 'active' || busy) return;
    if (!editing.codeIssued) return changeRecord('issue');
    $('replace').hidden = false;
    $('issue').hidden = true;
    $('cancel-issue').focus();
  });
  $('confirm-issue').addEventListener('click', () => {
    if (!$('replace').hidden && !dirty) changeRecord('issue');
  });
  for (const id of ['cancel-issue','hide-code']) $(id).addEventListener('click', () => {
    forgetCode();
    updateEditor();
    $('issue').focus();
  });
  $('copy-code').addEventListener('click', () => copyCode(false));
  $('copy-link').addEventListener('click', () => copyCode(true));
  $('login').addEventListener('submit', event => {
    event.preventDefault();
    const credentials = [$('email').value.trim(), $('password').value];
    $('password').value = '';
    load(credentials);
  });
  $('logout').addEventListener('click', async () => {
    clear();
    const submit = $('login').querySelector('button');
    submit.disabled = true;
    try { await client.logout(); }
    catch { message('error', 'Could not confirm sign-out. Close this tab before leaving.'); }
    finally { submit.disabled = false; }
  });
  // Don't restore a previous planner's guest list from the browser's back cache.
  window.addEventListener('pagehide', event => {
    if (event.persisted && !client.demo) clear();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && client.demo) load();
  });
  clear();
  $('demo').hidden = !client.demo;
  if (client.demo) load();
})();
