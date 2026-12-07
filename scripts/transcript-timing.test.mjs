import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const requireFront = createRequire(new URL('../artifacts/speakup/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
const React = requireFront('react');
const { renderToStaticMarkup } = requireFront('react-dom/server');
const jsxRuntime = requireFront('react/jsx-runtime');

async function load(relative, modules = {}) {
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
  };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}

const timeline = await load('../artifacts/speakup/src/lib/audio-timeline.ts');
const reportTools = await load('../artifacts/speakup/src/lib/report-tools.ts', {
  '@workspace/api-client-react': {},
});
const Button = ({ children, ...props }) => React.createElement('button', props, children);
const audioTimeline = await load('../artifacts/speakup/src/components/AudioTimeline.tsx', {
  react: React,
  'react/jsx-runtime': jsxRuntime,
  '@/components/ui/button': { Button },
  '@/lib/audio-timeline': timeline,
  '@/lib/report-tools': reportTools,
});

test('sequential timing alignment preserves repeated, punctuated, contracted, and Unicode words', () => {
  const transcript = "I can't pause; I can't pause. Café’s ready—café’s ready!";
  const words = [
    'I', "can't", 'pause', 'I', "can't", 'pause', "Cafe\u0301's", 'ready', "café's", 'ready',
  ].map((text, index) => ({ start: index * .4, end: index * .4 + .3, text }));
  const alignment = timeline.alignTranscriptTiming(transcript, words, 5);
  assert.ok(alignment);
  assert.equal(alignment.granularity, 'word');
  assert.deepEqual(alignment.spans.map(span => transcript.slice(span.from, span.to)), [
    'I', "can't", 'pause', 'I', "can't", 'pause', 'Café’s', 'ready', 'café’s', 'ready',
  ]);
  assert.ok(alignment.spans[3].from > alignment.spans[0].from);
  assert.equal(alignment.groups.length, 2);
  assert.equal(
    transcript.slice(0, alignment.groups[0].from) + alignment.groups.map(group => transcript.slice(group.from, group.to)).join(''),
    transcript,
  );

  const repeated = timeline.alignTranscriptTiming(
    'Repeat this. Repeat this.',
    [{ start: 0, end: 1, text: 'Repeat this.' }, { start: 1.2, end: 2.2, text: 'Repeat this.' }],
    3,
  );
  assert.equal(repeated.granularity, 'segment');
  assert.ok(repeated.spans[1].from > repeated.spans[0].from);
  assert.equal(timeline.alignTranscriptTiming('Go now. Go later.', [{ start: 0, end: 1, text: 'Go later.' }], 2), null);
});

test('legacy, missing, and ambiguous timing falls back conservatively', () => {
  assert.equal(timeline.alignTranscriptTiming('No timing here.', [], 2), null);
  assert.equal(timeline.alignTranscriptTiming('No timing here.', [{ start: -1, end: 1, text: 'No timing here.' }], 2), null);
  assert.equal(timeline.alignTranscriptTiming('No timing here.', [{ start: 0, end: 3, text: 'No timing here.' }], 2), null);
  assert.equal(timeline.alignTranscriptTiming('Different transcript.', [{ start: 0, end: 1, text: 'Provider mismatch.' }], 2), null);
  assert.equal(
    timeline.alignTranscriptTiming('A historical passage.', [{ start: 0, end: 1, text: 'A historical passage.' }], 2).granularity,
    'segment',
  );
});

test('active sentence boundaries and shared seeking are exact', async () => {
  const alignment = timeline.alignTranscriptTiming('One two. Three four.', [
    { start: 0, end: .4, text: 'One' },
    { start: .4, end: 1, text: 'two' },
    { start: 1.5, end: 2, text: 'Three' },
    { start: 2, end: 3, text: 'four' },
  ], 3);
  assert.equal(timeline.activeTimedGroupIndex(alignment.groups, 0), 0);
  assert.equal(timeline.activeTimedGroupIndex(alignment.groups, .999), 0);
  assert.equal(timeline.activeTimedGroupIndex(alignment.groups, 1), -1);
  assert.equal(timeline.activeTimedGroupIndex(alignment.groups, 1.5), 1);
  assert.equal(timeline.activeTimedGroupIndex(alignment.groups, 3), -1);

  let plays = 0;
  const audio = { currentTime: 9, play: async () => { plays += 1; } };
  assert.equal(audioTimeline.seekAndPlay({ current: audio }, 1.5), true);
  assert.equal(audio.currentTime, 1.5);
  assert.equal(plays, 1);
  assert.equal(audioTimeline.seekAndPlay({ current: audio }, -1), false);
  assert.equal(audioTimeline.seekAndPlay({ current: null }, 1), false);
});

test('synchronized transcript is accessible, escaped React text with preserved highlights', async () => {
  const transcript = '<script>alert(1)</script> Go, go!';
  const words = ['script', 'alert', '1', 'script', 'Go', 'go'].map((text, index) => ({
    start: index * .4,
    end: index * .4 + .3,
    text,
  }));
  const alignment = timeline.alignTranscriptTiming(transcript, words, 3);
  const component = await load('../artifacts/speakup/src/components/SynchronizedTranscript.tsx', {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    '@/components/AudioTimeline': audioTimeline,
    '@/lib/audio-timeline': timeline,
    '@/lib/report-tools': reportTools,
  });
  const html = renderToStaticMarkup(React.createElement(component.default, {
    transcript,
    alignment,
    highlights: reportTools.highlightTranscript(transcript, { fillerWords: ['go'] }),
    audioRef: { current: { currentTime: .5 } },
  }));
  assert.equal((html.match(/<button/g) ?? []).length, words.length);
  assert.match(html, /aria-label="Play word/);
  assert.match(html, /data-active="true"/);
  assert.match(html, /<mark/);
  assert.match(html, /&lt;/);
  assert.match(html, /&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /dangerouslySetInnerHTML/);
});

test('timed transcript owns local playback listeners and segment copy stays approximate', async () => {
  const transcript = 'Repeat this. Repeat this.';
  const alignment = timeline.alignTranscriptTiming(transcript, [
    { start: 0, end: 1, text: 'Repeat this.' },
    { start: 1.5, end: 2.5, text: 'Repeat this.' },
  ], 3);
  const listeners = new Map();
  const removed = [];
  const updates = [];
  let state;
  const cleanups = [];
  const audio = {
    currentTime: .5,
    addEventListener(name, listener) { listeners.set(name, listener); },
    removeEventListener(name) { removed.push(name); },
  };
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const component = await load('../artifacts/speakup/src/components/SynchronizedTranscript.tsx', {
    react: {
      useState(initial) {
        state = typeof initial === 'function' ? initial() : initial;
        return [state, next => {
          state = typeof next === 'function' ? next(state) : next;
          updates.push(state);
        }];
      },
      useEffect(effect) { const c = effect(); if (typeof c === 'function') cleanups.push(c); },
      useRef(initial) { return { current: initial ?? null }; },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    '@/components/AudioTimeline': { seekAndPlay() {} },
    '@/lib/audio-timeline': timeline,
    '@/lib/report-tools': { formatSeconds: reportTools.formatSeconds },
  });
  component.default({ transcript, alignment, highlights: [{ text: transcript }], audioRef: { current: audio } });
  assert.deepEqual([...listeners.keys()].sort(), ['ended', 'seeking', 'timeupdate']);
  audio.currentTime = 1;
  listeners.get('timeupdate')();
  assert.equal(updates.at(-1), -1);
  audio.currentTime = 1.5;
  listeners.get('seeking')();
  assert.equal(updates.at(-1), 1);
  listeners.get('ended')();
  assert.equal(updates.at(-1), -1);
  cleanups.forEach(c => c());
  assert.deepEqual(removed.sort(), ['ended', 'seeking', 'timeupdate']);

  const segmentHtml = renderToStaticMarkup(React.createElement(audioTimeline.default, {
    src: '/recording.webm',
    duration: 3,
    segments: alignment.spans,
    provider: 'openai',
    granularity: 'segment',
    audioRef: { current: null },
  }));
  assert.match(segmentHtml, /Segment timing from openai/);
  assert.match(segmentHtml, /boundaries are approximate/);
  assert.doesNotMatch(segmentHtml, /Explore timed transcript/);
});
