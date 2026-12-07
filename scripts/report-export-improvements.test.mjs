import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');

async function load(relative, modules = {}, globals = {}) {
  const source = await readFile(new URL(relative, import.meta.url), 'utf8');
  const { code } = await transform(source, {
    loader: relative.endsWith('.tsx') ? 'tsx' : 'ts',
    format: 'cjs',
    jsx: 'automatic',
  });
  const module = { exports: {} };
  const context = {
    module,
    exports: module.exports,
    require: name => name in modules ? modules[name] : createRequire(new URL(relative, import.meta.url))(name),
    ...globals,
  };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}

function hooks() {
  const states = [];
  const refs = [];
  const effects = [];
  let stateIndex = 0;
  let refIndex = 0;
  let effectIndex = 0;
  let disposed = false;
  let updatesAfterCleanup = 0;
  const React = {
    useState(initial) {
      const slot = stateIndex++;
      if (!(slot in states)) states[slot] = typeof initial === 'function' ? initial() : initial;
      return [states[slot], value => {
        if (disposed) updatesAfterCleanup += 1;
        states[slot] = typeof value === 'function' ? value(states[slot]) : value;
      }];
    },
    useRef(initial) {
      const slot = refIndex++;
      if (!(slot in refs)) refs[slot] = { current: initial };
      return refs[slot];
    },
    useEffect(callback, dependencies) {
      const slot = effectIndex++;
      const previous = effects[slot];
      const changed = !previous || !dependencies || dependencies.some((value, index) => value !== previous.dependencies?.[index]);
      if (changed) {
        previous?.cleanup?.();
        effects[slot] = { dependencies, cleanup: callback() };
      }
    },
  };
  return {
    React,
    render(Component, props) {
      stateIndex = 0;
      refIndex = 0;
      effectIndex = 0;
      return Component(props);
    },
    cleanup() {
      disposed = true;
      effects.forEach(effect => effect.cleanup?.());
    },
    get updatesAfterCleanup() { return updatesAfterCleanup; },
  };
}

function walk(node, predicate) {
  if (!node || typeof node !== 'object') return [];
  const children = Array.isArray(node) ? node : [node.props?.children];
  return [
    ...(!Array.isArray(node) && predicate(node) ? [node] : []),
    ...children.flatMap(child => walk(child, predicate)),
  ];
}

function text(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  const children = Array.isArray(node) ? node : [node.props?.children];
  return children.map(text).join('');
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

function parseCsv(value) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (quoted) {
      if (character === '"' && value[index + 1] === '"') { cell += '"'; index += 1; }
      else if (character === '"') quoted = false;
      else cell += character;
      continue;
    }
    if (character === '"' && !cell) quoted = true;
    else if (character === ',') { row.push(cell); cell = ''; }
    else if (character === '\r' && value[index + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      index += 1;
    } else if (character === '\n') throw new Error('CSV contains a bare line feed');
    else cell += character;
  }
  assert.equal(quoted, false, 'CSV must close every quoted field');
  assert.deepEqual(row, [], 'CSV must end each record with CRLF');
  assert.equal(cell, '');
  return rows;
}

function csvObjects(value) {
  const [headers, ...rows] = parseCsv(value);
  return { headers, rows: rows.map(row => Object.fromEntries(headers.map((header, index) => [header, row[index]]))) };
}

async function pdfFixture({ pdfViewerEnabled, fetchImpl, clipboard }) {
  const runtime = hooks();
  const created = [];
  const revoked = [];
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const components = names => Object.fromEntries(names.map(name => [name, name]));
  const navigator = { pdfViewerEnabled, clipboard, mimeTypes: { namedItem: () => null } };
  const URL = {
    createObjectURL(blob) { created.push(blob); return `blob:report-${created.length}`; },
    revokeObjectURL(url) { revoked.push(url); },
  };
  const analysis = await load('../artifacts/speakup/src/pages/Analysis.tsx', {
    react: runtime.React,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    '@/components/AudioTimeline': { __esModule: true, default: 'AudioTimeline', EvidencePlayback: 'EvidencePlayback' },
    '@/components/SynchronizedTranscript': { __esModule: true, default: 'SynchronizedTranscript' },
    '@/components/TranscriptRevisions': { __esModule: true, default: 'TranscriptRevisions' },
    '@/components/ReviewPanel': { ReviewPanel: 'ReviewPanel' },
    '@/lib/audio-timeline': {},
    '@/lib/learning-client': { useRubrics() {}, practiceModes: [] },
    '@workspace/api-client-react': {},
    '@tanstack/react-query': {},
    wouter: {},
    'lucide-react': components(['ArrowLeft', 'ArrowUpRight', 'ChevronDown', 'Loader2', 'RotateCcw', 'Trash2']),
    sonner: { toast: {} },
    '@/components/ui/button': components(['Button']),
    '@/components/ui/card': components(['Card', 'CardContent', 'CardHeader', 'CardTitle']),
    '@/components/ui/badge': components(['Badge']),
    '@/components/ui/tabs': components(['Tabs', 'TabsContent', 'TabsList', 'TabsTrigger']),
    '@/components/ui/dialog': components(['Dialog', 'DialogContent', 'DialogDescription', 'DialogHeader', 'DialogTitle']),
    '@/lib/report-tools': { skillNames: [] },
    '@/lib/route-metadata': { applyRouteMetadata() {}, getSessionRouteMetadata() { return {}; } },
  }, { fetch: fetchImpl, navigator, URL, Blob, AbortController });
  return { ...runtime, Component: analysis.ReportPdfPreview, supportsInlinePdf: analysis.supportsInlinePdf, created, revoked };
}

