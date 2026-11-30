import { access, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const required = ['README.md', 'ARCHITECTURE.md', 'ROADMAP.md', 'STATUS.md', 'COMPATIBILITY.md', 'TESTING.md', 'DECISIONS.md'];
const requiredSections = {
  'STATUS.md': ['Qué funciona', 'Pruebas ejecutadas', 'Problemas conocidos', 'Siguiente paso concreto'],
  'COMPATIBILITY.md': ['Implementado', 'Parcial', 'Pendiente'],
  'TESTING.md': ['Unitarias', 'CDP', 'Comparación visual'],
};
for (const file of required) await access(new URL(`../${file}`, import.meta.url));
for (const [file, sections] of Object.entries(requiredSections)) {
  const content = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
  for (const section of sections) assert.ok(content.includes(section), `${file} debe contener ${section}`);
}
const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
assert.match(readme, /npm run dev/);
assert.match(readme, /target\.html/);
console.log('Documentación de continuidad: completa.');
