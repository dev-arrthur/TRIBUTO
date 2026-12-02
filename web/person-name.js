const milestones = [
  [1, 'person-badge'],
  [5, 'buildings'],
  [8, 'diagram-3'],
  [10, 'graph-up'],
  [12, 'sun'],
  [15, 'shield-lock'],
  [18, 'moon-stars'],
  [20, 'gift'],
  [21, 'check2'],
  [22, 'people'],
  [23, 'broadcast-pin'],
  [24, 'briefcase'],
  [25, 'arrow-up-right'],
  [26, 'link-45deg'],
  [27, 'journal-text'],
  [28, 'circle-fill'],
  [29, 'grid'],
  [30, 'person-circle'],
];

function tenureLabel(years) {
  if (!Number.isInteger(years) || years < 1) return '';
  return years === 1 ? '1 ano de Maximum' : `${years} anos de Maximum`;
}

function badgeLabel(badge) {
  if (!badge.years) return badge.label;
  return badge.years === 1 ? '1 ano de casa' : `${badge.years} anos de casa`;
}

export function personOptionLabel({ name, tenureYears, nameBadges }) {
  const badges = Array.isArray(nameBadges) ? nameBadges.map(badgeLabel) : [tenureLabel(tenureYears)];
  return [name, ...badges.filter(Boolean)].join(' · ');
}

export function tenureBadge(years) {
  const title = tenureLabel(years);
  if (!title) return null;
  const [milestone, icon] = milestones.findLast(([minimum]) => minimum <= years);
  const badge = document.createElement('span');
  badge.className = 'person-tenure-badge';
  badge.dataset.milestone = String(milestone);
  badge.title = title;
  badge.setAttribute('role', 'img');
  badge.setAttribute('aria-label', title);
  const mark = document.createElement('i');
  mark.className = `bi bi-${icon}`;
  mark.setAttribute('aria-hidden', 'true');
  const number = document.createElement('span');
  number.textContent = String(years);
  number.setAttribute('aria-hidden', 'true');
  badge.append(mark, number);
  return badge;
}

export function badgeArtwork(badge, inline = false) {
  const mark = document.createElement('span');
  mark.className = inline ? 'badge-artwork name-badge' : 'badge-artwork';
  if (inline) {
    mark.title = badgeLabel(badge);
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', mark.title);
  } else {
    mark.setAttribute('aria-hidden', 'true');
  }
  const image = document.createElement('img');
  image.alt = '';
  image.width = inline ? 32 : 64;
  image.height = image.width;
  image.addEventListener('error', () => {
    if (badge.years) {
      mark.replaceChildren(tenureBadge(badge.years));
    } else {
      mark.textContent = '🎂';
    }
  }, { once: true });
  image.src = badge.imageUrl;
  mark.append(image);
  return mark;
}

export function profileTrigger(content, person) {
  if (!person?.id) return content;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'team-profile-trigger';
  const label = personOptionLabel({name: person.name, nameBadges: person.nameBadges});
  button.setAttribute('aria-label', 'Ver perfil de ' + label);
  button.append(content);
  button.addEventListener('click', event => {
    event.stopPropagation();
    location.assign('/maxhub?area=perfil&usuario=' + encodeURIComponent(person.id));
  });
  return button;
}

export function appendPersonName(label, name, years, id, nameBadges) {
  const marks = Array.isArray(nameBadges)
    ? nameBadges.map(badge => badgeArtwork(badge, true))
    : [tenureBadge(years)].filter(Boolean);
  let content = document.createTextNode(name ?? '');
  if (marks.length) {
    const text = document.createElement('span');
    text.className = 'person-name-text';
    text.append(content);
    content = document.createElement('span');
    content.className = 'person-with-tenure';
    content.append(text, ...marks);
  }
  label.append(profileTrigger(content, {name, id, nameBadges}));
  return label;
}
