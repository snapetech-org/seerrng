import {
  createSafeHttpUrl,
  stringifySafeHttpUrl,
} from '@server/utils/security';
import axios from 'axios';
import path from 'node:path';

// Retrom's GameService uses binary gRPC-Web. Decode only the fields needed by
// the read-only shelf. The specification is in Retrom's retrom/services/game-service.proto.
function readFields(buffer: Buffer) {
  let offset = 0;
  function varint() {
    let value = 0n;
    for (let shift = 0n; shift < 70n && offset < buffer.length; shift += 7n) {
      const byte = buffer[offset++];
      value |= BigInt(byte & 0x7f) << shift;
      if (byte < 0x80) return value;
    }
    throw new Error('Invalid Retrom protobuf integer.');
  }

  const result = new Map<number, (bigint | Buffer)[]>();
  while (offset < buffer.length) {
    const tag = Number(varint());
    const field = tag >>> 3;
    const wire = tag & 7;
    if (!field) throw new Error('Invalid Retrom protobuf tag.');
    let value: Buffer | bigint;
    if (wire === 0) value = varint();
    else {
      const length =
        wire === 2 ? Number(varint()) : wire === 1 ? 8 : wire === 5 ? 4 : -1;
      if (
        !Number.isSafeInteger(length) ||
        length < 0 ||
        length > buffer.length - offset
      )
        throw new Error('Invalid Retrom protobuf field.');
      value = buffer.subarray(offset, offset + length);
      offset += length;
    }
    const values = result.get(field) ?? [];
    values.push(value);
    result.set(field, values);
  }
  return result;
}

export async function listRetromGames(base: string, token?: string) {
  const url = await createSafeHttpUrl(`${base}/retrom.GameService/GetGames`, {
    allowPrivateAddresses: true,
  });
  if (!url) throw new Error('Invalid Retrom address.');
  // Five-byte gRPC-Web frame followed by with_metadata=true.
  const body = Buffer.from([0, 0, 0, 0, 2, 0x18, 1]);
  const response = await axios.post<ArrayBuffer>(
    stringifySafeHttpUrl(url),
    body,
    {
      headers: {
        'Content-Type': 'application/grpc-web+proto',
        'X-Grpc-Web': '1',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      responseType: 'arraybuffer',
      timeout: 12_000,
      maxRedirects: 0,
      maxContentLength: 8 * 1024 * 1024,
    }
  );
  const data = Buffer.from(response.data);
  let offset = 0;
  let payload: Buffer | undefined;
  let status: string | undefined;
  while (offset + 5 <= data.length) {
    const flag = data[offset];
    const length = data.readUInt32BE(offset + 1);
    offset += 5;
    if (length > data.length - offset)
      throw new Error('Invalid Retrom gRPC-Web frame.');
    const frame = data.subarray(offset, offset + length);
    if (flag === 0 && !payload) payload = frame;
    else if (flag === 0x80)
      status = /^grpc-status:\s*(\d+)/im.exec(frame.toString())?.[1];
    else throw new Error('Unsupported Retrom gRPC-Web frame.');
    offset += length;
  }
  if (offset !== data.length || !payload || status !== '0')
    throw new Error('Retrom could not list games.');

  const fields = readFields(payload);
  const metadata = new Map<bigint, string>();
  for (const entry of fields.get(2) ?? []) {
    if (!Buffer.isBuffer(entry)) continue;
    const row = readFields(entry);
    const id = row.get(1)?.[0];
    const name = row.get(2)?.[0];
    if (typeof id === 'bigint' && Buffer.isBuffer(name))
      metadata.set(id, name.toString());
  }
  return (fields.get(1) ?? []).flatMap((entry) => {
    if (!Buffer.isBuffer(entry)) return [];
    const game = readFields(entry);
    const id = game.get(1)?.[0];
    const file = game.get(3)?.[0];
    if (typeof id !== 'bigint' || id <= 0 || game.get(8)?.[0] === 1n) return [];
    return [
      {
        id: String(id),
        title:
          metadata.get(id) ||
          (Buffer.isBuffer(file)
            ? path.parse(file.toString().replace(/\\/g, '/')).name
            : `Game ${id}`),
      },
    ];
  });
}
