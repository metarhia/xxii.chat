const recognitionOf = () =>
  globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;

const canRecognize = () => Boolean(recognitionOf());

const canRecognizeTrack = () => {
  const chrome = /\b(?:Headless)?Chrome\/(\d+)/.exec(navigator.userAgent);
  return (
    canRecognize() &&
    Number(chrome?.[1]) >= 135 &&
    !/Android/.test(navigator.userAgent)
  );
};

const canTranscribe = () =>
  canRecognizeTrack() &&
  typeof globalThis.HTMLMediaElement.prototype.captureStream === 'function';

const AUDIO_LANGUAGE_OPTIONS = {
  expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'audio' }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};
const AUDIO_SAMPLE_SECONDS = 8;

const canDetectAudioLanguage = () =>
  canTranscribe() &&
  Boolean(globalThis.LanguageModel && globalThis.MediaRecorder);

const audioLanguageStatus = async () => {
  if (!canDetectAudioLanguage()) return 'unavailable';
  try {
    return await globalThis.LanguageModel.availability(AUDIO_LANGUAGE_OPTIONS);
  } catch {
    return 'unavailable';
  }
};

const enableAudioLanguageDetection = async () => {
  const model = await globalThis.LanguageModel.create(AUDIO_LANGUAGE_OPTIONS);
  model.destroy();
};

const canSpeak = () =>
  Boolean(globalThis.speechSynthesis && globalThis.SpeechSynthesisUtterance);

const languageOf = (tag) => Intl.getCanonicalLocales(tag.trim())[0];
const defaultLanguage = () =>
  navigator.language || document.documentElement.lang;

const NO_TRANSCRIPT = 'No transcript was detected';

const speechError = (code) =>
  ({
    'audio-capture': 'Could not capture audio',
    'not-allowed': 'The browser denied speech recognition',
    'service-not-allowed': 'The browser speech service is unavailable',
    'language-not-supported': 'Choose a different recognition language',
    network: 'Could not reach the browser speech service',
    aborted: 'Speech recognition was interrupted',
  })[code] ?? 'Speech recognition failed';

const speechMessage = (error) =>
  String(error?.message ?? error ?? '').replace(/\.(?=\s|$)/g, '');

const transcriptResult = (transcript) => ({
  transcript,
  status: transcript ? '' : NO_TRANSCRIPT,
  retryLanguage: !transcript,
});

const transcriptFailure = (error) => ({
  transcript: '',
  status: speechMessage(error),
  retryLanguage: error?.code === 'language-not-supported',
});

const joinText = (left, right) => [left, right].filter(Boolean).join(' ');

const recognize = ({ language, url, track, signal }) => {
  const Recognition = recognitionOf();
  const recognition = new Recognition();
  recognition.lang = language;
  recognition.continuous = true;

  const player = url ? document.createElement('video') : null;
  const position = () => player?.currentTime ?? performance.now() / 1000;
  let stream;
  let timer;
  let startAt = 0;
  let saved = '';
  let current = '';
  let active = false;
  let noSpeech = false;
  let finishing = false;
  let settled = false;
  let finish;

  const stop = () => {
    if (settled || finishing) return;
    finishing = true;
    player?.pause();
    if (!active) return void finish();
    clearTimeout(timer);
    timer = setTimeout(() => finish('Speech recognition timed out'), 15000);
    try {
      recognition.stop();
    } catch (error) {
      finish(error);
    }
  };

  const result = new Promise((resolve, reject) => {
    const cancel = () => finish(signal.reason);
    finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      if (active) recognition.abort();
      if (player) {
        player.pause();
        player.removeAttribute('src');
        player.load();
        stream?.getTracks().forEach((track) => track.stop());
      }
      if (error) reject(error instanceof Error ? error : new Error(error));
      else resolve(joinText(saved, current));
    };
    const start = () => {
      try {
        noSpeech = false;
        clearTimeout(timer);
        timer = setTimeout(
          () => finish('Speech recognition did not start'),
          15000,
        );
        const input = track ?? stream?.getAudioTracks()[0];
        if (player && !input) {
          return void finish('This media has no audio track');
        }
        if (input) {
          startAt = position();
          recognition.start(input);
        } else {
          recognition.start();
        }
        active = true;
        if (player) {
          player.play().catch(() => finish('Could not play this media'));
        }
      } catch (error) {
        finish(error);
      }
    };
    recognition.onstart = () => {
      if (!finishing) clearTimeout(timer);
    };
    recognition.onresult = ({ results }) => {
      if (settled) return;
      current = Array.from(results)
        .filter(({ isFinal }) => isFinal)
        .map((result) => result[0].transcript)
        .join('')
        .trim();
    };
    recognition.onerror = ({ error }) => {
      if (settled) return;
      if (error === 'no-speech') {
        noSpeech = true;
        return;
      }
      finish(Object.assign(new Error(speechError(error)), { code: error }));
    };
    recognition.onend = () => {
      if (settled) return;
      active = false;
      const ended = player?.ended || track?.readyState === 'ended';
      if ((!player && !track) || finishing || ended) return void finish();
      player?.pause();
      if (position() - startAt < 0.25) {
        finish(
          player && !noSpeech
            ? 'Speech recognition ended before the media finished'
            : '',
        );
        return;
      }
      saved = joinText(saved, current);
      current = '';
      start();
    };
    if (signal.aborted) return void cancel();
    signal.addEventListener('abort', cancel, { once: true });
    if (!player) return void start();
    if (!canTranscribe()) {
      return void finish('This browser cannot transcribe media files');
    }
    player.muted = true;
    player.playsInline = true;
    player.preload = 'auto';
    player.onended = stop;
    player.onerror = () => finish('Could not open this audio or video');
    player.onloadedmetadata = () => {
      if (settled) return;
      try {
        stream = player.captureStream();
        start();
      } catch (error) {
        finish(error);
      }
    };
    timer = setTimeout(() => finish('The media took too long to load'), 30000);
    player.src = url;
  });
  return { result, stop };
};

