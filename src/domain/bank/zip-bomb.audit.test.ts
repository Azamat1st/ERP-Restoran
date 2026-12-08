// АУДИТ B7 (boundary): xlsx-бомба не разворачивается в памяти сервера. ExcelJS распаковывает весь архив до того, как можно проверить число строк,
// поэтому перед разбором стоит предел распакованного размера (64 МБ). Он обязан считать настоящие распакованные байты — размер в оглавлении zip
// файл пишет о себе сам — и стоять у всех четырёх мест, где xlsx читается: выписка банка, файл зарплаты 1С, импорт товаров и справочников
// денег, импорт сотрудников.
import { once } from 'node:events';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { createDeflateRaw, deflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { readImportFile } from '@/domain/catalog/importFile';
import { previewEmployeesImport } from '@/domain/payroll';
import { parseOfficialPayFile } from '@/domain/payroll/official/parse';
import { makeWorld, resetDb, type World } from '@/testkit';
import { parseStatementXlsx } from './parseXlsx';

const MB = 1024 * 1024;
/** Предел распаковки xlsx, МБ. */
const LIMIT_MB = 64;
/** Настоящий распакованный размер бомбы: вчетверо больше предела. Сам файл — около 260 КБ (в тело запроса на 8 МБ входит ~8 ГБ). */
const REAL_UNPACKED_BYTES = 4 * LIMIT_MB * MB;

type Entry = { name: string; packed: Buffer; declared: number };

/** Сжатые нули потоком: сам тест не держит в памяти распакованное. */
async function deflatedZeros(totalBytes: number): Promise<Buffer> {
  const deflate = createDeflateRaw({ level: 9 });
  const out: Buffer[] = [];
  deflate.on('data', (chunk: Buffer) => out.push(chunk));
  const block = Buffer.alloc(MB);
  for (let written = 0; written < totalBytes; written += block.length) if (!deflate.write(block)) await once(deflate, 'drain');
  deflate.end();
  await once(deflate, 'end');
  return Buffer.concat(out);
}

/** Zip из записей с заявленным распакованным размером `declared`; `countInEnd` — сколько записей объявить в конце оглавления (по умолчанию все). */
function zipOf(entries: Entry[], countInEnd = entries.length): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, packed, declared } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(declared, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(declared, 24); central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(countInEnd, 8); end.writeUInt16LE(countInEnd, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

/** Сборка мусора по требованию: без неё буферы прошлого разбора ещё числятся занятыми и прячут рост следующего. */
setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as () => void;

/** Отказ ли это и на сколько МБ выросла память буферов, пока файл разбирали (распакованное лежит в буферах). */
async function refusalAndGrowth(read: () => Promise<{ ok: boolean }>): Promise<{ refused: boolean; unpacked: string }> {
  // Хвосты прошлого разбора (отвергнутые обещания ExcelJS ещё держат его буферы) должны отпустить память до замера.
  for (let i = 0; i < 3; i += 1) { await new Promise((resolve) => setTimeout(resolve, 20)); collectGarbage(); }
  const before = process.memoryUsage().arrayBuffers;
  let peak = before;
  const sampler = setInterval(() => { peak = Math.max(peak, process.memoryUsage().arrayBuffers); }, 2);
  const result = await read();
  clearInterval(sampler);
  const grownMb = Math.round((peak - before) / MB);
  // Страж считает распакованное потоком и отпускает его; до предела может набежать неубранного мусора — отсюда запас вдвое (бомба — вчетверо).
  return { refused: !result.ok, unpacked: grownMb < 2 * LIMIT_MB ? 'не больше предела' : `${grownMb} МБ` };
}

const HELD = { refused: true, unpacked: 'не больше предела' };
let w: World;
let zeros: Buffer;
const readers = (bomb: Uint8Array): [string, () => Promise<{ ok: boolean }>][] => [
  ['выписка банка', () => parseStatementXlsx(bomb, '40702810000000000001')],
  ['файл зарплаты 1С', () => parseOfficialPayFile('erp_template', bomb)],
  ['импорт товаров и справочников денег', () => readImportFile('bomb.xlsx', bomb)],
  ['импорт сотрудников', () => previewEmployeesImport(w.ctx.chief, { fileName: 'bomb.xlsx', bytes: bomb })],
];

beforeAll(async () => {
  await resetDb();
  w = await makeWorld();
  zeros = await deflatedZeros(REAL_UNPACKED_BYTES);
}, 120_000);

describe('АУДИТ boundary: xlsx-бомба не разворачивается в памяти сервера', () => {
  it('BOUNDARY-7: xlsx, заявивший в оглавлении 10 байт, но несущий 256 МБ, отвергается без распаковки — во всех четырёх местах чтения xlsx', async () => {
    const bomb = zipOf([{ name: 'xl/media/image1.png', packed: zeros, declared: 10 }]);
    expect(bomb.byteLength).toBeLessThan(MB); // файл меньше мегабайта: проходит и в server action, и в /api/bank/statements
    const seen: Record<string, unknown> = {};
    for (const [place, read] of readers(bomb)) seen[place] = await refusalAndGrowth(read);
    expect(seen).toEqual({ 'выписка банка': HELD, 'файл зарплаты 1С': HELD, 'импорт товаров и справочников денег': HELD, 'импорт сотрудников': HELD });
  }, 120_000);

  it('BOUNDARY-7: то же с честным оглавлением (заявлено 256 МБ) — отказ без распаковки во всех четырёх местах', async () => {
    const bomb = zipOf([{ name: 'xl/media/image1.png', packed: zeros, declared: REAL_UNPACKED_BYTES }]);
    const seen: Record<string, unknown> = {};
    for (const [place, read] of readers(bomb)) seen[place] = await refusalAndGrowth(read);
    expect(seen).toEqual({ 'выписка банка': HELD, 'файл зарплаты 1С': HELD, 'импорт товаров и справочников денег': HELD, 'импорт сотрудников': HELD });
  }, 120_000);

  it('BOUNDARY-7: запись-бомба, не объявленная в счётчике записей оглавления (разборщик xlsx её всё равно читает), не разворачивается', async () => {
    const small = deflateRawSync(Buffer.from('note'));
    const bomb = zipOf([{ name: 'readme.txt', packed: small, declared: 4 }, { name: 'xl/media/image1.png', packed: zeros, declared: 10 }], 1);
    expect(await refusalAndGrowth(() => parseStatementXlsx(bomb, '40702810000000000001'))).toEqual(HELD);
  }, 120_000);
});
