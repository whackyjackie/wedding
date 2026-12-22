// Fictional, in-memory data for the offline preview. A refresh resets everything.
(() => {
  'use strict';
  const demoCode = 'WAVE-TEST-ABCD-2345';
  const normalizeCode = value => String(value || '').replace(/[\s-]/g, '').toUpperCase();
  const codes = new Map([['a', normalizeCode(demoCode)]]);
  const clone = value => JSON.parse(JSON.stringify(value));
  const metadata = { address: 1000, tier: 100, owner: 100, family: 100, printed: 100 };
  const options = ['no', 'own', 'friday-harbor-house', 'island-inn', 'earthbox-inn', 'undecided'];
  const messages = {
    invitation: 'Check your preview code or try a new invitation from the planner.',
    invalid: 'Check the names and details for this invitation.',
    duplicate: 'Use a unique household label and a distinct name for each guest in this household.',
    conflict: 'This invitation has changed. Load the latest version before editing again.'
  };

  function fail(code) {
    throw Object.assign(new Error(messages[code]), { code });
  }

  function sample(id, label, rows, address, owner, reviewNote = '') {
    const replied = Boolean(rows[0][1]);
    return {
      id, label, version: replied ? 1 : 0, updatedAt: replied ? '2027-03-04T18:00:00Z' : null,
      status: reviewNote ? 'review' : 'active', reviewNote, codeIssued: codes.has(id),
      guests: rows.map(([name, friday = '', saturday = '', dietary = ''], i) => ({
        id: id + '-' + i, name, friday, saturday, dietary, address, owner,
        tier: 'Tier 1', family: 'No', printed: reviewNote ? 'No' : 'Yes'
      }))
    };
  }

  const households = [
    sample('a', 'Alex & Sam', [['Alex Rivera'], ['Sam Lee']], '12 Sample Way', 'Jackie'),
    sample('b', 'Jamie & Drew', [['Jamie Chen', 'island-inn', 'own', 'Vegetarian'],
      ['Drew Chen', 'no', 'earthbox-inn']], '33 Example Lane', 'Meredith'),
    sample('c', 'Ellis Park', [['Ellis Park', 'own', 'undecided']], '47 Sample Way', 'Jackie'),
    sample('d', 'Quinn & Jordan', [['Quinn Bell', 'friday-harbor-house', 'no', 'No tree nuts'],
      ['Jordan Bell', 'own', 'own']], '28 Example Lane', 'Meredith'),
    sample('e', 'Morgan & Kelly', [['Morgan Hill'], ['Kelly Hill']], '54 Sample Way', 'Jackie'),
    sample('f', 'Casey Reed', [['Casey Reed']], '', 'Meredith', 'Confirm the mailing address and who is included.')
  ];

  // Guest screens never receive private planner fields, even after editing.
  function publicReply({ id, label, version, updatedAt, guests }) {
    return { id, label, version, updatedAt,
      guests: guests.map(({id, name, friday, saturday, dietary}) =>
        ({id, name, friday, saturday, dietary})) };
  }

  function invitation(code) {
    const key = normalizeCode(code);
    const row = households.find(h => h.status === 'active' && codes.get(h.id) === key);
    if (!row) fail('invitation');
    return row;
  }

  function current(id, version) {
    const row = households.find(h => h.id === id);
    if (!row || row.version !== version) fail('conflict');
    return row;
  }

  function required(value, max) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail('invalid');
    return value.trim();
  }

  function manage(input) {
    if (!input || !Array.isArray(input.guests) || !input.guests.length || input.guests.length > 30) fail('invalid');
    const row = input.id == null ? null : current(input.id, input.version);
    if (!row && input.version != null) fail('invalid');
    const status = input.status ?? row?.status ?? 'active';
    if (!['active', 'review', 'archived'].includes(status)) fail('invalid');
    const label = required(input.label, 250);
    if (households.some(h => h !== row && h.label.toLowerCase() === label.toLowerCase())) fail('duplicate');

    const id = row?.id || 'sample-' + households.length;
    const remaining = new Map((row?.guests || []).map(g => [g.id, g]));
    const names = new Set();
    let next = remaining.size;
    const guests = input.guests.map(g => {
      const name = required(g?.name, 200);
      const old = remaining.get(g.id);
      if (g.id != null && !remaining.delete(g.id)) fail('conflict');
      if (names.has(name.toLowerCase())) fail('duplicate');
      names.add(name.toLowerCase());
      const guest = old ? { ...old } : {
        id: id + '-' + next++, friday: '', saturday: '', dietary: ''
      };
      guest.name = name;
      for (const [field, limit] of Object.entries(metadata)) {
        const value = g[field] ?? old?.[field] ?? '';
        if (typeof value !== 'string' || value.trim().length > limit) fail('invalid');
        guest[field] = value.trim();
      }
      return guest;
    });
    if (remaining.size) fail('conflict');

    if (status !== 'active') codes.delete(id);
    const household = {
      id, label, status, guests, version: row ? row.version + 1 : 0, codeIssued: codes.has(id),
      updatedAt: row?.updatedAt || null,
      reviewNote: status === 'review' ? row?.reviewNote || 'Check this household before inviting.' : ''
    };
    if (row) Object.assign(row, household);
    else households.push(household);
    return clone(household);
  }

  function issue(id, version) {
    const row = current(id, version);
    if (row.status !== 'active') fail('invalid');
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code;
    do {
      const bytes = window.crypto.getRandomValues(new Uint8Array(16));
      code = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('');
    } while ([...codes.values()].includes(code));
    codes.set(id, code);
    row.codeIssued = true;
    row.version++;
    return { household: clone(row), code: code.match(/.{4}/g).join('-') };
  }

  function save(code, version, replies) {
    const row = invitation(code);
    if (!Array.isArray(replies)) fail('invalid');
    if (replies.length !== row.guests.length) fail('conflict');
    const answers = row.guests.map(g => {
      const reply = replies.find(r => r?.id === g.id);
      if (!reply) fail('conflict');
      const { friday, saturday, dietary } = reply;
      if (!options.includes(friday) || !options.includes(saturday) ||
          typeof dietary !== 'string' || dietary.length > 500) fail('invalid');
      return { ...g, friday, saturday,
        dietary: friday === 'no' && saturday === 'no' ? '' : dietary.trim() };
    });
    if (JSON.stringify(answers) === JSON.stringify(row.guests)) return publicReply(row);
    if (row.version !== version) fail('conflict');
    row.guests = answers;
    row.version++;
    row.updatedAt = new Date().toISOString();
    return publicReply(row);
  }

  window.rsvpClient = {
    demo: true, demoCode,
    async list() { return clone(households); },
    async lookup(code) { return publicReply(invitation(code)); },
    async save(code, version, guests) { return save(code, version, guests); },
    async manage(input) { return manage(input); },
    async issue(id, version) { return issue(id, version); }
  };
})();