const audioSample = (url, signal) =>
  new Promise((resolve) => {
    const player = document.createElement('video');
    player.muted = true;
    player.playsInline = true;
    player.preload = 'auto';
    let stream;
    let recorder;
    let settled = false;
    const stop = () => {
      if (recorder?.state === 'recording') recorder.stop();
    };
    const finish = (sample = null) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', finish);
      stop();
      player.pause();
      player.removeAttribute('src');
      player.load();
      stream?.getTracks().forEach((track) => track.stop());
      resolve(signal.aborted ? null : sample);
    };
    const cancel = () => finish();
    if (signal.aborted) return void cancel();
    signal.addEventListener('abort', finish, { once: true });
    player.onerror = cancel;
    player.onended = stop;
    player.ontimeupdate = () => {
      if (player.currentTime >= AUDIO_SAMPLE_SECONDS) stop();
    };
    player.onloadedmetadata = () => {
      if (settled) return;
      try {
        stream = player.captureStream();
        const tracks = stream.getAudioTracks();
        if (tracks.length === 0) return void cancel();
        recorder = new globalThis.MediaRecorder(new MediaStream(tracks));
        recorder.ondataavailable = ({ data }) => finish(data);
        recorder.onerror = recorder.onstop = cancel;
        recorder.start();
        player.play().catch(cancel);
      } catch {
        cancel();
      }
    };
    player.src = url;
  });

const detectAudioLanguage = async (url, clip, signal) => {
  const timeout = AbortSignal.timeout(20000);
  const pending = AbortSignal.any([signal, timeout]);
  let model;
  try {
    const sample = clip ? clip : await audioSample(url, pending);
    if (!sample?.size) return '';
    pending.throwIfAborted();
    model = await globalThis.LanguageModel.create({
      ...AUDIO_LANGUAGE_OPTIONS,
      signal: pending,
    });
    const instruction =
      'Identify the language spoken in the audio. Return only its ISO 639 ' +
      'language code. Return und for unclear language or no speech.';
    const result = await model.prompt(
      [
        {
          role: 'user',
          content: [
            { type: 'text', value: instruction },
            { type: 'audio', value: sample },
          ],
        },
      ],
      { signal: pending },
    );
    const code = result.trim().toLowerCase();
    if (!/^[a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2})?$/.test(code)) return '';
    const locale = new Intl.Locale(code);
    if (['und', 'mul', 'zxx'].includes(locale.language)) return '';
    if (locale.region) return locale.baseName;
    const { language, region } = locale.maximize();
    if (!region) return '';
    const preferred = navigator.languages.find(
      (tag) => new Intl.Locale(tag).language === language,
    );
    return preferred ?? `${language}-${region}`;
  } catch {
    return '';
  } finally {
    model?.destroy();
  }
};

const automaticLanguages = (detected, fallback, skipDefault) => {
  const preferred = navigator.languages.slice(0, 3);
  const candidates = [detected, fallback, ...preferred];
  const languages = new Map();
  for (const tag of candidates) {
    if (!tag) continue;
    const base = new Intl.Locale(tag).language;
    if (!languages.has(base)) languages.set(base, tag);
  }
  if (skipDefault) languages.delete(new Intl.Locale(fallback).language);
  return languages.values();
};

