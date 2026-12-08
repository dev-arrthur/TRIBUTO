import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { decodeClientDocument, CLIENT_DOCUMENT_MAX_BYTES, CLIENT_DOCUMENT_BODY_LIMIT } from '../src/clients/document-upload.mjs';
import { prepareClientDocument } from '../web/client-document-compression.js';

function namedBlob(data,name='arquivo.pdf'){
  const file=new Blob([data],{type:'application/pdf'});
  Object.defineProperty(file,'name',{value:name});
  return file;
}

test('arquivo >= 2MB é comprimido quando há ganho e recuperado byte a byte no servidor',async()=>{
  const original=Buffer.from('%PDF-1.7\n'+'0'.repeat(2_300_000));
  const prepared=await prepareClientDocument(namedBlob(original));
  assert.equal(prepared.originalBytes,original.length);
  if(typeof CompressionStream==='function'){
    assert.equal(prepared.file.encoding,'gzip');
    assert.ok(prepared.transferredBytes<prepared.originalBytes);
  }
  const decoded=decodeClientDocument(prepared.file);
  assert.deepEqual(decoded.data,original);
  assert.equal(decoded.mime,'application/pdf');
});

test('arquivo não compressível mantém bytes originais, sem quebrar o envio',async()=>{
  const original=Buffer.concat([Buffer.from('%PDF-'),Buffer.from(Array.from({length:2_300_000},(_,i)=>i%251))]);
  const encoded=await prepareClientDocument(namedBlob(original));
  assert.deepEqual(decodeClientDocument(encoded.file).data,original);
});
test('limite de 12 MB protege upload e permite overhead JSON/base64',async()=>{
  await assert.rejects(prepareClientDocument(namedBlob(Buffer.alloc(CLIENT_DOCUMENT_MAX_BYTES+1))),/12 MB/);
  assert.ok(CLIENT_DOCUMENT_BODY_LIMIT > Math.ceil(CLIENT_DOCUMENT_MAX_BYTES/3)*4);
});
test('payload gzip falso ou expandido acima de 12MB não é aceito',()=>{
  const valid=Buffer.from('%PDF-'+('0'.repeat(2_200_000)));
  const base64=gzipSync(valid).toString('base64');
  assert.throws(()=>decodeClientDocument({name:'doc.pdf',base64,encoding:'gzip',originalSize:valid.length+1}),{code:'DOCUMENT_UPLOAD_INVALID'});
  const tooLarge=gzipSync(Buffer.from('%PDF-'+('x'.repeat(CLIENT_DOCUMENT_MAX_BYTES+64))));
  assert.throws(()=>decodeClientDocument({name:'doc.pdf',base64:tooLarge.toString('base64'),encoding:'gzip',originalSize:CLIENT_DOCUMENT_MAX_BYTES}),{code:'DOCUMENT_UPLOAD_INVALID'});
});
test('arquivo rejeitado quando extensão e conteúdo divergem',()=>{
  assert.throws(()=>decodeClientDocument({name:'falso.docx',base64:Buffer.from('%PDF-1.7').toString('base64')}),{code:'DOCUMENT_UPLOAD_TYPE'});
});