function pdfResponse() {
  const blob = new Blob(['%PDF-1.7 test'], { type: 'application/pdf' });
  return {
    ok: true,
    headers: { get: name => name.toLowerCase() === 'content-type' ? 'application/pdf' : null },
    blob: async () => blob,
  };
}

async function storageFixture(fetchImpl) {
  const runtime = hooks();
  const created = [];
  const revoked = [];
  const links = [];
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const components = names => Object.fromEntries(names.map(name => [name, name]));
  const URL = {
    createObjectURL(blob) { created.push(blob); return `blob:account-${created.length}`; },
    revokeObjectURL(url) { revoked.push(url); },
  };
  const document = {
    createElement(type) {
      assert.equal(type, 'a');
      return {
        href: '', download: '', hidden: false, clicked: false, removed: false,
        click() { this.clicked = true; },
        remove() { this.removed = true; },
      };
    },
    body: { append(link) { links.push(link); } },
  };
  const window = { setTimeout(callback) { callback(); return 1; } };
  const storage = await load('../artifacts/speakup/src/components/StorageControls.tsx', {
    react: runtime.React,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    '@/lib/learning-client': { practiceModes: [{ id: 'interview', title: 'Interview' }] },
    '@/lib/report-tools': { skillNames: ['grammar', 'fluency'] },
    '@/components/ui/card': components(['Card', 'CardContent', 'CardDescription', 'CardHeader', 'CardTitle']),
    '@/components/ui/button': components(['Button']),
    '@/components/ui/label': components(['Label']),
  }, { fetch: fetchImpl, URL, document, window, Blob, AbortController });
  return { ...runtime, Component: storage.default, created, revoked, links };
}