const transcribe = async (source, options) => {
  const { language, duration, skipDefault, signal } = options;
  const fallback = language || defaultLanguage();
  signal.throwIfAborted();
  const objectUrl = typeof source !== 'string';
  const url = objectUrl ? URL.createObjectURL(source) : source;
  try {
    const modelStatus = language ? null : await audioLanguageStatus();
    const detect = modelStatus === 'available';
    const clip = objectUrl && duration <= AUDIO_SAMPLE_SECONDS ? source : null;
    const detected = detect ? await detectAudioLanguage(url, clip, signal) : '';
    signal.throwIfAborted();
    const languages = language
      ? [language]
      : automaticLanguages(detected, fallback, skipDefault);
    let text;
    let unavailable;
    for (const lang of languages) {
      const task = recognize({ language: lang, url, signal });
      try {
        text = await task.result;
        if (text) return text;
      } catch (error) {
        if (language || error.code !== 'language-not-supported') throw error;
        unavailable = error;
      }
    }
    if (text === undefined && unavailable) throw unavailable;
    return '';
  } finally {
    if (objectUrl) URL.revokeObjectURL(url);
  }
};

const detectLanguage = async (text, signal) => {
  const Detector = globalThis.LanguageDetector;
  if (!Detector) return '';
  let detector;
  try {
    const availability = await Detector.availability();
    if (availability === 'unavailable') return '';
    detector = await Detector.create({ signal });
    const [best] = await detector.detect(text.slice(0, 2000), { signal });
    if (best?.confidence >= 0.65 && best.detectedLanguage !== 'und') {
      return languageOf(best.detectedLanguage);
    }
  } catch {
    return '';
  } finally {
    detector?.destroy();
  }
  return '';
};

const voiceOf = (voices, language) => {
  const tag = language.toLowerCase();
  const exact = voices.find((voice) => voice.lang.toLowerCase() === tag);
  if (exact) return exact;
  const { language: base, script } = new Intl.Locale(language).maximize();
  return voices.find(({ lang }) => {
    try {
      const voice = new Intl.Locale(lang).maximize();
      return voice.language === base && voice.script === script;
    } catch {
      return false;
    }
  });
};

const speechParts = (text, language) => {
  const sentences = new Intl.Segmenter(language, { granularity: 'sentence' });
  const parts = [];
  for (const { segment } of sentences.segment(text)) {
    if (segment.length <= 200) {
      parts.push(segment.trim());
      continue;
    }
    const words = new Intl.Segmenter(language, { granularity: 'word' });
    let part = '';
    for (const { segment: word } of words.segment(segment)) {
      if ((part + word).length > 200) {
        parts.push(part.trim());
        part = '';
      }
      for (const character of word) {
        if (part.length + character.length > 200) {
          parts.push(part);
          part = '';
        }
        part += character;
      }
    }
    parts.push(part.trim());
  }
  return parts.filter(Boolean);
};

const speak = async (text, language, signal) => {
  const audio = globalThis.speechSynthesis;
  const detected = language ? '' : await detectLanguage(text, signal);
  signal.throwIfAborted();
  const preferred = language || detected;
  const voices = audio.getVoices();
  const fallback = preferred
    ? undefined
    : voices.find((voice) => voice.default);
  const voice = voiceOf(voices, preferred || defaultLanguage()) ?? fallback;
  if (preferred && voices.length && !voice) {
    throw new Error(`No browser voice is available for ${preferred}`);
  }
  const lang = voice?.lang || preferred || defaultLanguage();
  const parts = speechParts(text, lang);
  return new Promise((resolve, reject) => {
    const cancel = () => {
      reject(signal.reason);
      audio.cancel();
    };
    const done = (error) => {
      signal.removeEventListener('abort', cancel);
      if (error) reject(error);
      else resolve();
    };
    let index = 0;
    const next = () => {
      if (signal.aborted) return;
      if (index >= parts.length) return void done();
      const utterance = new globalThis.SpeechSynthesisUtterance(parts[index++]);
      utterance.lang = lang;
      if (voice) utterance.voice = voice;
      utterance.onend = next;
      utterance.onerror = ({ error }) =>
        done(new Error(`Could not read the text aloud (${error})`));
      try {
        audio.speak(utterance);
      } catch (error) {
        done(error);
      }
    };
    signal.addEventListener('abort', cancel, { once: true });
    next();
  });
};

export { canRecognize, canRecognizeTrack, canTranscribe, canSpeak };
export { canDetectAudioLanguage, audioLanguageStatus };
export { enableAudioLanguageDetection, transcribe };
export { languageOf, defaultLanguage };
export { recognize, speak, speechMessage };
export { transcriptResult, transcriptFailure };
