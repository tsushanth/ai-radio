/**
 * Edge TTS (Microsoft's Read Aloud endpoint, free, UNOFFICIAL) as a speech engine for the radio, behind the flag RADIO_EDGE_TTS=on
 * (default OFF). Allowed only where the plan allows it: the pilot languages with no CPU voice (bn ur fil sw) as the primary engine, and
 * ar / vi as a fallback when the ReadAloud API is unavailable. Risks that are NOT closed (see docs/RADIO_NONENGLISH.md): the endpoint
 * can change or block a server IP without notice, its terms are not a commercial licence, and it was never measured from a Fly IP.
 *
 * Same contract as the ReadAloud client (SpeechClient): one text piece in, 24 kHz mono 16-bit PCM out. The library (msedge-tts) only
 * produces MP3, which ffmpeg (already in the image for episode encoding) decodes to PCM, so the rest of the pipeline is shared.
 * The transport is injectable so every test runs without the network.
 */
import type { SpeechClient, SpeechRequest, SpeechResult } from '../languages/tts';
import { runFfmpeg, type FfmpegRunner } from '../audio/episode-audio';

/** Text piece + Edge voice id -> MP3 bytes. */
export type EdgeTransport = (text: string, voice: string) => Promise<Buffer>;

export const xmlEscape = (t: string): string => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c] as string));

/** Default transport: the msedge-tts library, loaded only when Edge is actually used. */
export const msedgeTransport: EdgeTransport = async (text, voice) => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts') as typeof import('msedge-tts');
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 10_000, synthesisTimeoutMs: 60_000 });
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(xmlEscape(text));
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      audioStream.on('data', (d: Buffer) => chunks.push(Buffer.from(d)));
      audioStream.on('error', reject);
      audioStream.on('close', () => resolve());
      audioStream.on('end', () => resolve());
    });
    return Buffer.concat(chunks);
  } finally { tts.close(); }
};

export interface EdgeOptions {
  transport?: EdgeTransport;
  ffmpeg?: FfmpegRunner;
  /** Called before every attempt with the character count (counted like the ReadAloud client; Edge costs nothing, so USD is 0). */
  onChars?: (chars: number) => Promise<void>;
  retries?: number;
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  maxConcurrent?: number;
}

export class EdgeSpeechClient implements SpeechClient {
  readonly format = 'pcm' as const;
  private active = 0; private waiters: Array<() => void> = [];
  constructor(private readonly o: EdgeOptions = {}) {}

  private async slot<T>(fn: () => Promise<T>): Promise<T> {
    const max = Math.max(1, Math.min(2, this.o.maxConcurrent ?? 2));
    if (this.active >= max) await new Promise<void>((r) => this.waiters.push(r));
    this.active++;
    try { return await fn(); } finally { this.active--; this.waiters.shift()?.(); }
  }

  async synthesize(req: SpeechRequest): Promise<SpeechResult> {
    if (!req.text.trim()) throw new Error('empty speech text');
    const transport = this.o.transport ?? msedgeTransport;
    const ffmpeg = this.o.ffmpeg ?? runFfmpeg;
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const attempts = 1 + (this.o.retries ?? 2);
    let last = 'no attempt';
    return this.slot(async () => {
      for (let i = 0; i < attempts; i++) {
        if (this.o.onChars) await this.o.onChars(req.text.length);
        try {
          const mp3 = await transport(req.text, req.voice);
          if (mp3.length === 0) throw new Error('empty audio');
          const r = await ffmpeg(['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', '-ar', '24000', '-ac', '1', 'pipe:1'], mp3, 60_000);
          if (r.code !== 0 || r.stdout.length === 0) throw new Error('decode failed');
          return { audio: r.stdout, format: 'pcm' as const };
        } catch (e) {
          last = e instanceof Error ? e.message.slice(0, 80) : 'error';
          if (i < attempts - 1) await sleep((this.o.retryDelayMs ?? 2000) * (i + 1));
        }
      }
      // a plain error: synthesizeScript tolerates a few failed pieces (10%) and fails the episode beyond that
      throw new Error(`Edge TTS failed: ${last}`);
    });
  }
}
