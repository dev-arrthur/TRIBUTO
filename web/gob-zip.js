// ZIP method 0 stores each original byte. Volumes stay within classic ZIP limits.
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value >>> 0;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function gobZipVolume() {
  const local = [], directory = [];
  let size = 0, count = 0, directorySize = 0;
  return {
    get count() { return count; },
    get size() { return size; },
    add(path, bytes) {
      const name = new TextEncoder().encode(path);
      const header = new DataView(new ArrayBuffer(30));
      header.setUint32(0, 0x04034b50, true);
      header.setUint16(4, 20, true);
      header.setUint16(6, 0x0800, true); // UTF-8 filenames
      header.setUint16(12, 33, true);   // DOS date 1980-01-01
      header.setUint32(14, crc32(bytes), true);
      header.setUint32(18, bytes.byteLength, true);
      header.setUint32(22, bytes.byteLength, true);
      header.setUint16(26, name.byteLength, true);

      const central = new DataView(new ArrayBuffer(46));
      central.setUint32(0, 0x02014b50, true);
      central.setUint16(4, 20, true);
      new Uint8Array(central.buffer).set(new Uint8Array(header.buffer, 4), 6);
      central.setUint32(42, size, true);
      local.push(header, name, bytes);
      directory.push(central, name);
      directorySize += central.byteLength + name.byteLength;
      size += header.byteLength + name.byteLength + bytes.byteLength;
      count++;
    },
    blob() {
      const end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true);
      end.setUint16(8, count, true);
      end.setUint16(10, count, true);
      end.setUint32(12, directorySize, true);
      end.setUint32(16, size, true);
      return new Blob([...local, ...directory, end], { type: 'application/zip' });
    },
  };
}
