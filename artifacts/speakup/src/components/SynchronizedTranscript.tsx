import { useEffect, useRef, useState, type ReactNode } from 'react';
import { seekAndPlay, type AudioRef } from '@/components/AudioTimeline';
import { activeTimedGroupIndex, type TimedTranscriptAlignment } from '@/lib/audio-timeline';
import { formatSeconds, type TranscriptSegment as HighlightSegment } from '@/lib/report-tools';

const highlightStyles = {
  grammar: 'bg-rose-100 text-rose-950 decoration-rose-400 underline decoration-2',
  filler: 'bg-amber-100 text-amber-950',
  repeated: 'bg-sky-100 text-sky-950',
};

interface HighlightRange extends HighlightSegment { from: number; to: number }

function playbackLabel(kind: 'word' | 'segment', text: string, start: number): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  const excerpt = collapsed.length > 60 ? `${collapsed.slice(0, 57)}...` : collapsed;
  return `Play ${kind === 'word' ? 'word' : 'passage'} "${excerpt}" at ${formatSeconds(start)}`;
}

export default function SynchronizedTranscript({
  transcript,
  alignment,
  highlights,
  audioRef,
  focusRange,
}: {
  transcript: string;
  alignment: TimedTranscriptAlignment;
  highlights: HighlightSegment[];
  audioRef: AudioRef;
  focusRange?: { start: number; end: number } | null;
}) {
  const focusRef = useRef<HTMLElement | null>(null);
  const [activeGroup, setActiveGroup] = useState(() =>
    activeTimedGroupIndex(alignment.groups, audioRef.current?.currentTime ?? -1),
  );

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const update = () => {
      const next = activeTimedGroupIndex(alignment.groups, audio.currentTime);
      setActiveGroup(current => current === next ? current : next);
    };
    const ended = () => setActiveGroup(-1);
    update();
    audio.addEventListener('timeupdate', update);
    audio.addEventListener('seeking', update);
    audio.addEventListener('ended', ended);
    return () => {
      audio.removeEventListener('timeupdate', update);
      audio.removeEventListener('seeking', update);
      audio.removeEventListener('ended', ended);
    };
  }, [alignment.groups, audioRef]);

  useEffect(() => {
    if (!focusRange) return;
    focusRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [focusRange?.start, focusRange?.end]);

  const highlightRanges: HighlightRange[] = [];
  let highlightOffset = 0;
  for (const highlight of highlights) {
    highlightRanges.push({ ...highlight, from: highlightOffset, to: highlightOffset + highlight.text.length });
    highlightOffset += highlight.text.length;
  }

  const renderText = (from: number, to: number, key: string): ReactNode[] => {
    const nodes: ReactNode[] = [];
    let cursor = from;
    const focusStart = focusRange && focusRange.end > from && focusRange.start < to ? Math.max(from, focusRange.start) : null;
    const focusEnd = focusRange && focusStart !== null ? Math.min(to, focusRange.end) : null;

    const pushFocusAware = (start: number, end: number, content: (sliceStart: number, sliceEnd: number, sliceKey: string) => ReactNode, sliceKey: string) => {
      if (focusStart === null || focusEnd === null || end <= focusStart || start >= focusEnd) {
        nodes.push(content(start, end, sliceKey));
        return;
      }
      if (start < focusStart) nodes.push(content(start, focusStart, `${sliceKey}-before`));
      const focusSliceStart = Math.max(start, focusStart);
      const focusSliceEnd = Math.min(end, focusEnd);
      nodes.push(
        <mark
          key={`${sliceKey}-evidence`}
          ref={focusRef as never}
          data-evidence-focus="true"
          className="rounded-sm bg-primary/20 px-0.5 ring-2 ring-primary/40"
        >
          {content(focusSliceStart, focusSliceEnd, `${sliceKey}-focus`)}
        </mark>,
      );
      if (focusSliceEnd < end) nodes.push(content(focusSliceEnd, end, `${sliceKey}-after`));
    };

    for (let index = 0; index < highlightRanges.length; index++) {
      const highlight = highlightRanges[index];
      if (highlight.to <= from) continue;
      if (highlight.from >= to) break;
      const start = Math.max(cursor, highlight.from, from);
      const end = Math.min(highlight.to, to);
      if (cursor < start) pushFocusAware(cursor, start, (s, e) => transcript.slice(s, e), `${key}-plain-${cursor}`);
      pushFocusAware(start, end, (s, e, sliceKey) => highlight.kind ? (
        <mark key={`${sliceKey}-highlight-${index}-${s}`} title={highlight.kind[0].toUpperCase() + highlight.kind.slice(1)} className={`rounded-sm px-0.5 ${highlightStyles[highlight.kind]}`}>
          {transcript.slice(s, e)}
        </mark>
      ) : transcript.slice(s, e), `${key}-seg-${index}-${start}`);
      cursor = end;
    }
    if (cursor < to) pushFocusAware(cursor, to, (s, e) => transcript.slice(s, e), `${key}-tail-${cursor}`);
    return nodes;
  };

  const firstGroup = alignment.groups[0];
  return <>
    <p className="whitespace-pre-wrap break-words text-base leading-loose">
      {renderText(0, firstGroup.from, 'prefix')}
      {alignment.groups.map((group, groupIndex) => {
        const content: ReactNode[] = [];
        let cursor = group.from;
        for (let spanIndex = group.spanStart; spanIndex < group.spanEnd; spanIndex++) {
          const span = alignment.spans[spanIndex];
          if (cursor < span.from) content.push(...renderText(cursor, span.from, `gap-${groupIndex}-${spanIndex}`));
          const text = transcript.slice(span.from, span.to);
          content.push(
            <button
              key={`span-${spanIndex}`}
              type="button"
              onClick={() => {
                if (seekAndPlay(audioRef, span.start))
                  setActiveGroup(activeTimedGroupIndex(alignment.groups, span.start));
              }}
              aria-label={playbackLabel(alignment.granularity, text, span.start)}
              className="rounded-sm px-0.5 text-left text-inherit underline decoration-primary/40 decoration-dotted underline-offset-4 hover:bg-primary/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              {renderText(span.from, span.to, `span-${spanIndex}`)}
            </button>,
          );
          cursor = span.to;
        }
        if (cursor < group.to) content.push(...renderText(cursor, group.to, `tail-${groupIndex}`));
        return (
          <span
            key={`group-${groupIndex}`}
            data-active={activeGroup === groupIndex ? 'true' : undefined}
            className={activeGroup === groupIndex ? 'rounded bg-primary/10 ring-2 ring-primary/20' : undefined}
          >
            {content}
          </span>
        );
      })}
    </p>
    <p className="mt-5 text-xs text-muted-foreground">
      {alignment.granularity === 'word'
        ? 'Word-exact provider timing: select any word to play it. The current sentence is highlighted during playback.'
        : 'Segment-approximate provider timing: select a passage to play it. The current passage is highlighted during playback.'}
      {' '}Highlights use exact phrases saved in this report. The transcript may contain recognition errors.
    </p>
  </>;
}
