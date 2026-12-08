// Compactação sem perda de documentos: gzip se houver redução real.
// Documentos PDF, DOCX, XLSX e imagens já comprimidas podem não encolher.
export const CLIENT_DOCUMENT_MAX_BYTES = 12 * 1024 * 1024;
export const CLIENT_DOCUMENT_AUTO_COMPRESS_BYTES = 2 * 1024 * 1024;
const BASE64_CHUNK = 32 * 1024;

function toBase64(bytes) {
  let result = '';
  for (let offset=0; offset<bytes.length; offset+=BASE64_CHUNK) {
    const chunk=bytes.subarray(offset,offset+BASE64_CHUNK);
    result += String.fromCharCode(...chunk);
  }
  return btoa(result);
}
export function clientFileSize(bytes) {
  const number=Number(bytes)||0;
  return number < 1024*1024
    ? (number/1024).toLocaleString('pt-BR',{maximumFractionDigits:0})+' KB'
    : (number/(1024*1024)).toLocaleString('pt-BR',{maximumFractionDigits:2})+' MB';
}
export async function prepareClientDocument(file, {onProgress=()=>{}}={}) {
  if (!file || !Number.isFinite(file.size) || file.size<=0 || file.size>CLIENT_DOCUMENT_MAX_BYTES) {
    throw Error('Selecione um documento válido de até 12 MB.');
  }
  if (typeof file.name!=='string'||!file.name.trim()) throw Error('Arquivo sem nome.');
  let payload=file;
  let encoding='raw';
  onProgress('Preparando '+file.name+' ('+clientFileSize(file.size)+')…');
  if (file.size>=CLIENT_DOCUMENT_AUTO_COMPRESS_BYTES && typeof CompressionStream==='function') {
    onProgress('Tentando comprimir o arquivo sem alterar seu conteúdo…');
    try {
      const compressed=await new Response(file.stream().pipeThrough(new CompressionStream('gzip'))).blob();
      if (compressed.size>0 && compressed.size+1024 < file.size) {
        payload=compressed;
        encoding='gzip';
      }
    } catch {
      // O envio normal permanece disponível quando a API de compressão não funciona.
    }
  }
  const bytes=new Uint8Array(await payload.arrayBuffer());
  const size=bytes.length;
  if (!size || size>CLIENT_DOCUMENT_MAX_BYTES) throw Error('O documento ultrapassa 12 MB.');
  const fileData={name:file.name,base64:toBase64(bytes)};
  if (encoding==='gzip') {
    fileData.encoding='gzip';
    fileData.originalSize=file.size;
  }
  const notice=encoding==='gzip'
    ? 'Arquivo compactado de '+clientFileSize(file.size)+' para '+clientFileSize(size)+' sem perda de informações.'
    : file.size>=CLIENT_DOCUMENT_AUTO_COMPRESS_BYTES
      ? 'Arquivo preparado sem redução útil: este formato já pode estar compactado. Envio original preservado.'
      : 'Documento preparado para envio.';
  onProgress(notice);
  return {file:fileData,notice,originalBytes:file.size,transferredBytes:size,compressed:encoding==='gzip'};
}
