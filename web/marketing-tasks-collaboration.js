import { appendPersonName, personOptionLabel } from './person-name.js';

const MIB = 1024 * 1024;
const FILE_LIMIT = 5;
const FILE_TYPES = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', txt: 'text/plain', csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

function fileType(file) {
  return FILE_TYPES[file.name.toLowerCase().split('.').pop()];
}

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function normalize(text) {
  return String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}

export function taskAvatar(person) {
  const name = person?.name || 'Participante indisponível';
  const words = name.trim().split(/\s+/);
  const initials = person?.name ? [words[0], ...(words.length > 1 ? words.slice(-1) : [])].map(word => Array.from(word)[0]).join('').toLocaleUpperCase('pt-BR') : '?';
  const avatar = element('span', 'mt-person-avatar', initials);
  avatar.title = name;
  avatar.setAttribute('role', 'img');
  avatar.setAttribute('aria-label', name);
  if (person?.avatarUrl) {
    const url = new URL(person.avatarUrl, location.origin);
    if (url.origin === location.origin) {
      const image = element('img');
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.addEventListener('error', () => image.remove(), { once: true });
      image.src = url.href;
      avatar.append(image);
    }
  }
  return avatar;
}

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler ' + file.name + '. Selecione o arquivo novamente.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(file);
  });
}

function formatSize(bytes) {
  return bytes < MIB ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / MIB).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' MB';
}

