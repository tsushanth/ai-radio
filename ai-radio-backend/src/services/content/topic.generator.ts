/**
 * Topic Podcast Generator Service
 * Generates daily podcasts for topics with caching
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { generateText } from '../../lib/llmText';
import { assertLlmBudget } from '../../lib/llmBudget';
import { parseTopicScript, ScriptParseError } from './topic-script';
import { env } from '../../config/environment';
import { topicsService } from '../supabase/topics.service';
import { contentAggregator } from './aggregator.service';
import { SOURCE_HANDLING_RULES, formatStoryLine, hasGroundedExcerpts, stripExcerpts } from './source-guardrails';
import { openaiTTS, type VoiceConfig } from '../tts/openai.tts';
import { concatenateBuffers } from '../tts/audio.utils';
import { finalizeEpisodeAudio } from '../audio/episode-audio';
import { isNewLanguage, isLaunchTopic } from '../languages/registry';
import { languageControls } from '../languages/controls';
import { buildNewLanguageEpisode, speakExistingScript } from '../languages/pipeline';
import { contentLanguage, formatEpisodeDate, localizeTopic } from '../languages/localized';
import { nativePiperSpec, readExtraBatchConfig } from '../languages/native-piper';
import { fetchLanguageStories } from '../languages/sources';
import { generateNewLanguageScript } from '../languages/script';
import { launchTopic } from '../languages/registry';
import { langSpend } from '../../lib/langSpend';
import { emitServerEvent } from '../../lib/serverEvents';
import { classifyReason } from '../scheduler/batch-health';
import { PiperBusyError } from '../tts/piper.client';
import { isStaleGenerating, saveFailedEpisode, withUploadTimeout } from './episode-failure';
import type {
  TopicDefinition,
  TopicEpisode,
  TopicEpisodeResponse,
  TopicContent,
  AggregatedStory,
  TopicListResponse,
} from '../../types/topics';
import type { PodcastScript, ScriptSegment } from '../../types/database';
import type { SegmentTiming } from '../../types/ads';

export class TopicPodcastGenerator {
  private supabase: SupabaseClient | null = null;
  private readonly BUCKET = 'topic-podcasts'; // Public bucket for topic podcasts
  private readonly TABLE = 'topic_episodes';

  constructor() {
    if (env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY) {
      this.supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY);
      this.initializeBucket();
    }
  }

  /**
   * Initialize public bucket for topic podcasts
   */
  private async initializeBucket(): Promise<void> {
    if (!this.supabase) return;

    try {
      const { data: buckets } = await this.supabase.storage.listBuckets();
      const bucketExists = buckets?.some(b => b.name === this.BUCKET);

      if (!bucketExists) {
        console.log(`📦 Creating public bucket '${this.BUCKET}'...`);
        await this.supabase.storage.createBucket(this.BUCKET, {
          public: true, // Public bucket for topic podcasts
          fileSizeLimit: 52428800,
          allowedMimeTypes: ['audio/mpeg', 'audio/mp3'],
        });
        console.log(`✅ Bucket '${this.BUCKET}' created`);
      }
    } catch (error) {
      console.error('Failed to initialize topic bucket:', error);
    }
  }

  /**
   * Get or generate today's episode for a topic
   * @param topicId - Topic identifier
   * @param userId - Optional user identifier
   * @param forceRegenerate - Force regeneration even if episode exists
   * @param language - Language code (default: 'en')
   */
  async getOrGenerateEpisode(
    topicId: string,
    userId?: string,
    forceRegenerate: boolean = false,
    language: string = 'en'
  ): Promise<TopicEpisodeResponse> {
    const topic = await topicsService.getTopicById(topicId);
    if (!topic) {
      throw new Error(`Topic not found: ${topicId}`);
    }

    const today = this.getTodayDate();

    // Check if episode already exists for this language
    const existing = await this.getEpisode(topicId, today, language);

    if (existing && !forceRegenerate) {
      // A 'generating' row whose run died (deploy / machine stop / hung upload) is failed here and retried below
      if (existing.status === 'generating' && isStaleGenerating(existing.status, existing.updatedAt)) {
        console.warn(`[TopicGenerator] Stale generating episode ${existing.id} (updated ${existing.updatedAt?.toISOString?.() ?? existing.updatedAt}): marking failed and retrying`);
        existing.status = 'failed';
      }

      // If generating, tell user to wait
      if (existing.status === 'generating') {
        return {
          episode: existing,
          isNew: false,
          message: 'Episode is currently being generated. Please check back in 30-60 seconds.',
        };
      }

      // If completed, return it
      if (existing.status === 'completed') {
        // Increment play count
        await this.incrementPlayCount(existing.id);
        return {
          episode: existing,
          isNew: false,
          message: 'Today\'s episode is ready!',
        };
      }

      // If failed, always retry (don't block on forceRegenerate)
      if (existing.status === 'failed') {
        console.log(`[TopicGenerator] Retrying failed episode for ${topicId}`);
        // Fall through to regenerate below
      }
    }

    // Daily LLM budget: refuse before a 'generating' placeholder is written (throws LlmBudgetExceeded; callers answer "try again tomorrow")
    await assertLlmBudget();

    // Generate new episode
    // Localize the display name + description for the target language; falls
    // back to the topic's primary name when no translation exists. Without
    // this, topics whose primary `name` is non-EN (e.g. cricket-updates has
    // a Hindi primary name with `localizedNames.en = "Cricket Updates"`)
    // surfaced their Hindi title even on the EN episode.
    const { name: localizedName, description: localizedDescription } = localizeTopic(topic, language);
    console.log(`🎙️ Generating new episode for ${localizedName} (${today}, lang: ${language})`);

    // Create placeholder episode - include language in ID for uniqueness
    const episodeId = `${topicId}-${today}-${language}`;
    const episode: TopicEpisode = {
      id: episodeId,
      topicId,
      date: today,
      status: 'generating',
      title: `${localizedName} - ${this.displayDate(today, language)}`,
      description: localizedDescription,
      stories: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      playCount: 0,
      generatedBy: userId,
      language,
    };

    // Save generating status
    await this.saveEpisode(episode);

    const startedMs = Date.now();
    const source = userId === 'batch-scheduler' ? 'batch' : 'tap';
    try {
      // Generate the episode
      const generatedEpisode = await this.generateEpisode(topic, episode, language);
      if (language !== 'en') {
        emitServerEvent('srv_lang_episode', { language, topic_id: topicId, source, outcome: 'ok', ms: Date.now() - startedMs });
      }

      return {
        episode: generatedEpisode,
        isNew: true,
        message: 'Episode generated successfully!',
      };
    } catch (error) {
      // Update with error status
      episode.status = 'failed';
      episode.error = error instanceof Error ? error.message : 'Unknown error';
      episode.updatedAt = new Date();
      await saveFailedEpisode(() => this.saveEpisode(episode), 'topic_episode', episode.id);
      if (language !== 'en') {
        const code = error instanceof PiperBusyError ? 'piper_busy' : classifyReason(episode.error);
        if (nativePiperSpec(language)) langSpend.recordFailure(language);
        emitServerEvent('srv_lang_episode', { language, topic_id: topicId, source, outcome: 'failed', code, ms: Date.now() - startedMs });
        console.warn(`[LangEpisode] failed language=${language} topic=${topicId} source=${source} code=${code}`);
      }

      throw error;
    }
  }

  /**
   * Generate episode content and audio
   */
  private async generateEpisode(
    topic: TopicDefinition,
    episode: TopicEpisode,
    language: string = 'en'
  ): Promise<TopicEpisode> {
    let script: PodcastScript;
    let audioSegments: Awaited<ReturnType<typeof openaiTTS.synthesizeScript>>;
    if (isNewLanguage(language)) {
      // Additional languages (flags in the database, ReadAloud API speech, local-language sources): one pipeline for steps 1-3.
      console.log(`  [1-3/4] Building ${language} episode (sources, script, speech)...`);
      const parts = await buildNewLanguageEpisode(topic, language, episode.date);
      episode.stories = stripExcerpts(parts.stories);
      script = parts.script;
      audioSegments = parts.audioSegments;
      episode.script = JSON.stringify(script);
    } else {
      const nativeSpec = nativePiperSpec(language);
      if (nativeSpec) {
        // es / pt / de: local-language sources and a script written as a native host (languages/native-piper.ts), spoken by Piper below.
        console.log(`  [1-2/4] Building native ${language} script (sources, script)...`);
        const built = await this.buildNativePiperScript(topic, nativeSpec, episode.date, language);
        episode.stories = stripExcerpts(built.stories);
        script = built.script;
        episode.script = JSON.stringify(script);
      } else {
      // Step 1: Aggregate content
      console.log(`  [1/4] Fetching content...`);
      const content = await contentAggregator.aggregateTopicContent(topic);
      episode.stories = stripExcerpts(content.stories);

      if (content.stories.length === 0) {
        // Provide more helpful error message based on source failures
        const failedSources = content.totalSources - content.successfulSources;
        if (failedSources === content.totalSources) {
          throw new Error(`All ${content.totalSources} content sources are temporarily unavailable. Please try again later.`);
        } else {
          throw new Error('No content found for this topic. Please try again later.');
        }
      }

      // Step 2: Generate script (with language)
      console.log(`  [2/4] Generating script in ${language}...`);
      script = await this.generateScript(topic, content, language);

      episode.script = JSON.stringify(script);
      }

      // Step 3: Generate audio
      console.log(`  [3/4] Generating audio...`);
      // Default female voice changed from 'nova' (Kokoro af_nicole) to
      // 'shimmer' (Kokoro af_sarah) — feedback was that af_nicole sounded
      // too sharp/strident for news narration; af_sarah is warmer.
      // Voice IDs are kept as legacy OpenAI-style names; the Kokoro worker
      // re-routes them to the correct language family voice based on
      // `language`. JP scripts get jf_alpha/jm_kumo, ES gets ef_dora/em_alex,
      // de/ko fall through to Edge TTS. Without `language`, the worker
      // defaults to English voices and mispronounces non-EN text.
      const voiceConfig: VoiceConfig = {
        host1: 'shimmer',
        host2: 'onyx',
        model: 'tts-1-hd',
        speed: 1.0,
        language,
      };

      audioSegments = await openaiTTS.synthesizeScript(script, voiceConfig);
    }

    // Concatenate audio
    const audioBuffer = concatenateBuffers(audioSegments.map(s => s.buffer));
    const totalDuration = openaiTTS.calculateTotalDuration(audioSegments);

    // Compute segment timings for client-side ad insertion
    const segmentTimings: SegmentTiming[] = [];
    let cumulativeTime = 0;
    for (let i = 0; i < audioSegments.length; i++) {
      const seg = audioSegments[i];
      const scriptSeg = script.segments[i];
      segmentTimings.push({
        type: scriptSeg?.type || 'news',
        speaker: scriptSeg?.speaker || 'host1',
        startTime: parseFloat(cumulativeTime.toFixed(2)),
        endTime: parseFloat((cumulativeTime + seg.duration_seconds).toFixed(2)),
      });
      cumulativeTime += seg.duration_seconds;
    }

    // Step 4: Upload to storage - include language in path
    console.log(`  [4/4] Uploading audio...`);
    const audioPath = `${topic.id}/${episode.date}-${language}.mp3`;
    const audioUrl = await this.uploadAudio(audioBuffer, audioPath);

    // Update episode
    episode.status = 'completed';
    episode.audioUrl = audioUrl;
    episode.audioPath = audioPath;
    // Whole seconds: clients (Android) parse this as an integer, and the DB column is an integer.
    episode.durationSeconds = Math.round(totalDuration);
    episode.segmentTimings = segmentTimings;
    episode.generatedAt = new Date();
    episode.updatedAt = new Date();
    episode.language = language;

    await this.saveEpisode(episode);
    if (language !== 'en' && nativePiperSpec(language)) langSpend.recordEpisode(language, readExtraBatchConfig());

    console.log(`✅ Episode generated: ${episode.title} (${totalDuration}s, lang: ${language})`);

    return episode;
  }

  /**
   * Native script for es / pt / de: stories in the listener's language where the topic has a local feed, otherwise the topic's own
   * sources retold, and the prompt of the additional languages (native host names, spoken register, no word-for-word translation).
   * Every model call's dollars go to the extra-language ledger.
   */
  private async buildNativePiperScript(
    topic: TopicDefinition,
    spec: NonNullable<ReturnType<typeof nativePiperSpec>>,
    date: string,
    language: string,
  ): Promise<{ stories: AggregatedStory[]; script: PodcastScript }> {
    let stories: AggregatedStory[];
    let sourceLanguage: 'native' | 'english';
    if (launchTopic(topic.id)) {
      const r = await fetchLanguageStories(topic, spec);
      stories = r.stories;
      sourceLanguage = r.sourceLanguage;
    } else {
      const c = await contentAggregator.aggregateTopicContent(topic);
      stories = c.stories;
      sourceLanguage = topic.languages?.includes(language) ? 'native' : 'english';
    }
    if (stories.length === 0) throw new Error('No content found for this topic. Please try again later.');
    const out = await generateNewLanguageScript(
      { topic, spec, stories, sourceLanguage, date, displayName: localizeTopic(topic, language).name },
      {
        generate: async (req) => {
          const res = await generateText(req);
          langSpend.recordLlm(language, res.costUsd);
          return res;
        },
      },
    );
    const segments = out.segments.map((seg) => ({ ...seg, text: this.sanitizeForLanguage(seg.text, language) }));
    return {
      stories,
      script: { segments, total_segments: segments.length, estimated_duration_seconds: this.estimateDuration(segments), generated_at: new Date().toISOString() },
    };
  }

  /**
   * Generate podcast script from content
   */
  private async generateScript(
    topic: TopicDefinition,
    content: TopicContent,
    language: string = 'en'
  ): Promise<PodcastScript> {
    const systemPrompt = this.buildSystemPrompt(topic, language, hasGroundedExcerpts(content.stories));
    const userPrompt = this.buildUserPrompt(topic, content, language);

    // Provider (OpenRouter luna by default, Anthropic when LLM_PROVIDER=anthropic) is chosen in lib/llmText. A reply that does not parse into
    // enough dialogue (cheaper models sometimes add prose, stop early or break the JSON) is retried ONCE, then the episode fails as before.
    const minChars = Math.round(topic.targetDurationMinutes * 150);
    let parsed: ReturnType<typeof parseTopicScript> | undefined;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = await generateText({
        feature: 'topic_script',
        system: systemPrompt,
        user: attempt === 1 ? userPrompt : `${userPrompt}\n\nYour previous reply could not be used. Reply with ONLY the JSON array of segments: no markdown, no commentary, and write the full-length script.`,
        maxTokens: 3000,
        temperature: 0.7,
        anthropicModel: 'claude-sonnet-4-6',
      });
      try {
        parsed = parseTopicScript(res.text, minChars);
        break;
      } catch (e) {
        if (!(e instanceof ScriptParseError) || attempt === 2) throw e;
        console.warn(`[TopicGenerator] script reply unusable (${e.reason}, ${res.model}), retrying once`);
      }
    }

    const segments: ScriptSegment[] = parsed!.map((seg, index) => ({
      sequence: index + 1,
      speaker: seg.speaker,
      text: this.sanitizeForLanguage(seg.text, language),
      type: seg.type,
    }));

    return {
      segments,
      total_segments: segments.length,
      estimated_duration_seconds: this.estimateDuration(segments),
      generated_at: new Date().toISOString(),
    };
  }

  /**
   * Strip Latin/English characters from non-EN scripts as a safety net
   * in case the LLM didn't fully comply with the "no English" instruction.
   * The Kokoro phonemizer can't render mixed scripts — un-transliterated
   * proper nouns get rendered as gibberish ("Chinese alphabet" effect).
   *
   * Approach: drop runs of ASCII letters/digits and surrounding bracket
   * decorations. Keep punctuation and language-native characters intact.
   * Imperfect but defensive — better to lose "Crunchyroll" than to have
   * the JP voice spell it out as garbage.
   */
  private sanitizeForLanguage(text: string, language: string): string {
    // Only strip Latin characters for languages whose native script is NOT Latin.
    // Spanish/French/Italian/Portuguese/German ARE Latin script — running the
    // stripper on them nukes the whole episode (every word vanishes, leaving
    // just punctuation and accented stray chars).
    const NON_LATIN_SCRIPTS = new Set(['ja', 'zh', 'zh-tw', 'zh-hk', 'ko', 'hi']);
    const lang = (language || 'en').toLowerCase();
    if (!NON_LATIN_SCRIPTS.has(lang)) {
      return text;
    }
    // 1. Strip bracketed Latin/numeric runs like 「Crunchyroll」 or (Ninja Scroll)
    let out = text
      .replace(/[「『\(\[][\sA-Za-z0-9.&'-]+[」』\)\]]/g, '')
      // 2. Strip stray Latin/digit runs (3+ chars) that survived
      .replace(/\b[A-Za-z][A-Za-z0-9.&'-]{2,}\b/g, '')
      // 3. Strip 4-digit years like 2025 (LLM should have used 二〇二五 etc.)
      .replace(/\b\d{4}\b/g, '')
      // 4. Collapse double spaces / dangling punctuation
      .replace(/\s{2,}/g, ' ')
      .replace(/、\s*、/g, '、')
      .replace(/。\s*。/g, '。')
      .trim();
    return out || text; // never return empty
  }

  /**
   * Build system prompt for topic podcasts
   */
  private buildSystemPrompt(topic: TopicDefinition, language: string = 'en', groundedInWebText: boolean = false): string {
    // Non-English scripts must NOT mix in raw English/Latin tokens — our
    // Kokoro TTS phonemizer (espeak-ng) can only render one phoneme set
    // per chunk, and mixed scripts emit "[en]" language-switch markers
    // that the JP/ZH/etc. voice then mispronounces ("Chinese alphabet"
    // gibberish). Tell the model to either transliterate (Japanese:
    // katakana; Chinese: hanzi; Korean: hangul; Hindi: devanagari) or
    // omit the foreign tokens entirely. Numbers/dates should also be
    // expressed natively in the target language's writing system.
    const NON_LATIN_SCRIPTS = new Set(['ja', 'zh', 'zh-tw', 'zh-hk', 'ko', 'hi']);
    const needsScriptStripping = NON_LATIN_SCRIPTS.has((language || 'en').toLowerCase());

    let languageInstruction = '';
    if (language !== 'en') {
      languageInstruction = `\n\nIMPORTANT: Generate the ENTIRE script in ${this.getLanguageName(language)}. All dialogue must be in ${this.getLanguageName(language)}, not English.`;

      if (needsScriptStripping) {
        languageInstruction += `

CRITICAL FOR TTS QUALITY:
- Do NOT include any Latin / English characters in the dialogue text — not for proper nouns, brand names, dates, abbreviations, or anything else. The TTS engine mispronounces mixed scripts.
- Transliterate ALL foreign names into the target language's writing system:
  ${language === 'ja' ? '- Japanese: use katakana (e.g. クランチロール not Crunchyroll, ニンジャスクロール not Ninja Scroll)' : ''}${language === 'zh' ? '- Chinese: use hanzi (e.g. 优兔 not YouTube)' : ''}${language === 'zh-TW' || language === 'zh-HK' ? '- Chinese: use Traditional hanzi (e.g. 優兔 not YouTube), never Simplified characters' : ''}${language === 'ko' ? '- Korean: use hangul (e.g. 크런치롤 not Crunchyroll)' : ''}${language === 'hi' ? '- Hindi: use devanagari (e.g. यूट्यूब not YouTube)' : ''}
- Numbers and dates: write them out in words in the target language (e.g. Japanese: 二千二十五年六月十一日, not 2025年6月11日).
- Acronyms (4K, AI, NHL): spell out as full words or transliterate.
- Keep each sentence short (under 60 characters in the target language) to fit Kokoro's phoneme limit.`;
      }
    }

    // Resolve the topic name in the target language so the LLM sees the
    // right cue. Without this, multilingual topics whose primary `name` is
    // non-EN (e.g. `cricket-updates` has Hindi primary + en localization)
    // would prompt Claude with the Hindi name even when language='en',
    // pulling the script toward Hindi tone or transliterated output.
    const displayName = localizeTopic(topic, language).name;

    return `You are a professional podcast script writer creating a short daily briefing about ${displayName}.

HOST PERSONALITIES:
- Host 1 (Alex): Upbeat, energetic, conversational. Drives the discussion.
- Host 2 (Jordan): Thoughtful, adds context and insight. Balances Alex's energy.

GUIDELINES:
1. Create natural, engaging dialogue between the two hosts
2. Cover 4-6 of the most important stories
3. Keep total runtime to ${topic.targetDurationMinutes} minutes (~${topic.targetDurationMinutes * 150} words)
4. Use conversational language, not formal news reading
5. Add smooth transitions between stories
6. ${topic.promptContext}${languageInstruction}

FORMAT: Return ONLY a JSON array of segments:
[
  {"speaker": "host1", "text": "Welcome to today's ${displayName}...", "type": "intro"},
  {"speaker": "host2", "text": "Great to be here...", "type": "intro"},
  ...
]

VALID TYPES: intro, news, outro (use "news" for all content segments)${groundedInWebText ? `\n\n${SOURCE_HANDLING_RULES}` : ''}`;
  }

  /**
   * Build user prompt with content
   */
  private buildUserPrompt(topic: TopicDefinition, content: TopicContent, language: string = 'en'): string {
    const storySummaries = content.stories
      .slice(0, 10)
      .map((s, i) => formatStoryLine(s, i))
      .join('\n');

    const languageInstruction = language !== 'en'
      ? ` Write the ENTIRE script in ${this.getLanguageName(language)}.`
      : '';

    return `Create today's ${topic.name} podcast for ${formatEpisodeDate(content.date, language)}.${languageInstruction}

TOP STORIES:
${storySummaries}

Create an engaging ${topic.targetDurationMinutes}-minute podcast covering the most important 4-6 stories. Return ONLY valid JSON.`;
  }

  /**
   * Get human-readable language name from code
   */
  private getLanguageName(code: string): string {
    const languages: Record<string, string> = {
      en: 'English',
      es: 'Spanish',
      fr: 'French',
      de: 'German',
      pt: 'Portuguese',
      ja: 'Japanese',
      zh: 'Simplified Chinese (Mandarin)',
      'zh-TW': 'Traditional Chinese (Taiwan, Mandarin)',
      'zh-HK': 'Traditional Chinese (Hong Kong)',
      hi: 'Hindi',
      ko: 'Korean',
      it: 'Italian',
    };
    return Object.prototype.hasOwnProperty.call(languages, code) ? languages[code] : 'English';
  }

  /**
   * Upload audio to public bucket
   */
  private async uploadAudio(wavOrMp3: Buffer, path: string): Promise<string> {
    if (!this.supabase) {
      throw new Error('Supabase not configured');
    }

    // The TTS worker returns WAV. Store a real MP3 (loudness normalised) under the .mp3 name; the bucket only accepts audio/mpeg.
    // If the encoder is unavailable the WAV is stored as before, so an episode is never lost to it.
    const { buffer, contentType } = await finalizeEpisodeAudio(wavOrMp3);

    const { error } = await withUploadTimeout(this.supabase.storage
      .from(this.BUCKET)
      .upload(path, buffer, {
        contentType,
        cacheControl: '86400', // 24 hour cache
        upsert: true,
      }));

    if (error) {
      throw new Error(`Upload failed: ${error.message}`);
    }

    // Get public URL (bucket is public)
    const { data } = this.supabase.storage
      .from(this.BUCKET)
      .getPublicUrl(path);

    return data.publicUrl;
  }

  /**
   * Get existing episode from database (public access for fetch-only endpoint)
   */
  async getExistingEpisode(topicId: string, date: string, language: string = 'en'): Promise<TopicEpisode | null> {
    return this.getEpisode(topicId, date, language);
  }

  /**
   * Re-run TTS on an existing episode's stored script and overwrite the
   * audio file at the same Supabase path. Used by the backfill endpoint to
   * fix episodes that were generated before the concatenateBuffers WAV fix
   * — at the time those files only had ~25s of playable audio even though
   * the script described a 3-5 min episode.
   *
   * Does NOT re-fetch news or regenerate the script. The original
   * narrative is preserved; only the audio bytes change.
   */
  async regenerateAudioFromScript(
    topicId: string,
    date: string,
    language: string = 'en'
  ): Promise<{ skipped?: string; durationSeconds?: number; audioPath?: string }> {
    const episode = await this.getEpisode(topicId, date, language);
    if (!episode) return { skipped: 'episode not found' };
    if (episode.status !== 'completed') return { skipped: `status=${episode.status}` };
    if (!episode.script) return { skipped: 'no stored script' };
    if (!episode.audioPath) return { skipped: 'no audioPath' };

    let script;
    try {
      script = typeof episode.script === 'string' ? JSON.parse(episode.script) : episode.script;
    } catch {
      return { skipped: 'unparseable script JSON' };
    }
    if (!script || !Array.isArray(script.segments) || script.segments.length === 0) {
      return { skipped: 'empty/invalid segments' };
    }

    // Default female voice changed from 'nova' (Kokoro af_nicole) to
    // 'shimmer' (Kokoro af_sarah) — feedback was that af_nicole sounded
    // too sharp/strident for news narration; af_sarah is warmer.
    // Voice IDs are kept as legacy OpenAI-style names; the Kokoro worker
    // re-routes them to the correct language family voice based on
    // `language`. JP scripts get jf_alpha/jm_kumo, ES gets ef_dora/em_alex,
    // de/ko fall through to Edge TTS. Without `language`, the worker
    // defaults to English voices and mispronounces non-EN text.
    const voiceConfig: VoiceConfig = {
      host1: 'shimmer',
      host2: 'onyx',
      model: 'tts-1-hd',
      speed: 1.0,
      language,
    };

    const audioSegments = isNewLanguage(language)
      ? await speakExistingScript(language, script)
      : await openaiTTS.synthesizeScript(script, voiceConfig);
    const audioBuffer = concatenateBuffers(audioSegments.map(s => s.buffer));
    const totalDuration = openaiTTS.calculateTotalDuration(audioSegments);

    // Upsert to same path so the public URL is unchanged.
    const audioUrl = await this.uploadAudio(audioBuffer, episode.audioPath);

    // Update only the audio-related fields; keep stories/script/title intact.
    episode.audioUrl = audioUrl;
    episode.durationSeconds = Math.round(totalDuration);
    episode.updatedAt = new Date();
    await this.saveEpisode(episode);

    return { durationSeconds: episode.durationSeconds, audioPath: episode.audioPath };
  }

  /**
   * Increment play count (public access)
   */
  async incrementPlayCountPublic(episodeId: string): Promise<void> {
    return this.incrementPlayCount(episodeId);
  }

  /**
   * Get existing episode from database
   */
  private async getEpisode(topicId: string, date: string, language: string = 'en'): Promise<TopicEpisode | null> {
    if (!this.supabase) return null;

    // Episode ID format: {topicId}-{date}-{language}
    const episodeId = `${topicId}-${date}-${language}`;

    const { data, error } = await this.supabase
      .from(this.TABLE)
      .select('*')
      .eq('id', episodeId)
      .single();

    if (error || !data) return null;

    return this.mapDbToEpisode(data);
  }

  /**
   * Save episode to database
   */
  private async saveEpisode(episode: TopicEpisode): Promise<void> {
    if (!this.supabase) {
      console.log('Mock save episode:', episode.id);
      return;
    }

    const dbRecord = {
      id: episode.id,
      topic_id: episode.topicId,
      date: episode.date,
      status: episode.status,
      title: episode.title,
      description: episode.description,
      audio_url: episode.audioUrl,
      audio_path: episode.audioPath,
      // integer column; Piper durations are fractional
      duration_seconds: episode.durationSeconds == null ? episode.durationSeconds : Math.round(episode.durationSeconds),
      script: episode.script,
      stories: JSON.stringify(episode.stories),
      generated_at: episode.generatedAt?.toISOString(),
      generated_by: episode.generatedBy,
      play_count: episode.playCount,
      error: episode.error,
      language: episode.language || 'en',
      segment_timings: episode.segmentTimings ? JSON.stringify(episode.segmentTimings) : null,
      created_at: episode.createdAt.toISOString(),
      updated_at: episode.updatedAt.toISOString(),
    };

    const { error } = await this.supabase
      .from(this.TABLE)
      .upsert(dbRecord, { onConflict: 'id' });

    if (error) {
      console.error('Failed to save episode:', error);
      throw new Error(`Failed to save episode: ${error.message}`);
    }
  }

  /**
   * Increment play count
   */
  private async incrementPlayCount(episodeId: string): Promise<void> {
    if (!this.supabase) return;

    await this.supabase.rpc('increment_play_count', { episode_id: episodeId });
  }

  /**
   * Map database record to episode
   */
  private mapDbToEpisode(data: Record<string, unknown>): TopicEpisode {
    return {
      id: data.id as string,
      topicId: data.topic_id as string,
      date: data.date as string,
      status: data.status as TopicEpisode['status'],
      title: data.title as string,
      description: data.description as string,
      audioUrl: data.audio_url as string | undefined,
      audioPath: data.audio_path as string | undefined,
      durationSeconds: data.duration_seconds as number | undefined,
      script: data.script
        ? (typeof data.script === 'string'
            ? JSON.parse(data.script)
            : data.script)
        : undefined,
      stories: JSON.parse((data.stories as string) || '[]'),
      generatedAt: data.generated_at ? new Date(data.generated_at as string) : undefined,
      generatedBy: data.generated_by as string | undefined,
      createdAt: new Date(data.created_at as string),
      updatedAt: new Date(data.updated_at as string),
      playCount: (data.play_count as number) || 0,
      error: data.error as string | undefined,
      language: (data.language as string) || 'en',
      segmentTimings: data.segment_timings
        ? (typeof data.segment_timings === 'string'
            ? JSON.parse(data.segment_timings)
            : data.segment_timings)
        : undefined,
    };
  }

  /**
   * Get all topics list (delegates to Supabase topics service)
   */
  async getTopicsList(language: string = 'en'): Promise<TopicListResponse> {
    // "zh-TW" / "zh-HK" ask for the Chinese list written in Traditional script: the same gate and topics as "zh".
    const podcastLanguage = /^zh[-_]/i.test(language) ? contentLanguage(language) : language;
    if (isNewLanguage(podcastLanguage)) {
      // Additional languages: nothing is listed while the language is off, and only the 12 launch topics when it is on.
      if (!(await languageControls.isEnabled(podcastLanguage))) return { topics: [], categories: [] };
      return topicsService.getTopicsList(language, isLaunchTopic);
    }
    return topicsService.getTopicsList(language);
  }

  /**
   * Get topic by ID (async, uses Supabase topics service)
   */
  async getTopic(topicId: string): Promise<TopicDefinition | undefined> {
    return topicsService.getTopicById(topicId);
  }

  /**
   * Get recent episodes for a topic
   */
  async getRecentEpisodes(topicId: string, limit: number = 7, language: string = 'en'): Promise<TopicEpisode[]> {
    if (!this.supabase) return [];

    const { data, error } = await this.supabase
      .from(this.TABLE)
      .select('*')
      .eq('topic_id', topicId)
      .eq('status', 'completed')
      .eq('language', language)
      .not('audio_url', 'is', null) // retention clears audio_url when old audio is deleted: do not list episodes that cannot play
      .order('date', { ascending: false })
      .limit(limit);

    if (error || !data) return [];

    return data.map(d => this.mapDbToEpisode(d));
  }

  /**
   * The newest playable completed episode of a topic in a language that is at most `maxAgeDays` old (UTC dates). Null when none or on error.
   * Used to serve "the nearest available" when a listener's language has nothing for today yet.
   */
  async getNearestPlayableEpisode(topicId: string, language: string, maxAgeDays: number): Promise<TopicEpisode | null> {
    if (!this.supabase) return null;
    const since = new Date(Date.now() - maxAgeDays * 86_400_000).toISOString().slice(0, 10);
    const { data, error } = await this.supabase
      .from(this.TABLE)
      .select('*')
      .eq('topic_id', topicId)
      .eq('status', 'completed')
      .eq('language', language)
      .not('audio_url', 'is', null)
      .gte('date', since)
      .order('date', { ascending: false })
      .limit(1);
    if (error || !data || data.length === 0) return null;
    return this.mapDbToEpisode(data[0]);
  }

  /**
   * Get today's available episodes across all topics
   */
  async getTodaysEpisodes(): Promise<TopicEpisode[]> {
    if (!this.supabase) return [];

    const today = this.getTodayDate();

    const { data, error } = await this.supabase
      .from(this.TABLE)
      .select('*')
      .eq('date', today)
      .eq('status', 'completed');

    if (error || !data) return [];

    return data.map(d => this.mapDbToEpisode(d));
  }

  /**
   * Estimate duration from segments
   */
  private estimateDuration(segments: ScriptSegment[]): number {
    const totalWords = segments.reduce(
      (sum, seg) => sum + seg.text.split(/\s+/).length,
      0
    );
    const wpm = 150; // Words per minute
    return Math.ceil((totalWords / wpm) * 60);
  }

  /**
   * Get today's date
   */
  private getTodayDate(): string {
    return new Date().toISOString().split('T')[0];
  }

  /** Episode-title date in the listener's language (English for en and for any language without a locale). */
  private displayDate(dateStr: string, language: string): string {
    return formatEpisodeDate(dateStr, language);
  }
}

// Export singleton
export const topicPodcastGenerator = new TopicPodcastGenerator();
