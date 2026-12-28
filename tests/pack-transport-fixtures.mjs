import { writeFile } from 'node:fs/promises';

const dir = 'public/target/media-test/';
const bytes = Buffer.alloc(257);
const sentinels = Buffer.from([0x00, 0x80, 0xff, 0xc3, 0x28, 0xe2, 0x82, 0x00, 0x7f, 0xf0, 0x9f, 0x92, 0xa9]);
sentinels.copy(bytes);
for (let i = sentinels.length; i < bytes.length; i++) bytes[i] = (i * 73 + 0x91) & 0xff;
await writeFile(dir + 'transport-binary.bin', bytes);
await writeFile(dir + 'transport-json.json', JSON.stringify({ ok: true, source: 'generated-media-fixture' }));
await writeFile(dir + 'transport-too-large.bin', Buffer.alloc(16 * 1024 * 1024 + 1, 0xa5));
console.log({ binaryBytes: bytes.length, oversizeBytes: 16 * 1024 * 1024 + 1 });