export function mountTaskCollaboration({ host, description, suggestions, people, availablePeople, reportError }) {
  host.innerHTML = `
    <div class="mt-mentions-selected" data-col="mentions" hidden></div>
    <fieldset class="mt-members" data-col="participantField"><legend>Responsáveis</legend>
      <div class="mt-member-chips" data-col="selected"></div>
      <input type="search" id="marketingTaskParticipants" data-col="search" aria-label="Buscar responsáveis" placeholder="Buscar pessoas para a tarefa" autocomplete="off" aria-controls="marketingTaskPeople">
      <div class="mt-member-options" id="marketingTaskPeople" data-col="members" role="group" aria-label="Pessoas disponíveis" hidden></div>
    </fieldset>
    <fieldset class="mt-files"><legend>Anexos</legend>
      <ul class="mt-file-list" data-col="files"></ul>
      <label class="mt-file-picker" data-col="picker"><span>Adicionar arquivos</span><input type="file" multiple data-col="input" aria-describedby="marketingTaskFileLimits"></label>
      <small id="marketingTaskFileLimits" data-col="limits">Até 5 anexos. Limite de 5 MB por envio.</small>
    </fieldset>`;
  const ui = Object.fromEntries([...host.querySelectorAll('[data-col]')].map(control => [control.dataset.col, control]));
  ui.input.accept = Object.keys(FILE_TYPES).map(extension => '.' + extension).join(',');
  let item = null, editable = false;
  let selected = new Set(), mentioned = new Set(), existing = [], added = [], removed = new Set();
  let active = 0, matches = [], token = null;
  const selectedPerson = id => people().find(person => person.id === id) || availablePeople().find(person => person.id === id)
    || item?.responsiblePeople?.find(person => person.id === id);
  const originalParticipants = () => new Set([item?.assigneeId, ...(item?.memberIds || [])].filter(Boolean));

  function renderChips() {
    ui.selected.replaceChildren();
    if (!selected.size) ui.selected.append(element('small', '', 'Nenhum responsável selecionado.'));
    for (const id of selected) {
      const person = selectedPerson(id);
      const name = person?.name || 'Participante indisponível';
      const chip = element('span', 'mt-member-chip');
      chip.append(taskAvatar(person), appendPersonName(element('span'), name, person?.tenureYears, undefined, person?.nameBadges));
      if (editable) {
        const remove = element('button', '', '×');
        remove.type = 'button';
        remove.setAttribute('aria-label', 'Remover responsável ' + name);
        remove.addEventListener('click', () => { selected.delete(id); ui.search.focus(); renderMembers(); });
        chip.append(remove);
      }
      ui.selected.append(chip);
    }
  }

  function renderMembers() {
    renderChips();
    ui.members.replaceChildren();
    if (ui.members.hidden || !editable) return;
    const query = normalize(ui.search.value.trim());
    const options = availablePeople().filter(person => normalize(person.name).includes(query));
    for (const person of options) {
      const option = element('button', 'mt-person-option');
      option.type = 'button';
      option.setAttribute('aria-label', personOptionLabel(person));
      option.setAttribute('aria-pressed', String(selected.has(person.id)));
      option.append(taskAvatar(person), appendPersonName(element('span'), person.name, person.tenureYears, undefined, person.nameBadges));
      option.addEventListener('click', () => {
        if (selected.has(person.id)) selected.delete(person.id);
        else {
          if (selected.size >= 31) { reportError('Selecione até 31 responsáveis.'); return; }
          selected.add(person.id);
        }
        option.setAttribute('aria-pressed', String(selected.has(person.id)));
        renderChips();
      });
      ui.members.append(option);
    }
    if (!options.length) ui.members.append(element('small', '', 'Nenhuma pessoa encontrada.'));
  }

  function mentionIds() {
    const originalText = (item?.description || '').replace(/\r\n/g, '\n');
    return [...mentioned].filter(id => {
      if (description.value === originalText && item?.mentionIds?.includes(id)) return true;
      const person = selectedPerson(id);
      if (!person) return true;
      const token = '@' + person.name;
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp('(?:^|[^\\p{L}\\p{N}_])' + escaped + '(?![\\p{L}\\p{N}_])', 'u').test(description.value);
    });
  }
  function renderMentions() {
    const ids = mentionIds();
    ui.mentions.replaceChildren();
    ui.mentions.hidden = !ids.length;
    if (!ids.length) return;
    ui.mentions.append(element('small', '', 'Pessoas mencionadas'));
    for (const id of ids) {
      const person = selectedPerson(id);
      const chip = element('span', 'mt-member-chip');
      chip.append(appendPersonName(element('span'), person?.name || 'Pessoa indisponível', person?.tenureYears, undefined, person?.nameBadges));
      if (editable) {
        const remove = element('button', '', '×');
        remove.type = 'button';
        remove.setAttribute('aria-label', 'Desvincular menção a ' + (person?.name || 'pessoa indisponível'));
        remove.addEventListener('click', () => { mentioned.delete(id); renderMentions(); description.focus(); });
        chip.append(remove);
      }
      ui.mentions.append(chip);
    }
  }

  function renderFiles() {
    ui.files.replaceChildren();
    const retained = existing.filter(file => !removed.has(file.id));
    if (!retained.length && !added.length) ui.files.append(element('li', 'mt-file-empty', 'Nenhum arquivo anexado.'));
    for (const file of [...retained, ...added]) {
      const row = element('li', 'mt-file-row');
      const name = element(file.id ? 'a' : 'span', 'mt-file-name', file.name);
      if (file.id) {
        name.href = '/v1/platform/work-items/' + encodeURIComponent(item.id) + '/attachments/' + encodeURIComponent(file.id);
        name.download = file.name;
      }
      row.append(name, element('small', '', formatSize(file.size)));
      if (editable) {
        const remove = element('button', 'mt-icon-button', '×');
        remove.type = 'button';
        remove.setAttribute('aria-label', 'Remover anexo ' + file.name);
        remove.addEventListener('click', () => {
          if (file.id) removed.add(file.id);
          else added = added.filter(other => other !== file);
          renderFiles();
          ui.input.focus();
        });
        row.append(remove);
      }
      ui.files.append(row);
    }
  }

  ui.input.addEventListener('change', () => {
    const incoming = [...ui.input.files];
    ui.input.value = '';
    const next = [...added, ...incoming];
    const retained = existing.filter(file => !removed.has(file.id));
    const bytes = next.reduce((sum, file) => sum + file.size, 0);
    let error = '';
    if (retained.length + next.length > FILE_LIMIT) error = 'Cada tarefa aceita até 5 anexos.';
    else if (incoming.some(file => !fileType(file))) error = 'Use PDF, imagens PNG/JPG/GIF/WebP, TXT, CSV, DOCX, XLSX ou PPTX.';
    else if (incoming.some(file => !file.size)) error = 'Selecione arquivos com conteúdo.';
    else if (bytes > 5 * MIB) error = 'Os arquivos deste envio devem somar até 5 MB.';
    else if (retained.reduce((sum, file) => sum + file.size, bytes) > 20 * MIB) error = 'Os anexos desta tarefa devem somar até 20 MB.';
    reportError(error);
    if (!error) { added = next; renderFiles(); }
  });
  ui.search.addEventListener('focus', () => { ui.members.hidden = false; renderMembers(); });
  ui.search.addEventListener('input', () => { ui.members.hidden = false; renderMembers(); });
  ui.search.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (ui.members.hidden) { ui.members.hidden = false; renderMembers(); }
      ui.members.querySelector('button')?.focus();
    }
  });
  ui.participantField.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !ui.members.hidden) {
      event.preventDefault();
      event.stopPropagation();
      ui.search.focus();
      ui.members.hidden = true;
    }
  });
  ui.participantField.addEventListener('focusout', event => {
    if (!ui.participantField.contains(event.relatedTarget)) ui.members.hidden = true;
  });

  function hideSuggestions() {
    token = null;
    suggestions.hidden = true;
    description.removeAttribute('aria-activedescendant');
  }
  function highlight(index) {
    active = index;
    Array.from(suggestions.children).forEach((option, i) => option.setAttribute('aria-selected', String(i === active)));
    if (matches[active]) description.setAttribute('aria-activedescendant', suggestions.children[active].id);
    else description.removeAttribute('aria-activedescendant');
  }
  function choose(person) {
    if (!token || !editable) return;
    const currentMentions = mentionIds();
    if (!currentMentions.includes(person.id) && currentMentions.length >= 30) { reportError('Mencione até 30 pessoas por tarefa.'); return; }
    const label = '@' + person.name + ' ';
    if (description.value.length - (token.end - token.start) + label.length > description.maxLength) {
      reportError('A menção excede o limite da descrição.'); return;
    }
    description.setRangeText(label, token.start, token.end, 'end');
    mentioned.add(person.id);
    renderMentions();
    hideSuggestions();
    description.focus();
  }
  function refreshSuggestions() {
    const caret = description.selectionStart;
    const before = description.value.slice(0, caret);
    const match = /(?:^|[\s([{"',;:!?])(@[\p{L}\p{M}\p{N}_’'. -]{0,65})$/u.exec(before);
    if (!editable || !match || description.selectionEnd !== caret) return hideSuggestions();
    const start = caret - match[1].length;
    const query = normalize(match[1].slice(1));
    matches = availablePeople().filter(person => normalize(person.name).includes(query)).slice(0, 8);
    const suffix = description.value.slice(caret).match(/^[\p{L}\p{M}\p{N}_’'-]*/u)[0];
    token = { start, end: caret + suffix.length };
    suggestions.hidden = false;
    suggestions.replaceChildren();
    for (const [i, person] of matches.entries()) {
      const option = element('div', 'mt-person-option');
      option.id = 'marketingMentionOption' + i;
      option.setAttribute('role', 'option');
      option.append(taskAvatar(person), appendPersonName(element('span'), person.name, person.tenureYears, undefined, person.nameBadges));
      option.addEventListener('pointerdown', event => event.preventDefault());
      option.addEventListener('click', () => choose(person));
      suggestions.append(option);
    }
    if (!matches.length) suggestions.append(element('small', '', 'Nenhuma pessoa encontrada.'));
    highlight(0);
  }
  description.addEventListener('input', () => { renderMentions(); refreshSuggestions(); });
  description.addEventListener('click', refreshSuggestions);
  description.addEventListener('blur', hideSuggestions);
  description.addEventListener('keydown', event => {
    if (suggestions.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hideSuggestions(); }
    if (!matches.length) return;
    if (event.key === 'Enter') { event.preventDefault(); choose(matches[active]); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      highlight((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
      suggestions.children[active]?.scrollIntoView({ block: 'nearest' });
    }
  });
  description.addEventListener('keyup', event => {
    if (['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) refreshSuggestions();
  });

  function participantChanges() {
    const original = originalParticipants();
    if (selected.size === original.size && [...selected].every(id => original.has(id))) return {};
    const assigneeId = selected.has(item?.assigneeId) ? item.assigneeId : [...selected][0] ?? null;
    const memberIds = [...selected].filter(id => id !== assigneeId);
    const changes = {};
    if (assigneeId !== (item?.assigneeId ?? null)) changes.assigneeId = assigneeId;
    const previousMembers = new Set(item?.memberIds || []);
    if (memberIds.length !== previousMembers.size || memberIds.some(id => !previousMembers.has(id))) changes.memberIds = memberIds;
    return changes;
  }

  return {
    reset(current, allowEdit) {
      item = current; editable = allowEdit;
      selected = originalParticipants();
      mentioned = new Set(item?.mentionIds || []);
      existing = item?.attachments || []; added = []; removed = new Set();
      ui.search.value = ui.input.value = '';
      ui.search.hidden = ui.picker.hidden = ui.limits.hidden = !editable;
      ui.members.hidden = true;
      hideSuggestions();
      renderMentions();
      renderMembers();
      renderFiles();
    },
    refreshPeople(loading = false) {
      ui.search.disabled = !editable || loading;
      if (ui.search.disabled) ui.members.hidden = true;
      hideSuggestions();
      renderMembers();
    },
    invalidPeople(companyChanged) {
      const eligible = new Set(availablePeople().map(person => person.id));
      const promoted = participantChanges().assigneeId;
      for (const [ids, original, type, control] of [[selected, originalParticipants(), 'participante', 'marketingTaskParticipants'], [mentionIds(), new Set(item?.mentionIds), 'pessoa mencionada', 'description']]) {
        for (const id of ids) {
          if (!eligible.has(id) && (companyChanged || !original.has(id) || (ids === selected && id === promoted))) {
            return [control, (selectedPerson(id)?.name || 'Uma pessoa selecionada') + ' está sem acesso a esta tarefa. Remova essa pessoa como ' + type + ' ou altere a empresa.'];
          }
        }
      }
      return '';
    },
    async changes() {
      const changes = participantChanges();
      const originalMentions = new Set(item?.mentionIds || []);
      const ids = mentionIds();
      if (ids.length !== originalMentions.size || ids.some(id => !originalMentions.has(id))) changes.mentionIds = ids;
      if (removed.size) changes.removeAttachmentIds = [...removed];
      if (added.length) changes.attachments = await Promise.all(added.map(async file => ({
        name: file.name, mimeType: fileType(file), base64: await readBase64(file)
      })));
      return changes;
    }
  };
}
