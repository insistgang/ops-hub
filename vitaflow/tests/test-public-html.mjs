import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripEmbeddedData } from '../strip-embedded-data.mjs';

const html = fs.readFileSync('schedule-system-2.0.html', 'utf8');
assert.ok(stripEmbeddedData(html) === html,
  'the public VitaFlow HTML must not contain a private snapshot; run npm run build:html');

const banned = /维拓流|OMG摆烂|接广告赚钱|小小号|我学学学|小说大纲|电影鉴赏|三明治批评|点燃蜡烛|临终前最想|体力活动|体能账户|福建小城|#ffe2f0|#f0e0ff|#c4679c|#8b5e9e/i;
for (const file of ['schedule-system-2.0.html', 'native-workspace.js', 'native-workspace.css']) {
  const content = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(content, banned, `${file} must not contain retired wording or pink-purple palette`);
}

const syncSource = fs.readFileSync('src/modules/sync-and-backup.js', 'utf8');
const setMatch = syncSource.match(/const structuredBackupDataKeys = new Set\(\[([\s\S]*?)\]\);/);
assert.ok(setMatch, 'structuredBackupDataKeys set literal should exist');
const keys = [...setMatch[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
assert.equal(new Set(keys).size, keys.length, 'structuredBackupDataKeys must not contain duplicate keys');
assert.equal(keys.length, 46, `all legacy backup keys must be retained, got ${keys.length}`);
for (const key of [
  'vitaflow_lazyy', 'vitaflow_ads', 'vitaflow_novel_outlines', 'vitaflow_film_notes',
  'vitaflow_reading_notes', 'vitaflow_learning_notes', 'vitaflow_literature_docs',
  'vitaflow_skills', 'vitaflow_idea_vault', 'vitaflow_accounts', 'vitaflow_todos',
  'vitaflow_happiness', 'vitaflow_values', 'vitaflow_rituals', 'vitaflow_sandwich',
  'vitaflow_support', 'vitaflow_water', 'vitaflow_food', 'vitaflow_emotion_activities',
  'vitaflow_media_calendar', 'vitaflow_analysis', 'vitaflow_ip', 'vitaflow_meaning_quiz',
  'vitaflow_reviews', 'vitaflow_deepseek_docs', 'vitaflow_deepseek_categories',
]) {
  assert.ok(keys.includes(key), `structuredBackupDataKeys must retain ${key}`);
}

console.log('public HTML contains no embedded private snapshot and preserves backup keys');
