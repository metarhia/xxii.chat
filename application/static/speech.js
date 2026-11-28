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
      if (settled || error === 'no-speech') return;
      finish(speechError(error));
    };
    recognition.onend = () => {
      if (settled) return;
      active = false;
      const ended = player?.ended || track?.readyState === 'ended';
      if ((!player && !track) || finishing || ended) return void finish();
      player?.pause();
      if (position() - startAt < 0.25) {
        finish(
          player ? 'Speech recognition ended before the media finished' : '',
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
export { languageOf, defaultLanguage };
export { recognize, speak, speechMessage, NO_TRANSCRIPT };
