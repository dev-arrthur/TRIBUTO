const endpoint = '/clients/imports/s3d';
const batchSize = 25;
const labels = {created:'Novos cadastros', updated:'Atualizações', unchanged:'Sem alteração', skipped:'Ignorados'};
const counts = () => ({created:0, updated:0, unchanged:0, skipped:0});

export async function readCompanyCsv(file) {
  if (!file || !file.size || !file.name.toLowerCase().endsWith('.csv')) throw new Error('Selecione um arquivo CSV do S3D.');
  if (file.size > 5 * 1024 * 1024) throw new Error('O arquivo deve ter até 5 MB.');
  const bytes = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
  catch { text = new TextDecoder('windows-1252').decode(bytes); }
  if (text.includes('\0')) throw new Error('O arquivo contém dados binários. Exporte-o como CSV em UTF-8 ou Windows-1252.');
  return text;
}

function node(tag, cls = '', text = '') {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  el.textContent = text;
  return el;
}
function action(text, primary = false) {
  const control = node('button', 'button ' + (primary ? 'button-primary' : 'button-quiet'), text);
  control.type = 'button'; return control;
}

export function advanceImport(previous, response) {
  if (!Number.isSafeInteger(response.total) || response.total !== previous.total || response.offset !== previous.offset ||
      !Number.isSafeInteger(response.processed) || response.processed <= 0 || response.offset + response.processed > response.total ||
      (response.nextOffset !== null && response.nextOffset !== response.offset + response.processed) ||
      (response.nextOffset === null && response.offset + response.processed !== response.total)) {
    throw new Error('A Central devolveu uma posição de importação inesperada. Atualize a prévia antes de continuar.');
  }
  const result = { ...previous, offset: response.nextOffset ?? response.total, issues: [...previous.issues, ...(response.issues || [])] };
  for (const key of Object.keys(labels)) result[key] = (previous[key] || 0) + Number(response[key] || 0);
  return result;
}

function drawReport(host, report, summary) {
  host.replaceChildren();
  const title = node('h3','',summary);
  const figures = node('dl','company-import-figures');
  for (const [key, label] of Object.entries(labels)) {
    const stat = node('div'); stat.append(node('dt','',label),node('dd','',String(report[key] || 0))); figures.append(stat);
  }
  host.append(title, figures);
  if (report.issues?.length) {
    const details = node('details','company-import-issues');
    details.append(node('summary','',report.issues.length + (report.issues.length === 1 ? ' ocorrência' : ' ocorrências')));
    const list = node('ul');
    for (const issue of report.issues) list.append(node('li','', (issue.row ? 'Linha ' + issue.row + ' · ' : '') + (issue.message || issue.code || 'Confira o registro.')));
    details.append(list); host.append(details);
  }
}

