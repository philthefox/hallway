/** Validates a layout file and prints its plan. Usage: tsx check.ts <layout.json> */
import { readFileSync } from 'node:fs';
import { compileFloor, renderAscii, validateLayout, type Layout } from '@vo/shared';

const layout = JSON.parse(readFileSync(process.argv[2], 'utf8')) as Layout;
const errors = validateLayout(layout);
console.log(renderAscii(layout));
const f = compileFloor(layout);
const count = (kind: string) => layout.areas.filter(a => a.kind === kind).length;
console.log(`\n${layout.width} by ${layout.height} tiles, ${layout.areas.length} areas (${count('room')} rooms, ${count('desk')} desks), ${f.objects.length} objects, ${f.seats.size} seats, ${f.spawnTiles.length} spawn tiles`);
if (errors.length) {
  console.error('\n' + errors.map(e => `error: ${e}`).join('\n'));
  process.exit(1);
}
console.log('ok: every area and every desk seat is reachable from the spawn');
