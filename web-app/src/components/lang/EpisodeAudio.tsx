'use client';

import { useEffect } from 'react';
import { listenStart, listenStop, track } from '@/lib/analytics';

/** The browser's own player, so its buttons are already in the visitor's language. Starting one episode pauses the others. */
export function EpisodeAudio({ src, title, language, topicId }: { src: string; title: string; language: string; topicId: string }) {
  useEffect(() => () => listenStop(), []);
  return (
    <audio
      controls
      preload="none"
      src={src}
      aria-label={title}
      className="mt-2 w-full"
      onPlay={(e) => {
        const me = e.currentTarget;
        document.querySelectorAll('audio').forEach((a) => { if (a !== me) a.pause(); });
      }}
      onPlaying={() => listenStart({ source: 'topic', language, topicId })}
      onPause={() => listenStop()}
      onEnded={() => listenStop()}
      onWaiting={() => listenStop()}
      onError={() => { listenStop(); track('error_shown', { code: 'lang_page_audio_error', source: 'episode' }); }}
    />
  );
}
