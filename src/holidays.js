// Portugal's national public holidays, worked out on this PC (no account or
// network needed). Easter-based ones move each year.

// Easter Sunday (Gregorian calendar; Meeus/Jones/Butcher algorithm).
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day);
}

function ofYear(y) {
  const e = easter(y);
  const fromEaster = (n) => new Date(y, e.getMonth(), e.getDate() + n);
  return [
    [new Date(y, 0, 1), 'Ano Novo'],
    [fromEaster(-2), 'Sexta-feira Santa'],
    [e, 'Páscoa'],
    [new Date(y, 3, 25), 'Dia da Liberdade'],
    [new Date(y, 4, 1), 'Dia do Trabalhador'],
    [fromEaster(60), 'Corpo de Deus'],
    [new Date(y, 5, 10), 'Dia de Portugal'],
    [new Date(y, 7, 15), 'Assunção de Nossa Senhora'],
    [new Date(y, 9, 5), 'Implantação da República'],
    [new Date(y, 10, 1), 'Dia de Todos os Santos'],
    [new Date(y, 11, 1), 'Restauração da Independência'],
    [new Date(y, 11, 8), 'Imaculada Conceição'],
    [new Date(y, 11, 25), 'Natal'],
  ];
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Holiday events between two Dates (all-day, end exclusive).
function between(from, to) {
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const out = [];
  for (let y = from.getFullYear(); y <= to.getFullYear(); y++) {
    for (const [d, title] of ofYear(y)) {
      if (d < start || d >= to) continue;
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
      out.push({ id: `hol-${iso(d)}`, source: 'holiday', title, allDay: true, start: `${iso(d)}T00:00:00`, end: `${iso(next)}T00:00:00` });
    }
  }
  return out;
}

module.exports = { between, easter };