test('PDF preview has one authenticated request, progressive state, and revokes its URL on close', async () => {
  const pending = deferred();
  const requests = [];
  const fixture = await pdfFixture({
    pdfViewerEnabled: true,
    fetchImpl(url, options) { requests.push({ url, options }); return pending.promise; },
    clipboard: { writeText: async () => {} },
  });
  let tree = fixture.render(fixture.Component, { sessionId: 17 });
  const trigger = walk(tree, node => node.type === 'Button' && text(node).includes('Preview'))[0];
  trigger.props.onClick();
  trigger.props.onClick();
  tree = fixture.render(fixture.Component, { sessionId: 17 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/sessions/17/report.pdf');
  assert.equal(requests[0].options.credentials, 'same-origin');
  assert.equal(requests[0].options.headers.Accept, 'application/pdf');
  assert.equal(walk(tree, node => node.props?.role === 'status' && text(node).includes('Preparing PDF')).length, 1);
  assert.equal(walk(tree, node => node.type === 'Button' && node.props.disabled).length, 1);

  pending.resolve(pdfResponse());
  await flush();
  tree = fixture.render(fixture.Component, { sessionId: 17 });
  assert.equal(fixture.created.length, 1);
  assert.equal(walk(tree, node => node.type === 'Dialog')[0].props.open, true);
  assert.equal(walk(tree, node => node.type === 'object')[0].props.data, 'blob:report-1');
  const download = walk(tree, node => node.type === 'a' && node.props.download)[0];
  assert.equal(download.props.href, 'blob:report-1');
  assert.equal(download.props.download, 'speakup-practice-report-17.pdf');

  walk(tree, node => node.type === 'Dialog')[0].props.onOpenChange(false);
  tree = fixture.render(fixture.Component, { sessionId: 17 });
  assert.deepEqual(fixture.revoked, ['blob:report-1']);
  assert.equal(walk(tree, node => node.type === 'object').length, 0);
  fixture.cleanup();
  assert.deepEqual(fixture.revoked, ['blob:report-1']);
});

test('PDF preview exposes download/copy fallback and aborts without updates after unmount', async () => {
  const copied = [];
  const requests = [];
  const fallbackFixture = await pdfFixture({
    pdfViewerEnabled: false,
    fetchImpl: async url => { requests.push(url); return pdfResponse(); },
    clipboard: { writeText: async value => copied.push(value) },
  });
  const revisionProps = { sessionId: 22, revisionId: 8 };
  let tree = fallbackFixture.render(fallbackFixture.Component, revisionProps);
  walk(tree, node => node.type === 'Button' && text(node).includes('Preview'))[0].props.onClick();
  await flush();
  tree = fallbackFixture.render(fallbackFixture.Component, revisionProps);
  assert.deepEqual(requests, ['/api/sessions/22/revisions/8/report.pdf']);
  assert.equal(walk(tree, node => node.type === 'object').length, 0);
  assert.ok(text(tree).includes('Inline PDF preview is unavailable'));
  assert.equal(walk(tree, node => node.type === 'a' && node.props.download)[0].props.download, 'speakup-edited-text-8.pdf');
  assert.equal(walk(tree, node => node.type === 'input' && node.props.readOnly)[0].props.value, 'blob:report-1');
  walk(tree, node => node.type === 'Button' && text(node).includes('Copy link'))[0].props.onClick();
  await flush();
  assert.deepEqual(copied, ['blob:report-1']);
  fallbackFixture.cleanup();
  assert.deepEqual(fallbackFixture.revoked, ['blob:report-1']);

  const pending = deferred();
  let signal;
  const unmountedFixture = await pdfFixture({
    pdfViewerEnabled: true,
    fetchImpl(_url, options) { signal = options.signal; return pending.promise; },
    clipboard: { writeText: async () => {} },
  });
  tree = unmountedFixture.render(unmountedFixture.Component, { sessionId: 23 });
  walk(tree, node => node.type === 'Button' && text(node).includes('Preview'))[0].props.onClick();
  unmountedFixture.cleanup();
  assert.equal(signal.aborted, true);
  pending.resolve(pdfResponse());
  await flush();
  assert.equal(unmountedFixture.created.length, 0);
  assert.equal(unmountedFixture.updatesAfterCleanup, 0);
});

test('Storage controls reuse filters for byte downloads, serialize exports, and safely clean up URLs', async () => {
  const requests = [];
  const csvBytes = 'topic,score\r\n"Café",91\r\n';
  const jsonBytes = '{"raw":true,"spacing":"preserved"}';
  const fixture = await storageFixture(async (url, options) => {
    requests.push({ url, options });
    if (url === '/api/account/retention') return new Response(JSON.stringify({ retentionDays: 0 }), {
      headers: { 'Content-Type': 'application/json' },
    });
    if (url.startsWith('/api/account/export.csv')) return new Response(csvBytes, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': "attachment; filename*=UTF-8''server%20filtered.csv",
      },
    });
    if (url.startsWith('/api/account/export')) return new Response(jsonBytes, {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': 'attachment; filename="../../escape.json"',
      },
    });
    throw new Error(`Unexpected request: ${url}`);
  });

  let tree = fixture.render(fixture.Component);
  await flush();
  tree = fixture.render(fixture.Component);
  for (const [id, value] of [
    ['export-from', '2026-01-01'],
    ['export-to', '2026-01-31'],
    ['export-mode', 'interview'],
    ['export-skill', 'grammar'],
  ]) walk(tree, node => node.props?.id === id)[0].props.onChange({ target: { value } });
  tree = fixture.render(fixture.Component);

  const csvButton = walk(tree, node => node.type === 'Button' && text(node) === 'Download CSV')[0];
  assert.equal(csvButton.props.type, 'button');
  csvButton.props.onClick();
  tree = fixture.render(fixture.Component);
  const busyForm = walk(tree, node => node.type === 'form')[0];
  assert.equal(busyForm.props['aria-busy'], true);
  assert.equal(walk(tree, node => node.type === 'fieldset' && text(node).includes('Practice data export filters'))[0].props.disabled, true);
  assert.ok(walk(tree, node => node.type === 'Button' && text(node).startsWith('Download')).every(node => node.props.disabled));

  let prevented = false;
  busyForm.props.onSubmit({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(requests.filter(request => request.url.includes('/export')).length, 1, 'only one export may run at a time');
  await flush();
  await flush();

  tree = fixture.render(fixture.Component);
  assert.ok(text(tree).includes('filtered Practice CSV was downloaded'));
  const jsonForm = walk(tree, node => node.type === 'form')[0];
  jsonForm.props.onSubmit({ preventDefault() {} });
  await flush();
  await flush();
  tree = fixture.render(fixture.Component);
  assert.ok(text(tree).includes('Practice data export was downloaded'));

  const exportRequests = requests.filter(request => request.url.includes('/export'));
  assert.equal(exportRequests.length, 2);
  assert.equal(
    exportRequests[0].url,
    '/api/account/export.csv?from=2026-01-01&to=2026-01-31&mode=interview&skill=grammar',
  );
  assert.equal(
    exportRequests[1].url,
    '/api/account/export?from=2026-01-01&to=2026-01-31&mode=interview&skill=grammar',
  );
  assert.ok(exportRequests.every(request => request.options.credentials === 'same-origin'));
  assert.equal(await fixture.created[0].text(), csvBytes);
  assert.equal(await fixture.created[1].text(), jsonBytes);
  assert.deepEqual(fixture.links.map(link => link.download), [
    'server filtered.csv',
    'speakup-account-data-from-2026-01-01-to-2026-01-31-mode-interview-skill-grammar.json',
  ]);
  assert.ok(fixture.links.every(link => link.clicked && link.removed));
  assert.deepEqual(fixture.revoked, ['blob:account-1', 'blob:account-2']);
  fixture.cleanup();
});

test('Storage controls surface JSON export errors without creating a download', async () => {
  const fixture = await storageFixture(async url => {
    if (url === '/api/account/retention') return new Response(JSON.stringify({ retentionDays: 0 }), {
      headers: { 'Content-Type': 'application/json' },
    });
    return new Response(JSON.stringify({ error: 'Choose a narrower date range.' }), {
      status: 413,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  let tree = fixture.render(fixture.Component);
  await flush();
  tree = fixture.render(fixture.Component);
  walk(tree, node => node.type === 'Button' && text(node) === 'Download CSV')[0].props.onClick();
  await flush();
  await flush();
  tree = fixture.render(fixture.Component);
  assert.equal(walk(tree, node => node.props?.role === 'alert' && text(node) === 'Choose a narrower date range.').length, 1);
  assert.equal(fixture.created.length, 0);
  fixture.cleanup();
});

function sqlTag(strings, ...values) { return { kind: 'sql', strings: [...strings], values }; }
sqlTag.identifier = value => ({ kind: 'identifier', value });

function compileSql(query, parameters = []) {
  if (query?.kind === 'identifier') return `"${query.value}"`;
  if (query?.kind !== 'sql') { parameters.push(query); return `$${parameters.length}`; }
  let text = query.strings[0];
  query.values.forEach((value, index) => {
    text += value?.kind ? compileSql(value, parameters) : compileSql(value, parameters);
    text += query.strings[index + 1];
  });
  return text;
}

async function helperModule() {
  const router = { get() {}, post() {}, patch() {} };
  return load('../artifacts/api-server/src/routes/account-operations.ts', {
    express: { Router: () => router },
    '@workspace/db': {
      db: {}, accountStoragePreferencesTable: {}, practiceSessionsTable: {},
      usersTable: {},
    },
    'drizzle-orm': { eq: () => ({}), sql: sqlTag },
    '../lib/retention-policy': {},
    '../lib/retention': {},
  });
}

test('account export filter validation is strict, inclusive, and skill projection removes unrelated feedback', async () => {
  const helpers = await helperModule();
  const parsed = helpers.parseAccountExportFilters({
    from: '2026-01-31', to: '2026-01-31', mode: 'interview', skill: 'grammar',
  });
  assert.equal(parsed.fromDate.toISOString(), '2026-01-31T00:00:00.000Z');
  assert.equal(parsed.toExclusiveDate.toISOString(), '2026-02-01T00:00:00.000Z');
  assert.equal(
    helpers.accountExportFilename(parsed),
    'speakup-account-data-from-2026-01-31-to-2026-01-31-mode-interview-skill-grammar.json',
  );
  assert.equal(
    helpers.accountExportFilename(parsed, 'csv'),
    'speakup-account-data-from-2026-01-31-to-2026-01-31-mode-interview-skill-grammar.csv',
  );
  for (const query of [
    { from: '2026-02-30' },
    { from: '2026-02-01', to: '2026-01-31' },
    { mode: 'unknown' },
    { skill: 'pronunciation' },
    { skill: ['grammar', 'fluency'] },
    { from: '' },
    { unexpected: 'value' },
  ]) assert.throws(() => helpers.parseAccountExportFilters(query));

  const projected = helpers.projectReportToSkill({
    id: 1,
    topic: 'Owner context',
    scores: { overall: 80, grammar: 70, fluency: 90 },
    feedback: {
      summary: 'all skills',
      grammarErrors: ['error'],
      fillerWords: ['um'],
      scoreEvidence: [
        { skill: 'grammar', reason: 'grammar evidence' },
        { skill: 'fluency', reason: 'fluency evidence' },
      ],
    },
  }, 'grammar');
  assert.equal(projected.id, 1);
  assert.equal(projected.topic, 'Owner context');
  assert.deepEqual(projected.scores, { grammar: 70 });
  assert.deepEqual(projected.feedback, {
    scoreEvidence: [{ skill: 'grammar', reason: 'grammar evidence' }],
    grammarErrors: ['error'],
  });
});

test('account CSV has fixed safe columns, RFC-4180 escaping, formula defense, bounded excerpts, and projection', async () => {
  const helpers = await helperModule();
  const transcriptSecret = 'FULL_TRANSCRIPT_SENTINEL';
  const evidenceSecret = 'UNRELATED_EVIDENCE_SENTINEL';
  const row = {
    session_id: 7,
    created_at: new Date('2026-01-31T23:59:59.999Z'),
    topic: '=SUM(1,2), "quoted"\nnext',
    category: ' +CMD',
    difficulty: '-danger',
    practice_mode: '@danger',
    rubric_version: '\tformula',
    duration_seconds: 91,
    word_count: 123,
    sentence_count: 8,
    transcription_source: '=source',
    transcription_provider: '+provider',
    timing_quality: '-quality',
    transcript: `  =TRANSCRIPT   ${'😀'.repeat(600)} ${transcriptSecret}  `,
    scores: { overall: 80, grammar: 71, vocabulary: 72, fluency: 73, structure: 74, relevance: 75, confidence: 76 },
    feedback: {
      summary: 'PRIVATE_SUMMARY_SENTINEL',
      scoreEvidence: [
        { skill: 'grammar', quote: `=Exact, "quoted"\nline ${'界'.repeat(600)}`, reason: 'PRIVATE_REASON_SENTINEL' },
        { skill: 'fluency', quote: evidenceSecret, suggestion: 'PRIVATE_SUGGESTION_SENTINEL' },
      ],
    },
    user_id: 'PRIVATE_USER_SENTINEL',
    email: 'private@example.com',
    audio_url: '/private/audio.webm',
    client_request_id: 'PRIVATE_REQUEST_SENTINEL',
  };

  const csv = helpers.createAccountSessionsCsv([row], null);
  assert.equal(Buffer.from(csv, 'utf8').toString('utf8'), csv);
  assert.equal(/(?<!\r)\n/u.test(csv), false, 'all CSV line endings must be CRLF');
  assert.match(csv, /""quoted""/);
  const parsed = csvObjects(csv);
  assert.deepEqual(parsed.headers, helpers.accountCsvHeaders);
  assert.equal(parsed.rows.length, 1);
  const exported = parsed.rows[0];
  for (const field of [
    'topic', 'category', 'difficulty', 'practice_mode', 'rubric_version',
    'transcription_source', 'transcription_provider', 'timing_quality',
    'transcript_excerpt', 'evidence_excerpt',
  ]) assert.ok(exported[field].startsWith("'"), `${field} must be formula-safe`);
  assert.equal(exported.topic, `'=SUM(1,2), "quoted"\r\nnext`);
  assert.equal([...exported.transcript_excerpt.slice(1)].length, 500);
  assert.equal([...exported.evidence_excerpt.slice(1)].length, 500);
  assert.equal(exported.transcript_excerpt.includes('  '), false);
  assert.equal(exported.created_at, '2026-01-31T23:59:59.999Z');
  assert.equal(exported.overall_score, '80');
  assert.equal(exported.confidence_score, '76');
  for (const sentinel of [
    transcriptSecret, evidenceSecret, 'PRIVATE_SUMMARY_SENTINEL', 'PRIVATE_REASON_SENTINEL',
    'PRIVATE_SUGGESTION_SENTINEL', 'PRIVATE_USER_SENTINEL', 'private@example.com',
    '/private/audio.webm', 'PRIVATE_REQUEST_SENTINEL',
  ]) assert.equal(csv.includes(sentinel), false, `${sentinel} must not leak`);

  const projected = csvObjects(helpers.createAccountSessionsCsv([row], 'grammar')).rows[0];
  assert.equal(projected.grammar_score, '71');
  for (const field of ['overall_score', 'vocabulary_score', 'fluency_score', 'structure_score', 'relevance_score', 'confidence_score'])
    assert.equal(projected[field], '');
  assert.equal(projected.evidence_excerpt.includes(evidenceSecret), false);
  assert.ok(projected.evidence_excerpt.includes('Exact'));

  const empty = helpers.createAccountSessionsCsv([], null);
  assert.deepEqual(parseCsv(empty), [helpers.accountCsvHeaders]);
});

const express = requireApi('express');
const modes = ['general', 'interview', 'presentation', 'storytelling', 'debate', 'conversation'];

function exportDatabase({ sessionCount } = {}) {
  const scores = { overall: 80, grammar: 71, vocabulary: 72, fluency: 73, structure: 74, relevance: 75, confidence: 76 };
  const feedback = {
    summary: 'private summary', grammarErrors: ['fix grammar'], fillerWords: ['um'],
    scoreEvidence: [
      { skill: 'grammar', quote: 'exact grammar evidence', reason: 'grammar reason' },
      { skill: 'fluency', quote: 'exact fluency evidence', reason: 'fluency reason' },
    ],
  };
  const session = values => ({
    category: 'General', difficulty: 'medium', rubric_version: 'speakup-v2', duration: 60,
    transcript: 'An owner transcript.', transcription_source: 'audio', transcription_provider: 'fixture',
    timing_quality: 'provider', word_count: 3, sentence_count: 1, scores, feedback,
    audio_url: '/private/audio.webm', client_request_id: 'private-request', email: 'private@example.com',
    ...values,
  });
  const sessions = sessionCount === undefined ? [
    session({ id: 1, user_id: 'owner', topic: 'Start boundary', created_at: '2026-01-01T00:00:00.000Z', practice_mode: 'interview' }),
    session({ id: 2, user_id: 'owner', topic: 'End boundary', created_at: '2026-01-31T23:59:59.999Z', practice_mode: 'interview' }),
    session({ id: 3, user_id: 'owner', topic: 'After range', created_at: '2026-02-01T00:00:00.000Z', practice_mode: 'interview' }),
    session({ id: 4, user_id: 'owner', topic: 'Wrong mode', created_at: '2026-01-15T12:00:00.000Z', practice_mode: 'general' }),
    session({ id: 5, user_id: 'other', topic: 'Other owner', created_at: '2026-01-15T12:00:00.000Z', practice_mode: 'interview' }),
  ] : Array.from({ length: sessionCount }, (_, index) => session({
    id: index + 1,
    user_id: 'owner',
    topic: `Bounded report ${index + 1}`,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, index)).toISOString(),
    practice_mode: 'general',
  }));
  const related = {
    transcript_revisions: sessions.map(row => ({ id: 100 + row.id, user_id: row.user_id, session_id: row.id, transcript: row.topic, scores, feedback })),
    feedback_events: sessions.map(row => ({ id: 200 + row.id, user_id: row.user_id, session_id: row.id, kind: 'unhelpful' })),
    analysis_jobs: sessions.map(row => ({ id: `job-${row.id}`, user_id: row.user_id, session_id: row.id, input_path: `/private/${row.id}`, lease_token: 'secret' })),
  };
  const accountRows = {
    user_stats: [{ user_id: 'owner', total_sessions: 4 }, { user_id: 'other', total_sessions: 1 }],
    user_achievements: [], learning_preferences: [], coaching_completions: [],
    account_storage_preferences: [{ user_id: 'owner', retention_days: 30 }],
    learning_progress: [], roleplay_conversations: [], roleplay_turns: [],
  };
  const queries = [];
  let transactions = 0;
  const clean = row => {
    const value = structuredClone(row);
    delete value.input_path;
    delete value.input_file;
    delete value.lease_token;
    return value;
  };
  const db = {
    select() {
      return { from() { return { where(predicate) { return {
        for: async () => predicate?.value === 'owner'
          ? [{ id: 'owner', email: 'owner@example.com', firstName: 'Owner', lastName: 'User', createdAt: new Date('2025-01-01') }]
          : [],
      }; } }; } };
    },
    async transaction(run) { transactions += 1; return run(db); },
    async execute(query) {
      const parameters = [];
      const text = compileSql(query, parameters).replace(/\s+/g, ' ').trim();
      queries.push({ text, parameters });
      const owner = parameters.find(value => value === 'owner');
      if (text.includes('from practice_sessions t')) {
        const dates = parameters.filter(value => value instanceof Date);
        const mode = parameters.find(value => modes.includes(value));
        const rows = sessions.filter(row => row.user_id === owner)
          .filter(row => !dates[0] || new Date(row.created_at) >= dates[0])
          .filter(row => !dates[1] || new Date(row.created_at) < dates[1])
          .filter(row => !mode || row.practice_mode === mode)
          .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
        if (text.includes('t.id as session_id')) return { rows: rows.map(row => ({
          session_id: row.id,
          created_at: new Date(row.created_at),
          topic: row.topic,
          category: row.category,
          difficulty: row.difficulty,
          practice_mode: row.practice_mode,
          rubric_version: row.rubric_version,
          duration_seconds: row.duration,
          word_count: row.word_count,
          sentence_count: row.sentence_count,
          transcription_source: row.transcription_source,
          transcription_provider: row.transcription_provider,
          timing_quality: row.timing_quality,
          transcript: row.transcript,
          scores: row.scores,
          feedback: row.feedback,
        })) };
        return { rows: rows.map(row => ({ data: clean(row) })) };
      }
      const relatedName = Object.keys(related).find(name => text.includes(`from "${name}" t`) || text.includes(`from ${name} t`));
      if (relatedName) {
        const ids = parameters.find(Array.isArray) ?? [];
        return { rows: related[relatedName].filter(row => row.user_id === owner && ids.includes(row.session_id)).map(row => ({ data: clean(row) })) };
      }
      if (text.includes('from roleplay_turns t')) return { rows: [] };
      const accountName = Object.keys(accountRows).find(name => text.includes(`from "${name}" t`) || text.includes(`from ${name} t`));
      return { rows: (accountRows[accountName] ?? []).filter(row => row.user_id === owner).map(row => ({ data: clean(row) })) };
    },
  };
  return { db, queries, get transactions() { return transactions; } };
}

async function exportRouteFixture(options = {}) {
  const fixture = exportDatabase(options);
  const columns = { id: 'id', email: 'email', firstName: 'firstName', lastName: 'lastName', createdAt: 'createdAt', userId: 'userId', retentionDays: 'retentionDays', topic: 'topic', audioUrl: 'audioUrl' };
  const route = await load('../artifacts/api-server/src/routes/account-operations.ts', {
    express,
    '@workspace/db': { db: fixture.db, accountStoragePreferencesTable: columns, practiceSessionsTable: columns, usersTable: columns },
    'drizzle-orm': { eq: (column, value) => ({ column, value }), sql: sqlTag },
    '../lib/retention-policy': { parseRetentionDays: value => value, expiredRecordings: () => [] },
    '../lib/retention': { cleanupUserRecordings: async () => ({ removed: 0, cleanupPending: false }) },
  });
  const app = express();
  app.use(express.json());
  const user = options.user === undefined ? 'owner' : options.user;
  app.use((req, _res, next) => { req.isAuthenticated = () => Boolean(user); req.user = user ? { id: user } : null; next(); });
  app.use('/api', route.default);
  return { ...fixture, app };
}

async function serve(app, run) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try { return await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

test('filtered account export is owner scoped and keeps only matching sessions and related rows', async () => {
  const fixture = await exportRouteFixture();
  await serve(fixture.app, async base => {
    for (const query of [
      'from=2026-02-01&to=2026-01-01',
      'from=2026-02-30',
      'mode=unknown',
      'skill=grammar&skill=fluency',
      'unknown=value',
    ]) assert.equal((await fetch(`${base}/api/account/export?${query}`)).status, 400);
    assert.equal(fixture.transactions, 0, 'invalid filters must fail before export queries');

    const response = await fetch(`${base}/api/account/export?from=2026-01-01&to=2026-01-31&mode=interview&skill=grammar`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.match(response.headers.get('content-disposition'), /from-2026-01-01-to-2026-01-31-mode-interview-skill-grammar/);
    const body = await response.json();
    assert.deepEqual(body.practice_sessions.map(row => row.id), [1, 2]);
    assert.deepEqual(body.practice_sessions.map(row => row.topic), ['Start boundary', 'End boundary']);
    for (const row of body.practice_sessions) {
      assert.deepEqual(row.scores, { grammar: 71 });
      assert.equal('summary' in row.feedback, false);
      assert.deepEqual(row.feedback.scoreEvidence.map(item => item.skill), ['grammar']);
      assert.deepEqual(row.feedback.grammarErrors, ['fix grammar']);
    }
    assert.deepEqual(body.transcript_revisions.map(row => row.session_id), [1, 2]);
    assert.ok(body.transcript_revisions.every(row => Object.keys(row.scores).join() === 'grammar'));
    assert.deepEqual(body.feedback_events.map(row => row.session_id), [1, 2]);
    assert.deepEqual(body.analysis_jobs.map(row => row.session_id), [1, 2]);
    assert.ok(body.analysis_jobs.every(row => !('input_path' in row) && !('lease_token' in row)));
    assert.deepEqual(body.user_stats, [{ user_id: 'owner', total_sessions: 4 }]);
    assert.equal(JSON.stringify(body).includes('Other owner'), false);
    assert.ok(fixture.queries.every(query => query.parameters.includes('owner')));
  });
});

test('filtered CSV endpoint is authenticated, owner scoped, projected, and returns hardened headers', async () => {
  const anonymous = await exportRouteFixture({ user: null });
  await serve(anonymous.app, async base => {
    const response = await fetch(`${base}/api/account/export.csv`);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.match(response.headers.get('content-type'), /^application\/json/);
    assert.equal((await response.json()).error, 'Sign in to manage your data.');
  });

  const fixture = await exportRouteFixture();
  await serve(fixture.app, async base => {
    for (const query of [
      'from=2026-02-01&to=2026-01-01',
      'from=2026-02-30',
      'mode=unknown',
      'skill=grammar&skill=fluency',
      'unknown=value',
    ]) {
      const response = await fetch(`${base}/api/account/export.csv?${query}`);
      assert.equal(response.status, 400);
      assert.match(response.headers.get('content-type'), /^application\/json/);
    }
    assert.equal(fixture.transactions, 0, 'invalid CSV filters must fail before export queries');

    const response = await fetch(`${base}/api/account/export.csv?from=2026-01-01&to=2026-01-31&mode=interview&skill=grammar`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(
      response.headers.get('content-disposition'),
      'attachment; filename="speakup-account-data-from-2026-01-01-to-2026-01-31-mode-interview-skill-grammar.csv"',
    );
    const csv = Buffer.from(await response.arrayBuffer()).toString('utf8');
    const parsed = csvObjects(csv);
    assert.deepEqual(parsed.headers, [
      'session_id', 'created_at', 'topic', 'category', 'difficulty', 'practice_mode',
      'rubric_version', 'duration_seconds', 'word_count', 'sentence_count',
      'transcription_source', 'transcription_provider', 'timing_quality',
      'transcript_excerpt', 'evidence_excerpt', 'overall_score', 'grammar_score',
      'vocabulary_score', 'fluency_score', 'structure_score', 'relevance_score', 'confidence_score',
    ]);
    assert.deepEqual(parsed.rows.map(row => row.session_id), ['1', '2']);
    assert.deepEqual(parsed.rows.map(row => row.topic), ['Start boundary', 'End boundary']);
    assert.deepEqual(parsed.rows.map(row => row.created_at), [
      '2026-01-01T00:00:00.000Z', '2026-01-31T23:59:59.999Z',
    ]);
    for (const row of parsed.rows) {
      assert.equal(row.grammar_score, '71');
      assert.equal(row.overall_score, '');
      for (const field of ['vocabulary_score', 'fluency_score', 'structure_score', 'relevance_score', 'confidence_score'])
        assert.equal(row[field], '');
      assert.equal(row.evidence_excerpt, 'exact grammar evidence');
    }
    for (const privateValue of [
      'Other owner', 'exact fluency evidence', 'private summary', 'owner@example.com',
      'private@example.com', '/private/audio.webm', 'private-request',
    ]) assert.equal(csv.includes(privateValue), false, `${privateValue} must not leak`);
    for (const forbiddenHeader of ['user_id', 'email', 'audio_url', 'client_request_id', 'transcript'])
      assert.equal(parsed.headers.includes(forbiddenHeader), false);

    const csvQuery = fixture.queries.find(query => query.text.startsWith('select t.id as session_id'));
    assert.ok(csvQuery);
    assert.ok(csvQuery.parameters.includes('owner'));
    assert.ok(csvQuery.parameters.includes('interview'));
    assert.ok(csvQuery.parameters.some(value => value instanceof Date && value.toISOString() === '2026-01-01T00:00:00.000Z'));
    assert.ok(csvQuery.parameters.some(value => value instanceof Date && value.toISOString() === '2026-02-01T00:00:00.000Z'));
    assert.ok(csvQuery.parameters.includes(1001));
    assert.equal(csvQuery.text.includes('t.user_id'), true);
    assert.equal(csvQuery.text.includes('to_jsonb'), false);

    const emptyResponse = await fetch(`${base}/api/account/export.csv?from=2027-01-01`);
    assert.equal(emptyResponse.status, 200);
    assert.deepEqual(parseCsv(await emptyResponse.text()), [parsed.headers]);
    assert.ok(fixture.queries.every(query => query.parameters.includes('owner')));
  });
});

test('CSV endpoint permits 1000 sessions and rejects 1001 with a JSON error', async () => {
  const atLimit = await exportRouteFixture({ sessionCount: 1000 });
  await serve(atLimit.app, async base => {
    const response = await fetch(`${base}/api/account/export.csv`);
    assert.equal(response.status, 200);
    assert.equal(parseCsv(await response.text()).length, 1001);
  });

  const overLimit = await exportRouteFixture({ sessionCount: 1001 });
  await serve(overLimit.app, async base => {
    const response = await fetch(`${base}/api/account/export.csv`);
    assert.equal(response.status, 413);
    assert.match(response.headers.get('content-type'), /^application\/json/);
    assert.equal(response.headers.get('content-disposition'), null);
    assert.match((await response.json()).error, /too large/i);
    const query = overLimit.queries.find(item => item.text.startsWith('select t.id as session_id'));
    assert.ok(query.parameters.includes(1001));
  });
});
