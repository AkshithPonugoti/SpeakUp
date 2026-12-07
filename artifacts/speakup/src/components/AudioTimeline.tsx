import { useEffect, useState, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { audioOverview, evidenceRanges, type TimedSegment } from '@/lib/audio-timeline';
import { formatSeconds } from '@/lib/report-tools';

export type AudioRef = RefObject<HTMLAudioElement | null>;
export function seekAndPlay(audioRef: AudioRef, start: number): boolean {
  const audio = audioRef.current;
  if (!audio || !Number.isFinite(start) || start < 0) return false;
  try {
    audio.currentTime = start;
    void audio.play().catch(() => {});
    return true;
  } catch {
    return false;
  }
}
export function EvidencePlayback({ quote, segments, duration, audioRef }: { quote: string; segments?: TimedSegment[] | null; duration: number; audioRef: AudioRef }) {
  const ranges = evidenceRanges(quote, segments ?? [], duration);
  if (!ranges.length) return null;
  return <div className="mb-3 flex flex-wrap gap-2">{ranges.map((range, index) => <Button key={`${range.start}-${index}`} size="sm" variant="outline" onClick={() => seekAndPlay(audioRef, range.start)} aria-label={`Play quoted passage ${index + 1} at ${formatSeconds(range.start)}`}>Listen {ranges.length > 1 ? `#${index + 1} · ` : ''}{formatSeconds(range.start)}</Button>)}</div>;
}
export default function AudioTimeline({ src, duration, segments, provider, granularity, pauseThreshold, pauseCalibrated = false, audioRef }: { src: string; duration: number; segments?: TimedSegment[] | null; provider?: string | null; granularity?: 'word' | 'segment'; pauseThreshold?: number; pauseCalibrated?: boolean; audioRef: AudioRef }) {
  const [current, setCurrent] = useState(0), [actualDuration, setActualDuration] = useState(duration);
  const [overview, setOverview] = useState<ReturnType<typeof audioOverview> | null>(null);
  const [loading, setLoading] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const update = () => setCurrent(audio.currentTime);
    const metadata = () => { if (Number.isFinite(audio.duration)) setActualDuration(audio.duration); };
    audio.addEventListener('timeupdate', update); audio.addEventListener('loadedmetadata', metadata);
    return () => { audio.removeEventListener('timeupdate', update); audio.removeEventListener('loadedmetadata', metadata); };
  }, [src, audioRef]);
  useEffect(() => { setOverview(null); setCurrent(0); setActualDuration(duration); setError(''); }, [src, duration]);
  const decode = async () => {
    setLoading(true); setError('');
    let context: AudioContext | null = null;
    try {
      const response = await fetch(src, { credentials: 'include' });
      if (!response.ok) throw new Error('Recording unavailable');
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > 25 * 1024 * 1024) throw new Error('Recording too large');
      context = new AudioContext();
      const audio = await context.decodeAudioData(bytes);
      const mono = new Float32Array(audio.length);
      for (let channel = 0; channel < audio.numberOfChannels; channel++) { const data = audio.getChannelData(channel); for (let index = 0; index < data.length; index++) mono[index] += data[index] / audio.numberOfChannels; }
      setOverview(audioOverview(mono, audio.sampleRate, pauseThreshold)); setActualDuration(audio.duration);
    } catch { setError('Waveform could not be loaded. You can still use the audio player.'); }
    finally { if (context) await context.close().catch(() => {}); setLoading(false); }
  };
  return <section className="space-y-4 rounded-2xl border bg-card p-5" aria-labelledby="audio-timeline-title">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="audio-timeline-title" className="font-semibold">Listen to your delivery</h2><span className="text-xs text-muted-foreground">{formatSeconds(current)} / {formatSeconds(actualDuration)}</span></div>
    <audio ref={audioRef} id="speech-playback" controls preload="metadata" src={src} aria-label="Your recorded speech" className="h-10 w-full" onError={() => setError('Recording is unavailable. Your transcript and report remain saved.')} />
    {overview ? <>
      <svg viewBox="0 0 800 72" className="h-20 w-full rounded-xl bg-secondary/40" aria-hidden="true">{overview.peaks.map((peak, index) => <rect key={index} x={index * 10 + 2} y={36 - Math.max(2, peak * 32)} width="6" height={Math.max(4, peak * 64)} rx="3" fill={index / 80 <= current / Math.max(1, actualDuration) ? 'hsl(var(--primary))' : 'hsl(var(--muted-foreground))'} />)}</svg>
      <label className="block text-xs font-medium" htmlFor="audio-timeline-seek">Seek through your recording</label>
      <input id="audio-timeline-seek" type="range" min={0} max={actualDuration || 1} step="0.1" value={Math.min(current, actualDuration)} className="w-full accent-primary" onChange={event => { const value = Number(event.target.value); if (audioRef.current) audioRef.current.currentTime = value; setCurrent(value); }} aria-valuetext={formatSeconds(current)} />
      <div className="flex flex-wrap gap-2">{overview.pauses.map((pause, index) => <Button key={index} size="sm" variant="outline" onClick={() => seekAndPlay(audioRef, Math.max(0, pause.start - .5))}>Pause {formatSeconds(pause.start)} · {(pause.end - pause.start).toFixed(1)}s</Button>)}</div>
      <p className="text-xs leading-relaxed text-muted-foreground">Pause markers estimate quiet audio between speech from signal energy. {pauseCalibrated ? 'They use this take’s local Sound Check calibration.' : 'They use the standard local threshold.'} Background noise can still affect them.</p>
    </> : <Button size="sm" variant="outline" disabled={loading} onClick={decode}>{loading ? 'Loading waveform…' : 'Explore waveform and pauses'}</Button>}
    <p role={error ? 'alert' : 'status'} className="text-xs leading-relaxed text-muted-foreground">{error || (granularity === 'word' ? `Word-exact timing from ${provider || 'the transcription provider'} is available in the Transcript tab.` : granularity === 'segment' ? `Segment timing from ${provider || 'the transcription provider'} is available in the Transcript tab. Passage boundaries are approximate.` : 'Exact passage timing is unavailable for this recording. Use the player and waveform to review it.')}</p>
  </section>;
}
