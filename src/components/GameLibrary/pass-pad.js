// This module also runs in the ROMarrNG single-file UI.
export function turnFor(n, count) {
  const round = Math.floor(n / count);
  return (round + (n % count)) % count;
}
export function standings(players, scores, low) {
  return players
    .map((p, i) => {
      const turns = scores.filter((_, n) => turnFor(n, players.length) === i);
      const total = turns.reduce((sum, v) => sum + v + p.offset, 0);
      return {
        name: p.name,
        turns: turns.length,
        total,
        best: turns.length
          ? low
            ? Math.min(...turns)
            : Math.max(...turns)
          : null,
      };
    })
    .sort(
      (a, b) =>
        b.turns - a.turns || (low ? a.total - b.total : b.total - a.total)
    );
}
export function mountPad(root, title = '', revision = '') {
  const storage = 'pass-pad/v1/' + JSON.stringify([title, revision]);
  let game;
  const element = (tag, text = '', parent = root) => {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  };
  function button(label, fn, parent = root) {
    const b = element('button', label, parent);
    b.className = 'btn ghost';
    b.type = 'button';
    b.onclick = fn;
    return b;
  }
  function field(parent, label, value, type = 'text') {
    const row = element('label', label + ' ', parent);
    const f = element('input', '', row);
    f.type = type;
    f.value = String(value);
    f.required = true;
    f.maxLength = 80;
    return f;
  }
  function valid(g) {
    return (
      typeof g?.title === 'string' &&
      g.title.length <= 120 &&
      typeof g.low === 'boolean' &&
      Number.isInteger(g.rounds) &&
      g.rounds >= 1 &&
      g.rounds <= 30 &&
      Array.isArray(g.players) &&
      g.players.length >= 2 &&
      g.players.length <= 12 &&
      g.players.every(
        (p) =>
          typeof p.name === 'string' &&
          p.name.trim() &&
          p.name.length <= 80 &&
          Number.isSafeInteger(p.offset) &&
          Math.abs(p.offset) <= 1000000
      ) &&
      Array.isArray(g.scores) &&
      g.scores.length <= g.players.length * g.rounds &&
      g.scores.every((v) => Number.isSafeInteger(v) && Math.abs(v) <= 1e10)
    );
  }
  try {
    const prior = JSON.parse(sessionStorage.getItem(storage));
    if (valid(prior)) game = prior;
  } catch {}
  function save() {
    draw();
    try {
      if (game) sessionStorage.setItem(storage, JSON.stringify(game));
      else sessionStorage.removeItem(storage);
    } catch {
      element('p', 'Could not save this scoreboard. Keep it open.');
    }
  }
  function setup() {
    element(
      'p',
      'Two to twelve players. Starting player rotates each round. Handicaps add to each score. This tab keeps your scoreboard.'
    );
    const form = element('form');
    const name = field(form, 'Game or challenge', title);
    name.maxLength = 120;
    const rounds = field(form, 'Rounds', 3, 'number');
    rounds.min = '1';
    rounds.max = '30';
    const low = field(form, 'Lowest total wins', 0, 'checkbox');
    low.required = false;
    const list = element('div', '', form);
    const players = [];
    function add() {
      if (players.length >= 12) return;
      const row = element('p', '', list);
      const player = field(row, 'Name', 'Player ' + (players.length + 1));
      const offset = field(row, 'Handicap', 0, 'number');
      offset.min = '-1000000';
      offset.max = '1000000';
      players.push({ player, offset, row });
    }
    add();
    add();
    button('Add player', add, form);
    button(
      'Remove last player',
      () => {
        if (players.length > 2) players.pop().row.remove();
      },
      form
    );
    const start = element('button', 'Start tournament', form);
    start.type = 'submit';
    start.className = 'btn';
    const message = element('p', '', form);
    message.role = 'alert';
    form.onsubmit = (e) => {
      e.preventDefault();
      const next = {
        title: name.value.trim(),
        rounds: rounds.valueAsNumber,
        low: low.checked,
        players: players.map((p) => ({
          name: p.player.value.trim(),
          offset: p.offset.valueAsNumber,
        })),
        scores: [],
      };
      if (
        !next.title ||
        !valid(next) ||
        new Set(next.players.map((p) => p.name.toLowerCase())).size !==
          next.players.length
      ) {
        message.textContent =
          'Enter a game and different names for all players.';
        return;
      }
      game = next;
      save();
    };
  }
  function draw() {
    root.replaceChildren();
    if (!game) {
      setup();
      return;
    }
    const { title, players, rounds, low, scores } = game;
    const next = turnFor(scores.length, players.length);
    const done = scores.length === players.length * rounds;
    const leaders = standings(players, scores, low);
    element('h3', title + ' · ' + (low ? 'Lowest' : 'Highest') + ' total wins');
    const status = element('p');
    status.setAttribute('role', 'status');
    if (done) {
      const winners = leaders.filter((p) => p.total === leaders[0].total);
      status.textContent =
        (winners.length > 1 ? 'Tie · ' : 'Winner · ') +
        winners.map((p) => p.name).join(' and ');
    } else {
      status.textContent =
        'Round ' +
        (Math.floor(scores.length / players.length) + 1) +
        ' of ' +
        rounds +
        ' · Pass the pad to ' +
        players[next].name;
      const form = element('form');
      const score = field(form, 'Score', '', 'number');
      score.min = '-10000000000';
      score.max = '10000000000';
      const record = element('button', 'Record score', form);
      record.className = 'btn';
      record.type = 'submit';
      form.onsubmit = (e) => {
        e.preventDefault();
        if (
          !Number.isSafeInteger(score.valueAsNumber) ||
          Math.abs(score.valueAsNumber) > 1e10
        )
          return;
        game.scores.push(score.valueAsNumber);
        save();
      };
    }
    const table = element('table');
    table.className = 'tbl';
    const heading = element('tr', '', element('thead', '', table));
    for (const label of ['Player', 'Turns', 'Handicap', 'Best raw', 'Total'])
      element('th', label, heading);
    const body = element('tbody', '', table);
    for (const row of leaders) {
      const tr = element('tr', '', body);
      for (const cell of [
        row.name,
        row.turns,
        players.find((p) => p.name === row.name).offset,
        row.best ?? '—',
        row.total,
      ])
        element('td', String(cell), tr);
    }
    if (scores.length)
      button('Undo last score', () => {
        game.scores.pop();
        save();
      });
    if (done) {
      button('Rematch', () => {
        game.scores = [];
        game.players.push(game.players.shift());
        save();
      });
      const out = element('textarea');
      out.readOnly = true;
      out.setAttribute('aria-label', 'Copy self-reported results');
      out.value = JSON.stringify({
        schema: 'ng-results-v1',
        title,
        revision,
        rounds,
        low,
        players,
        scores,
      });
      out.onfocus = () => out.select();
    }
    button('New tournament', () => {
      if (window.confirm('Clear this scoreboard and set up a new game?')) {
        game = null;
        save();
      }
    });
  }
  draw();
}
