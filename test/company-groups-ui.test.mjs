import test from 'node:test';
import assert from 'node:assert/strict';
import { companyGroups, groupsForFilter, matchesCompanyGroup, NO_COMPANY_GROUP } from '../web/company-groups.js';
import { advanceImport, readCompanyCsv } from '../web/company-import.js';

test('os filtros incluem registros antigos, vínculos secundários e clientes sem grupo', () => {
  const legacy = {groupName:'  Sul  '}, multi = {groupName:'Sudeste',groupNames:['sudeste','Sul', 'Loja, Centro']};
  assert.deepEqual(companyGroups(legacy), ['Sul']);
  assert.deepEqual(companyGroups(multi), ['Sudeste', 'Sul', 'Loja, Centro']);
  assert.deepEqual(groupsForFilter([legacy,multi,{}]), ['Loja, Centro','Sudeste','Sul']);
  assert.equal(matchesCompanyGroup(multi,'group:sul'), true);
  assert.equal(matchesCompanyGroup(legacy,'group:sudeste'), false);
  assert.equal(matchesCompanyGroup({},NO_COMPANY_GROUP), true);
  assert.equal(matchesCompanyGroup(multi,NO_COMPANY_GROUP), false);
  assert.equal(matchesCompanyGroup(legacy,''), true);
});

const file = (bytes, filename='empresas.csv') => new File([bytes], filename, {type:'text/csv'});
test('a leitura do arquivo mantém campos com aspas e separadores e identifica BOM ou Windows-1252', async () => {
  const text = 'Razão social;Grupo de Empresas\r\n"Loja; Centro";"Sul"';
  assert.equal(await readCompanyCsv(file('\ufeff' + text)), text);
  assert.equal(await readCompanyCsv(file(Buffer.from(text,'latin1'))), text);
  await assert.rejects(readCompanyCsv(file(Buffer.from([0,1,2]))), /binários/);
  await assert.rejects(readCompanyCsv(file('dados','notas.xlsx')), /CSV/);
});

test('o relatório soma somente lotes confirmados e verifica a posição de retomada', () => {
  const first = { total:27, offset:0, issues:[] };
  const next = advanceImport(first, {total:27,processed:25,offset:0,nextOffset:25,created:15,updated:8,unchanged:1,skipped:1,issues:[{row:3,message:'Confira o documento.'}]});
  const final = advanceImport(next,{total:27,processed:2,offset:25,nextOffset:null,unchanged:2});
  assert.deepEqual(final, {total:27,offset:27,issues:next.issues,created:15,updated:8,unchanged:3,skipped:1});
  for (const change of [{offset:1}, {nextOffset:10}, {nextOffset:null}, {processed:0}, {total:22}]) {
    assert.throws(() => advanceImport(first, {total:27,processed:25,offset:0,nextOffset:25,...change}));
  }
});