export function mountCompanyImport({host, trigger, request, allowed, onSaved, onError}) {
  const dialog = node('dialog','form-dialog company-import-dialog');
  dialog.setAttribute('aria-label','Importar empresas do S3D');
  const head = node('header','dialog-header');
  const heading = node('div');
  heading.append(node('h2','','Importar empresas do S3D'), node('p','','Selecione o CSV exportado pelo S3D para conferir as empresas antes de importar.'));
  const close = action('Fechar'); head.append(heading,close);
  const label = node('label','company-import-file','Arquivo CSV · até 5 MB');
  const file = node('input'); file.type = 'file'; file.accept = '.csv,text/csv';
  label.append(file);
  const status = node('p','client-wizard-note'); status.setAttribute('role','status');
  const report = node('section','company-import-report');
  const error = node('p','form-message'); error.setAttribute('role','alert');
  const bar = node('div','dialog-actions');
  const preview = action('Conferir arquivo');
  const apply = action('Confirmar importação',true);
  let text = '', projection, progress, busy = false, serial = 0;
  bar.append(preview,apply); dialog.append(head,label,status,report,error,bar); host.append(dialog);

  function controls() {
    close.disabled = file.disabled = preview.disabled = apply.disabled = busy;
    preview.hidden = !file.files.length || !!projection;
    apply.hidden = !projection || !projection.total || progress.offset >= progress.total;
    apply.textContent = progress?.offset ? 'Continuar importação' : 'Confirmar importação';
  }
  function reset() {
    projection = progress = undefined; text = ''; error.textContent = status.textContent = ''; report.replaceChildren(); controls();
  }
  function clear() { serial++; busy = false; file.value = ''; reset(); dialog.close(); }
  function issue(err) { if (err.status === 401) onError(err); else error.textContent = err.message || 'Não foi possível concluir a operação.'; }
  trigger.addEventListener('click', () => {
    if (!allowed() || dialog.open) return;
    file.value = ''; reset(); dialog.showModal(); file.focus();
  });
  close.onclick = clear;
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); else clear(); });
  file.addEventListener('change', () => { serial++; reset(); if (file.files.length) void inspect(); });
  preview.onclick = () => void inspect();

  async function inspect() {
    if (!allowed() || busy) return;
    const current = ++serial;
    busy = true; error.textContent = ''; status.textContent = 'Conferindo o arquivo…'; controls();
    try {
      const selected = file.files[0];
      const csv = await readCompanyCsv(selected);
      if (current !== serial) return;
      const result = await request(endpoint, {method:'POST', body:{csv, mode:'preview'}});
      if (current !== serial || !dialog.open) return;
      if (!Number.isSafeInteger(result.total) || result.total < 0) throw new Error('A prévia veio sem a quantidade de registros.');
      projection = result; text = csv;
      progress = {total:result.total,offset:0,...counts(),issues:[]};
      const groups = Array.isArray(result.groups) ? result.groups.length : result.groups;
      status.textContent = [selected.name, result.total + ' registros', Number.isInteger(groups) ? groups + ' grupos' : '', Number.isInteger(result.columns) ? result.columns + ' colunas' : ''].filter(Boolean).join(' · ');
      drawReport(report,result,'Prévia');
      apply.focus();
    } catch (err) { if (current === serial) { status.textContent = ''; issue(err); } }
    finally { if (current === serial) { busy = false; controls(); } }
  }

  apply.onclick = async () => {
    if (busy || !allowed() || !projection || progress.offset >= progress.total) return;
    const current = ++serial;
    busy = true; error.textContent = ''; controls();
    try {
      while (progress.offset < progress.total) {
        status.textContent = 'Importando empresas · ' + progress.offset + ' de ' + progress.total + ' registros processados.';
        const result = await request(endpoint, {method:'POST', body:{csv:text, mode:'apply', offset:progress.offset, limit:batchSize}});
        if (current !== serial || !dialog.open) return;
        progress = advanceImport(progress, result);
      }
      text = '';
      status.textContent = 'Importação concluída · ' + progress.total + ' registros processados.';
      drawReport(report, progress, 'Resultado da importação');
      onSaved();
    } catch (err) {
      if (current !== serial) return;
      status.textContent = 'Importação interrompida · ' + progress.offset + ' de ' + progress.total + ' registros confirmados.';
      drawReport(report, progress, 'Resultado até agora');
      if (progress.offset) onSaved();
      issue(err);
    } finally { if (current === serial) { busy = false; controls(); } }
  };
  return { close:clear };
}

export function mountCompanySource(target, id, request) {
  const detail = node('details','surface company-import-source');
  detail.append(node('summary','','Dados de origem do S3D'));
  const body = node('div');
  detail.append(body); target.append(detail);
  let loading = false, loaded = false;
  async function load() {
    if (!detail.open || loaded || loading) return;
    loading = true; body.replaceChildren(node('p','', 'Carregando dados de origem…'));
    try {
      const {fields} = await request('/clients/' + encodeURIComponent(id) + '/source/s3d');
      if (!detail.isConnected) return;
      const entries = Object.entries(fields || {});
      if (entries.length) {
        const list = node('dl','client-wizard-record');
        for (const [name, value] of entries) {
          const row = node('div');
          row.append(node('dt','',name),node('dd','',String(value ?? '').trim() || '—')); list.append(row);
        }
        body.replaceChildren(list);
      } else body.replaceChildren(node('p','','Sem dados de importação para este cadastro.'));
      loaded = true;
    } catch (err) {
      if (!detail.isConnected) return;
      if (err.status === 404) { body.replaceChildren(node('p','','Sem dados de importação para este cadastro.')); loaded = true; }
      else {
        const retry = action('Tentar novamente'); retry.onclick = () => void load();
        body.replaceChildren(node('p','form-message',err.message),retry);
      }
    } finally { loading = false; }
  }
  detail.addEventListener('toggle', () => void load());
}
