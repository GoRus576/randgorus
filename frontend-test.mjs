import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

const root = process.cwd();
const web = path.join(root, 'web');
const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
if (/real-randgorus-wallpaper/i.test(html)) throw new Error('legacy embedded wallpaper block found');
if (/background[^;\n]*data:image/i.test(html)) throw new Error('embedded Base64 background found');
if (html.includes('/randgorus-bg.webp')) throw new Error('removed RandGoRus background is still referenced');
const bodyCloseCount = (html.match(/<\/body>/gi) || []).length;
const htmlCloseCount = (html.match(/<\/html>/gi) || []).length;
if (bodyCloseCount !== 1 || htmlCloseCount !== 1) throw new Error(`invalid document closing tags: body=${bodyCloseCount} html=${htmlCloseCount}`);
const htmlCloseAt = html.toLowerCase().lastIndexOf('</html>');
if (html.slice(htmlCloseAt + 7).trim()) throw new Error('content found after </html>');
const scriptRe = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
const inline = [];
let match;
while ((match = scriptRe.exec(html))) {
  const attrs = match[1] || '';
  if (/\bsrc\s*=/i.test(attrs) || /type=["'](?:text\/plain|application\/json)["']/i.test(attrs)) continue;
  inline.push(match[2] || '');
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'randgorus-front-'));
try {
  for (let i = 0; i < inline.length; i++) {
    const file = path.join(tmp, `inline-${i}.js`);
    fs.writeFileSync(file, inline[i]);
    const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`inline script ${i} syntax error: ${r.stderr}`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const sources = new Map([['index-inline', inline.join('\n')]]);
for (const name of ['actions.js','app-fixes.js','auth.js','catalog.js','details.js']) {
  sources.set(name, fs.readFileSync(path.join(web, name), 'utf8'));
}
const occurrences = new Map();
for (const [source, text] of sources) {
  for (const re of [/\b(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,/\bwindow\.([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?function\s*\(/g]) {
    let m;
    while ((m = re.exec(text))) {
      if (!occurrences.has(m[1])) occurrences.set(m[1], []);
      occurrences.get(m[1]).push(source);
    }
  }
}
// Local helper names inside isolated patches may repeat; only critical UI functions are checked below.

for (const name of ['openPhotoEditor','reopenPhotoEditor','savePhotoCrop','chooseAnotherPhoto']) {
  const count = (sources.get('index-inline').match(new RegExp(`function\\s+${name}\\s*\\(`, 'g')) || []).length;
  if (count !== 1) throw new Error(`${name}: expected exactly one definition, got ${count}`);
}

const activeClient = [...sources.entries()].filter(([name]) => name !== 'auth.js').map(([,text])=>text).join('\n');
if (/localStorage\.getItem\s*\(\s*["']rg_user_id["']/.test(activeClient)) throw new Error('legacy rg_user_id trust found');
if (/JSON\.stringify\s*\(\s*\{\s*user_id\s*:/.test(activeClient)) throw new Error('client-supplied user_id found');

for (const legacyId of ['cityBtn','ccity','aeCity','pcity','pregion','ctimezone','myEditTimezone']) {
  if (new RegExp(`id=["']${legacyId}["']`, 'i').test(html)) throw new Error(`legacy geography/timezone control found: ${legacyId}`);
}
if (/город/i.test(html)) throw new Error('legacy city text found in active HTML');
if (/\b(?:currentCity|setCity|timezoneForCity|timezoneOptions)\b/.test(activeClient)) throw new Error('legacy city/timezone client logic found');
if (/UTC\+(?:2|3|4|5|6|7|8|9|10|11|12)/.test(html + '\n' + activeClient)) throw new Error('selectable UTC timezone text found; RandGoRus must use MSK only');

for (const id of ['photoReview','photoPreview']) {
  if (!new RegExp(`id=["']${id}["']`).test(html)) throw new Error(`manual photo UI missing: ${id}`);
}
for (const legacy of ['/api/image/process','image_ai_proof','cropAiProof','photoAiReview','photoAiPreview','Сначала обработайте фото приза через RandGoRus AI']) {
  if (activeClient.includes(legacy) || sources.get('index-inline').includes(legacy)) throw new Error(`legacy AI photo client logic found: ${legacy}`);
}
if (!activeClient.includes('create_request_key')) throw new Error('create request idempotency key is not submitted');
if (!activeClient.includes('rgCreateBusy')) throw new Error('create submit busy guard is missing');
if (!activeClient.includes('rgInvalidateCreateRequestKey')) throw new Error('create request key invalidation is missing');
if (!sources.get('details.js').includes('thread_user_id')) throw new Error('private chat thread id is not used by chat UI');
if (!sources.get('app-fixes.js').includes('thread_user_id')) throw new Error('conversation list is not split by private chat thread');
if (!sources.get('index-inline').includes('Добавьте и обрежьте фотографию приза') && !activeClient.includes('Используется обычное обрезанное фото')) throw new Error('preview does not require manual prize photo');

console.log(`RandGoRus frontend test: OK (${inline.length} inline scripts)`);
