import { MAX_FILE_SIZE } from './chat.js';
import { durationBytesOf, durationSlotOf } from './recording-webm.js';
import { createIcon } from './icons.js';
import { textError } from './coded-error.js';
import { formatDecimal, t } from './locale.js';
import { openInline } from './collection-dialog.js';
import { button, element, paintRange, releaseMedia } from './view.js';
import { timeText } from './recording-files.js';
import { fileUrlOf } from './file-playback.js';
import { isVideoFile } from './video-library.js';
import { Menu } from './overlays.js';
import { audioLanguageStatus, transcribe, canTranscribe } from './speech.js';
import { preferredSpeechLanguages } from './speech.js';
import { recognize, speechMessage } from './speech.js';
import { transcriptResult, transcriptFailure } from './speech.js';

const FORMATS = {
  voice: ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'],
  circle: ['video/webm;codecs=vp8,opus', 'video/mp4', 'video/webm'],
};
const PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const PERCENT = 100;
const SECOND_MS = 1000;
const METADATA_TIMEOUT = 10000;
const VIDEO_LIMIT = 12;
const MEGABYTE = 1024 * 1024;

const videoSizeText = (bytes) => {
  const size = bytes / MEGABYTE;
  const isTiny = size > 0 && size < 0.01;
  const shown = isTiny ? `<${formatDecimal(0.01, 2)}` : Number(size.toFixed(2));
  return t('chat.media.megabytes', { size: shown });
};

const mediaUrl = (blob, mime) =>
  URL.createObjectURL(
    blob.type === mime ? blob : blob.slice(0, blob.size, mime),
  );

const audioDuration = (blob, type, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) return void resolve(0);
    const audio = element('audio');
    const url = mediaUrl(blob, type);
    const timeout = AbortSignal.timeout(METADATA_TIMEOUT);
    const pending = AbortSignal.any([signal, timeout]);
    const finish = () => {
      const { duration } = audio;
      pending.removeEventListener('abort', finish);
      audio.onloadedmetadata = audio.onerror = null;
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(duration) && duration > 0 ? duration : 0);
    };
    pending.addEventListener('abort', finish, { once: true });
    audio.onloadedmetadata = audio.onerror = finish;
    audio.preload = 'metadata';
    audio.src = url;
  });

const extensionOf = (mime) => mime.split(';')[0].split('/')[1] || 'webm';

const peaksOf = (samples) => {
  const count = Math.min(samples.length, 48);
  return Array.from({ length: count }, (_, index) => {
    const first = Math.floor((index * samples.length) / count);
    const end = Math.floor(((index + 1) * samples.length) / count);
    const peak = Math.max(...samples.slice(first, end));
    return Math.min(15, Math.round(peak * 15)).toString(16);
  }).join('');
};

const waveform = (stream, samples) => {
  const Audio = globalThis.AudioContext;
  if (!Audio) return () => {};
  const context = new Audio();
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  source.connect(analyser);
  const data = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(data);
    const peak = data.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    samples.push(peak);
  }, 100);
  return () => {
    clearInterval(timer);
    context.close().catch(() => {});
  };
};

const limits = (kind) => {
  const options = { audioBitsPerSecond: 48000 };
  if (kind === 'circle') options.videoBitsPerSecond = 680000;
  return options;
};

const camera = {
  width: { ideal: 480 },
  height: { ideal: 480 },
  facingMode: 'user',
};

const captureNote = (host, kind, options) => {
  const { accept, trigger, language, notice, cloud = false } = options;
  let stream;
  let recorder;
  let clock;
  let release = () => {};
  let size = 0;
  let closed = false;
  let tooLarge = false;
  let failed = false;
  let started = 0;
  let ended = 0;
  let speech;
  let transcription;
  let attached = false;
  const speechController = new AbortController();
  const { signal } = speechController;
  const chunks = [];
  const samples = [];
  const title =
    kind === 'circle' ? t('chat.media.video') : t('chat.media.voice');
  const clean = () => {
    clearInterval(clock);
    release();
    release = () => {};
    stream?.getTracks().forEach((track) => track.stop());
  };
  const build = (body, close) => {
    const voice = kind === 'voice';
    const preview = voice ? null : element('video', 'circle-preview');
    if (preview) preview.playsInline = true;
    else body.classList.add('voice-capture');
    const status = element('p', '', t('chat.media.permission'));
    status.setAttribute('role', 'status');
    const time = element('span', 'voice-capture-time');
    time.setAttribute('aria-hidden', 'true');
    const stopRecording = () => {
      if (recorder?.state !== 'recording') return;
      ended = Date.now();
      clearInterval(clock);
      recorder.stop();
      status.textContent = t('chat.media.adding');
    };
    const label = trigger.title;
    const click = trigger.onclick;
    const icon = [...trigger.childNodes];
    const setLabel = (value) => {
      trigger.title = value;
      trigger.setAttribute('aria-label', value);
    };
    const fail = (message) => {
      close(true);
      notice(message);
    };
    body.append(status, time);
    if (preview) body.append(preview);
    setLabel(voice ? t('chat.media.cancelMic') : t('chat.media.cancelCamera'));
    trigger.onclick = (event) => {
      event.preventDefault();
      if (!recorder) close(true);
      else stopRecording();
    };
    const start = async () => {
      const detection = language === '' ? audioLanguageStatus() : null;
      const mime = FORMATS[kind].find((type) =>
        globalThis.MediaRecorder.isTypeSupported(type),
      );
      if (!mime) {
        throw textError('error.chat.recordType');
      }
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: kind === 'circle' ? camera : false,
      });
      if (closed) return void clean();
      const modelStatus = await detection;
      if (closed) return;
      const detect = modelStatus === 'available';
      const recognitionLanguage =
        language === '' && !detect ? preferredSpeechLanguages()[0] : language;
      if (preview) {
        preview.muted = true;
        preview.srcObject = stream;
        preview.play().catch(() => {});
      }
      recorder = new globalThis.MediaRecorder(stream, {
        ...limits(kind),
        mimeType: mime,
      });
      recorder.ondataavailable = ({ data }) => {
        if (closed || failed || data.size === 0) return;
        size += data.size;
        if (size > MAX_FILE_SIZE) {
          tooLarge = true;
          stopRecording();
          return;
        }
        chunks.push(data);
      };
      recorder.onerror = () => {
        failed = true;
        speechController.abort();
        clean();
        fail(t('error.chat.recordFailed'));
      };
      recorder.onstop = async () => {
        speech?.stop();
        clean();
        if (closed || failed) return;
        if (tooLarge || size === 0) {
          const message = tooLarge
            ? t('error.chat.recordLarge')
            : t('error.chat.recordEmpty');
          fail(message);
          return;
        }
        const type = recorder.mimeType.split(';')[0];
        const elapsed = (ended || Date.now()) - started;
        if (type.endsWith('/webm')) {
          const head = new Uint8Array(await chunks[0].arrayBuffer());
          const slot = durationSlotOf(head);
          if (slot) {
            slot.bytes.set(durationBytesOf(elapsed, slot.scale), slot.offset);
            chunks[0] = slot.bytes;
          }
        }
        if (closed) return;
        const name = `${title}.${extensionOf(type)}`;
        const file = new File(chunks, name, { type });
        const duration = elapsed / SECOND_MS;
        if (detect) {
          transcription = transcribe(file, { duration, signal, cloud }).then(
            transcriptResult,
            transcriptFailure,
          );
        } else if (language === '' && transcription && canTranscribe()) {
          transcription = transcription.then((result) => {
            if (!result.retryLanguage) return result;
            return transcribe(file, {
              duration,
              skipLanguage: recognitionLanguage,
              signal,
              cloud,
            }).then(transcriptResult, transcriptFailure);
          });
        }
        attached = true;
        close();
        const data = { presentation: kind, waveform: peaksOf(samples) };
        accept(file, data, transcription, speechController);
      };
      if (voice) {
        try {
          release = waveform(stream, samples);
        } catch {
          release = () => {};
        }
      }
      recorder.start(250);
      const track = stream.getAudioTracks()[0];
      if (!detect && recognitionLanguage && track) {
        try {
          const args = { language: recognitionLanguage, track, signal, cloud };
          speech = recognize(args);
          transcription = speech.result.then(
            transcriptResult,
            transcriptFailure,
          );
        } catch (error) {
          transcription = Promise.resolve(transcriptFailure(error));
        }
      }
      setLabel(voice ? t('chat.media.stop') : t('chat.media.stopVideo'));
      trigger.replaceChildren(createIcon('stop'));
      started = Date.now();
      status.textContent = t('chat.media.recording');
      time.textContent = '00:00';
      clock = setInterval(() => {
        const elapsed = Date.now() - started;
        time.textContent = timeText(elapsed);
        if (elapsed >= 60000) stopRecording();
      }, 250);
    };
    start().catch((error) => {
      clean();
      if (closed) return;
      fail(speechMessage(error) || t('error.chat.recordAccess'));
    });
    return () => {
      closed = true;
      if (!attached) speechController.abort();
      if (recorder?.state === 'recording') recorder.stop();
      clean();
      if (preview) {
        preview.pause();
        preview.srcObject = null;
      }
      trigger.onclick = click;
      trigger.replaceChildren(...icon);
      setLabel(label);
    };
  };
  const close = openInline(host, title, build, trigger);
  trigger.focus({ preventScroll: true });
  return close;
};

const isNote = ({ presentation, mime }) =>
  (presentation === 'voice' && mime?.startsWith('audio/')) ||
  (presentation === 'circle' && mime?.startsWith('video/'));

const VOICE_TAG = 'xxii-voice-note';
const CIRCLE_TAG = 'xxii-circle-note';
const VIDEO_TAG = 'xxii-video-attachment';
const NOTES = [VOICE_TAG, CIRCLE_TAG, VIDEO_TAG].join(', ');

const videoMenuItem = (label, icon, run, disabled = false) => ({
  label,
  glyph: createIcon(icon),
  run,
  disabled,
});

const registerNotes = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(VOICE_TAG)) return;

  class VideoAttachment extends globalThis.HTMLElement {
    #url = '';
    #player = null;
    #status = null;
    #download = null;
    #hooks = null;

    connectedCallback() {
      this.#hooks?.attach();
    }

    disconnectedCallback() {
      queueMicrotask(() => {
        if (this.isConnected) return;
        this.release();
      });
    }

    get player() {
      return this.#player;
    }

    get url() {
      return this.#url;
    }

    waitForFile() {
      this.#status.hidden = false;
      this.#status.textContent = t('chat.media.waitVideo');
    }

    retain(url) {
      this.#url = url;
      this.#player.src = url;
      this.#download.href = url;
    }

    release() {
      this.#hooks?.detach();
    }

    unload() {
      if (!this.#url) return;
      const url = this.#url;
      this.#url = '';
      const player = this.#player;
      releaseMedia(player);
      this.#download.removeAttribute('href');
      URL.revokeObjectURL(url);
    }

    configure(file, hooks, actions) {
      if (this.#player) return;
      this.#hooks = hooks;
      const circle = file.presentation === 'circle';
      this.className = 'video-attachment';
      const frame = element('div', 'video-attachment-frame');
      const player = element('video');
      player.playsInline = true;
      player.preload = 'metadata';
      player.setAttribute('aria-label', file.name);
      const status = element('span', 'muted', t('chat.media.loadingVideo'));
      status.setAttribute('role', 'status');
      const play = button('', async () => {
        if (!player.paused) return void player.pause();
        const current = hooks.activate();
        if (!current) return;
        if (!this.#url) await hooks.load();
        if (!current()) return;
        if (!this.#url || !this.isConnected) return void hooks.pause();
        const url = this.#url;
        player.play().catch((error) => {
          if (!current()) return;
          hooks.pause();
          if (error.name === 'AbortError' || url !== this.#url) return;
          status.hidden = false;
          status.textContent = t('error.chat.videoPlay');
        });
      });
      play.classList.add('video-attachment-toggle');
      player.onclick = () => {
        play.focus({ preventScroll: true });
        play.click();
      };
      const paint = () => {
        const paused = player.paused;
        const label = paused
          ? t('chat.media.playVideo')
          : t('chat.media.pauseVideo');
        play.setAttribute('aria-label', label);
        play.title = label;
        play.replaceChildren(createIcon(paused ? 'play' : 'pause'));
      };
      paint();
      player.onloadedmetadata = () => {
        status.hidden = true;
      };
      player.onerror = () => {
        if (!this.#url) return;
        status.hidden = false;
        status.textContent = t('error.chat.videoOpen');
      };
      player.onplay = paint;
      player.onpause = player.onended = () => {
        paint();
        hooks.pause();
      };
      if (circle) {
        this.classList.add('circle-note');
        frame.classList.add('circle-frame');
        play.classList.add('circle-toggle');
      }
      frame.append(player);
      this.#mountControls(frame, file, player, play, actions);
      this.append(frame, status);
      const { transcript } = actions;
      if (transcript) this.append(transcript.output);
      this.#player = player;
      this.#status = status;
    }

    #fullscreenButton(player) {
      const doc = this.ownerDocument;
      const failure = t('error.chat.videoFull');
      const toggle = button('', async () => {
        try {
          if (doc.fullscreenElement === this) await doc.exitFullscreen();
          else if (doc.fullscreenEnabled) await this.requestFullscreen();
          else player.webkitEnterFullscreen();
          if (this.#status.textContent === failure) this.#status.hidden = true;
        } catch {
          this.#status.textContent = failure;
          this.#status.hidden = false;
        }
      });
      const paint = () => {
        const active = doc.fullscreenElement === this;
        toggle.title = active
          ? t('chat.media.exitFull')
          : t('chat.media.enterFull');
        toggle.setAttribute('aria-label', toggle.title);
        toggle.replaceChildren(createIcon(active ? 'collapse' : 'expand'));
      };
      toggle.disabled =
        !doc.fullscreenEnabled &&
        typeof player.webkitEnterFullscreen !== 'function';
      toggle.classList.add('video-fullscreen');
      this.addEventListener('fullscreenchange', paint);
      paint();
      return toggle;
    }

    #mountControls(frame, file, player, play, options) {
      const { save, alreadySaved, transcript } = options;
      const controls = element('div', 'video-attachment-controls');
      const playback = element('div', 'video-playback');
      const actions = element('div');
      actions.hidden = true;
      const stop = button('');
      stop.title = t('chat.media.stopVideoMessage');
      stop.setAttribute('aria-label', stop.title);
      stop.append(createIcon('stop'));
      const progress = element('input');
      progress.type = 'range';
      progress.max = String(PERCENT);
      progress.step = 'any';
      progress.setAttribute('aria-label', t('chat.media.seekVideo'));
      const time = file.presentation === 'circle' ? null : element('span');
      const paintTime = () => {
        const { duration, currentTime, paused } = player;
        const known = Number.isFinite(duration) && duration > 0;
        stop.disabled = paused && currentTime === 0;
        progress.disabled = !known;
        progress.value = String(known ? (currentTime / duration) * PERCENT : 0);
        paintRange(progress);
        const at = timeText(currentTime * SECOND_MS);
        const total = known ? timeText(duration * SECOND_MS) : '--:--';
        if (time) time.textContent = `${at} / ${total}`;
        if (known) {
          progress.setAttribute(
            'aria-valuetext',
            t('chat.media.timeOf', { at, total }),
          );
        } else {
          progress.removeAttribute('aria-valuetext');
        }
      };
      stop.onclick = () => {
        player.pause();
        player.currentTime = 0;
        paintTime();
      };
      progress.oninput = () => {
        player.currentTime =
          (Number(progress.value) / PERCENT) * player.duration;
        paintTime();
      };
      const events = [
        'emptied',
        'durationchange',
        'timeupdate',
        'play',
        'pause',
      ];
      for (const event of events) player.addEventListener(event, paintTime);
      paintTime();
      const download = element('a');
      download.download = file.name;
      this.#download = download;
      const fullscreen = this.#fullscreenButton(player);
      const more = button('', () => {
        const { paused, muted } = player;
        const playLabel = paused ? t('chat.media.play') : t('chat.media.pause');
        const setPlayback = () => {
          if (player.paused === paused) play.click();
        };
        const setMute = () => {
          player.muted = !muted;
        };
        const items = [
          videoMenuItem(playLabel, paused ? 'play' : 'pause', setPlayback),
          videoMenuItem(
            t('chat.media.stopShort'),
            'stop',
            () => stop.click(),
            stop.disabled,
          ),
          videoMenuItem(
            muted ? t('chat.media.unmute') : t('chat.media.mute'),
            muted ? 'speaker-off' : 'speaker',
            setMute,
          ),
          videoMenuItem(
            t('chat.media.download'),
            'download',
            () => download.click(),
            !this.#url,
          ),
        ];
        if (save) {
          const label = alreadySaved
            ? t('chat.media.savedAlready')
            : t('chat.media.saveVideo');
          items.push(videoMenuItem(label, 'bookmark', save, alreadySaved));
        }
        const toggle = actions.querySelector('.speech-tool');
        if (toggle) {
          const shown = toggle.getAttribute('aria-expanded') === 'true';
          const label = shown
            ? t('chat.speech.hide')
            : t('chat.media.transcript');
          items.push(videoMenuItem(label, 'transcript', () => toggle.click()));
        }
        items.push(
          videoMenuItem(
            fullscreen.title,
            fullscreen.firstElementChild.dataset.icon,
            () => fullscreen.click(),
            fullscreen.disabled,
          ),
        );
        this.#hooks.showMenu(more, items);
      });
      more.classList.add('video-menu-toggle');
      more.title = t('chat.media.videoActions');
      more.setAttribute('aria-label', more.title);
      more.setAttribute('aria-haspopup', 'menu');
      more.setAttribute('aria-expanded', 'false');
      more.append(createIcon('more'));
      playback.append(play, progress, stop, fullscreen);
      if (time) {
        const info = element('div', 'video-playback-info');
        info.append(element('span', '', videoSizeText(file.size)), time);
        playback.append(info);
      }
      actions.append(download);
      if (transcript) actions.append(transcript.toggle);
      controls.append(playback, more, actions);
      frame.append(controls);
      const reveal = () => {
        for (const fade of playback.getAnimations()) {
          fade.currentTime = 0;
          fade.play();
        }
      };
      frame.addEventListener('pointerenter', reveal);
      frame.addEventListener('pointermove', reveal);
      frame.addEventListener('pointerdown', reveal);
      this.addEventListener('fullscreenchange', () => {
        this.#hooks.closeMenu();
        reveal();
      });
      this.addEventListener('contextmenu', (event) => {
        if (event.target.closest('.speech-transcript')) return;
        event.preventDefault();
        event.stopPropagation();
        if (more.getAttribute('aria-expanded') !== 'true') more.click();
      });
    }
  }

  class CircleNote extends VideoAttachment {}

  class VoiceNote extends globalThis.HTMLElement {
    #active = null;
    #api = null;
    #stop = null;
    #hooks = null;

    connectedCallback() {
      this.#hooks?.attach();
    }

    disconnectedCallback() {
      queueMicrotask(() => {
        if (this.isConnected) return;
        this.release();
      });
    }

    stopPlayback() {
      this.#stop?.();
    }

    release() {
      this.#stop?.();
      this.#hooks?.detach();
    }

    configure(file, load, hooks) {
      if (this.#api) return this.#api;
      const { activate, close, showSpeedMenu } = hooks;
      this.#hooks = hooks;
      this.className = 'voice-note';
      const controls = element('div', 'voice-playback');
      const player = element('audio');
      player.hidden = true;
      const status = element('span', 'note-status muted');
      status.setAttribute('role', 'status');
      const play = button('');
      play.className = 'note-play';
      const track = element('div', 'note-track');
      const timeline = element('div', 'note-timeline');
      const wave = element('span', 'note-wave');
      wave.setAttribute('aria-hidden', 'true');
      for (const peak of file.waveform?.slice(0, 48) ?? '') {
        const bar = element('i');
        bar.style.setProperty('--peak', Number.parseInt(peak, 16) || 1);
        wave.append(bar);
      }
      const seek = element('input', 'note-seek');
      seek.type = 'range';
      seek.min = '0';
      seek.max = String(PERCENT);
      seek.setAttribute('aria-label', t('chat.media.seekVoice'));
      const time = element('span', 'note-time');
      timeline.append(wave, seek);
      track.append(timeline, time);
      const paintPlay = () => {
        const paused = player.paused || player.ended;
        const label = paused
          ? t('chat.media.playVoice')
          : t('chat.media.pauseVoice');
        if (play.getAttribute('aria-label') === label) return;
        play.setAttribute('aria-label', label);
        play.title = label;
        play.replaceChildren(createIcon(paused ? 'play' : 'pause'));
      };
      let length = 0;
      const paintPosition = () => {
        const { duration, currentTime } = player;
        const known = Number.isFinite(duration) && duration > 0;
        if (known) length = duration;
        const fraction = known ? currentTime / duration : 0;
        seek.disabled = !known;
        seek.value = String(fraction * PERCENT);
        timeline.style.setProperty('--played', `${fraction * PERCENT}%`);
        const at = timeText(currentTime * SECOND_MS);
        const total = length ? timeText(Math.max(1, length) * SECOND_MS) : '';
        const isPlaying = known && !player.paused && !player.ended;
        time.textContent = isPlaying ? `${at} / ${total}` : total;
        if (known) {
          seek.setAttribute(
            'aria-valuetext',
            t('chat.media.timeOf', { at, total }),
          );
        } else {
          seek.removeAttribute('aria-valuetext');
        }
        const count = wave.children.length;
        for (let i = 0; i < count; i++) {
          wave.children[i].classList.toggle('played', i < fraction * count);
        }
      };
      let pending;
      const loadBlob = () => {
        pending ??= Promise.resolve(load()).finally(() => {
          pending = null;
        });
        return pending;
      };
      seek.oninput = () => {
        player.currentTime = (Number(seek.value) / PERCENT) * player.duration;
        paintPosition();
      };
      let starting = false;
      const setStarting = (value) => {
        starting = value;
        play.setAttribute('aria-busy', String(value));
      };
      const reset = () => {
        setStarting(false);
        status.textContent = '';
        paintPlay();
        paintPosition();
      };
      play.onclick = async () => {
        if (starting) return;
        if (!player.paused && !player.ended) return void player.pause();
        if (!this.#active) {
          activate();
          this.#active = { url: '' };
        }
        const active = this.#active;
        setStarting(true);
        status.textContent = '';
        try {
          if (!active.url) {
            status.textContent = t('chat.media.loadingVoice');
            const blob = await loadBlob();
            if (this.#active !== active || !this.isConnected) return;
            if (!blob) {
              throw textError('error.chat.fileWait');
            }
            active.url = mediaUrl(blob, file.mime);
            player.src = active.url;
          }
          await player.play();
          if (this.#active === active) status.textContent = '';
        } catch (error) {
          if (this.#active !== active) return;
          const message = active.url
            ? t('error.chat.voicePlay')
            : speechMessage(error);
          if (player.error) close();
          status.textContent = message;
        } finally {
          if (this.#active === active) setStarting(false);
        }
      };
      player.onplay =
        player.onpause =
        player.onended =
          () => {
            paintPlay();
            paintPosition();
          };
      player.ondurationchange = player.ontimeupdate = paintPosition;
      reset();
      const speed = button('');
      speed.classList.add('note-speed');
      speed.setAttribute('aria-haspopup', 'menu');
      speed.setAttribute('aria-expanded', 'false');
      const rate = element('span');
      speed.append(rate, createIcon('caret'));
      const paintSpeed = () => {
        const current = t('chat.media.rate', { rate: player.playbackRate });
        const label = t('chat.media.speed', { rate: current });
        rate.textContent = current;
        speed.setAttribute('aria-label', label);
        speed.title = label;
      };
      speed.onclick = () => showSpeedMenu(speed, player);
      paintSpeed();
      player.addEventListener('ratechange', paintSpeed);
      controls.append(play, track, speed);
      this.append(controls, status, player);
      const paintDuration = (duration) => {
        length = duration;
        paintPosition();
      };
      this.#stop = () => {
        const active = this.#active;
        this.#active = null;
        if (!active) return;
        releaseMedia(player);
        if (active.url) URL.revokeObjectURL(active.url);
        reset();
      };
      this.#api = { load: loadBlob, paintDuration };
      return this.#api;
    }
  }
  registry.define(VOICE_TAG, VoiceNote);
  registry.define(VIDEO_TAG, VideoAttachment);
  registry.define(CIRCLE_TAG, CircleNote);
};

registerNotes();

class ChatMedia {
  #active = null;
  #playing = null;
  #videos = new Map();
  #prepared = new Set();
  #voices = new Map();
  #specs = new WeakMap();
  #menu = null;
  #menuElement = null;
  #menuAnchor = null;

  #observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const voice = this.#voices.get(target);
        if (voice) {
          voice.visible = isIntersecting;
          if (isIntersecting) this.loadVoiceDuration(voice);
          continue;
        }
        const video = this.#videos.get(target);
        if (!video) continue;
        video.visible = isIntersecting;
        if (!isIntersecting && video !== this.#playing?.video) {
          this.#unload(video);
        }
        if (isIntersecting) video.attempted = false;
      }
      this.#prepareVideos();
    },
    { rootMargin: '160px' },
  );

  close() {
    this.#menu?.close();
    this.#menuAnchor = null;
    const playing = this.#playing?.video;
    this.#playing = null;
    playing?.view.player.pause();
    if (playing && !playing.visible) this.#unload(playing);
    const active = this.#active;
    this.#active = null;
    active?.stopPlayback();
  }

  forget(row) {
    if (this.#active && row.contains(this.#active)) this.close();
    const notes = row.querySelectorAll(NOTES);
    for (const box of notes) box.release();
  }

  #releaseMenu(node) {
    const anchor = this.#menuAnchor;
    if (anchor && node.contains(anchor)) {
      this.#menu.close();
      this.#menuAnchor = null;
    }
    if (this.#menuElement?.parentElement === node) {
      document.body.append(this.#menuElement);
    }
  }

  #detachVoice(box) {
    const voice = this.#voices.get(box);
    if (voice) {
      voice.controller.abort();
      this.#voices.delete(box);
      this.#observer.unobserve(box);
    }
    if (this.#active === box) this.#active = null;
    this.#releaseMenu(box);
  }

  #attachVoice(box) {
    const spec = this.#specs.get(box);
    if (!spec || spec.settled || this.#voices.has(box)) return;
    const controller = new AbortController();
    this.#voices.set(box, {
      box,
      file: spec.file,
      load: spec.load,
      controller,
      visible: false,
      loading: false,
      paintDuration: (duration) => {
        spec.paintDuration(duration);
        spec.settled = true;
      },
    });
    this.#observer.observe(box);
  }

  #detachVideo(view) {
    const video = this.#videos.get(view);
    if (!video) return;
    this.#releaseMenu(view);
    this.#videos.delete(view);
    this.#observer.unobserve(view);
    if (this.#playing?.video === video) this.#playing = null;
    this.#unload(video);
    this.#prepareVideos();
  }

  #attachVideo(view) {
    const spec = this.#specs.get(view);
    if (!spec || this.#videos.has(view)) return;
    this.#videos.set(view, {
      ...spec,
      view,
      visible: false,
      attempted: false,
      job: null,
    });
    this.#observer.observe(view);
  }

  fileStored(blob) {
    for (const voice of this.#voices.values()) {
      if (voice.file.blob === blob) this.loadVoiceDuration(voice);
    }
    for (const video of this.#videos.values()) {
      if (video.file.blob === blob) video.attempted = false;
    }
    this.#prepareVideos();
  }

  refresh() {
    for (const video of this.#videos.values()) video.attempted = false;
    this.#prepareVideos();
  }

  async loadVoiceDuration(voice) {
    if (!voice.visible || voice.loading) return;
    const { box, file, load, controller, paintDuration } = voice;
    const { signal } = controller;
    voice.loading = true;
    try {
      const blob = await load();
      if (signal.aborted || !blob) return;
      const duration = await audioDuration(blob, file.mime, signal);
      if (signal.aborted || !duration) return;
      paintDuration(duration);
      this.#voices.delete(box);
      this.#observer.unobserve(box);
    } catch {
      return;
    } finally {
      voice.loading = false;
    }
  }

  #showMenu(anchor, options) {
    if (!this.#menu) {
      this.#menuElement = element('div', 'menu chat-media-menu hidden');
      this.#menu = new Menu(this.#menuElement);
    }
    if (anchor.getAttribute('aria-expanded') === 'true') {
      this.#menu.close();
      this.#menuAnchor = null;
      return;
    }
    const host =
      anchor.closest('.video-attachment:fullscreen') ?? document.body;
    if (this.#menuElement.parentElement !== host) {
      host.append(this.#menuElement);
    }
    this.#menuAnchor = anchor;
    this.#menu.open({ anchor, sheet: false, placement: 'top', ...options });
  }

  showSpeedMenu(anchor, player) {
    const items = PLAYBACK_RATES.map((rate) => ({
      kind: 'radio',
      label: t('chat.media.rate', { rate }),
      checked: rate === player.playbackRate,
      rate,
    }));
    this.#showMenu(anchor, {
      items,
      label: t('chat.media.speedMenu'),
      flip: false,
      keyboard: true,
      select: ({ rate }) => {
        if (!player.isConnected) return;
        player.defaultPlaybackRate = rate;
        player.playbackRate = rate;
      },
    });
  }

  #unload(video) {
    if (!video) return;
    video.job?.controller.abort();
    video.job = null;
    this.#prepared.delete(video);
    video.view.unload();
  }

  #dropPrepared(force) {
    const options = [...this.#prepared].filter(
      (item) => item !== this.#playing?.video,
    );
    const stale =
      options.find((item) => !item.visible) ?? (force ? options[0] : null);
    if (!stale) return false;
    this.#unload(stale);
    return true;
  }

  #prepareVideos() {
    for (const video of this.#videos.values()) {
      if (!video.visible || video.attempted || video.view.url) continue;
      const full = this.#prepared.size >= VIDEO_LIMIT;
      if (full && !this.#dropPrepared(false)) return;
      this.#prepareVideo(video);
    }
  }

  #prepareVideo(video, force = false) {
    if (!video?.view.isConnected) return false;
    if (video.view.url) return true;
    if (video.job) return video.job.ready;
    const full = this.#prepared.size >= VIDEO_LIMIT;
    if (full && !this.#dropPrepared(force)) return false;
    const controller = new AbortController();
    const job = { controller, ready: null };
    this.#prepared.add(video);
    video.attempted = true;
    video.job = job;
    job.ready = this.#loadVideo(video, job);
    return job.ready;
  }

  async #loadVideo(video, job) {
    const { load, file, view } = video;
    const { signal } = job.controller;
    try {
      const source = file.blob ? null : await load(signal);
      if (signal.aborted || video.job !== job || !view.isConnected) {
        return false;
      }
      if (file.blob) {
        const { blob, name, scope, mime, size, message } = file;
        view.retain(fileUrlOf(blob, name, scope, mime, size, message));
        return true;
      }
      if (source) {
        const url =
          typeof source === 'string' ? source : mediaUrl(source, file.mime);
        view.retain(url);
        return true;
      }
    } catch {
      if (signal.aborted) return false;
    } finally {
      if (video.job === job) {
        video.job = null;
        if (!view.url) {
          this.#prepared.delete(video);
          this.#prepareVideos();
        }
      }
    }
    if (view.isConnected) view.waitForFile();
    return false;
  }

  createVideo(file, load, actions, local = null) {
    const tag = file.presentation === 'circle' ? CIRCLE_TAG : VIDEO_TAG;
    const view = document.createElement(tag);
    this.#specs.set(view, { file, load: local ? () => local : load });
    view.configure(
      file,
      {
        attach: () => this.#attachVideo(view),
        detach: () => this.#detachVideo(view),
        closeMenu: () => this.#releaseMenu(view),
        showMenu: (anchor, items) =>
          this.#showMenu(anchor, {
            label: t('chat.media.videoActions'),
            items,
            select: ({ run }) => run(),
          }),
        load: () => this.#prepareVideo(this.#videos.get(view), true),
        activate: () => {
          const video = this.#videos.get(view);
          if (!video) return null;
          this.close();
          const playing = { video };
          this.#playing = playing;
          return () => this.#playing === playing;
        },
        pause: () => {
          const video = this.#videos.get(view);
          if (!video || this.#playing?.video !== video || !view.player.paused) {
            return;
          }
          this.#playing = null;
          if (!video.visible) this.#unload(video);
          this.#prepareVideos();
        },
      },
      actions,
    );
    return view;
  }

  previewVideo(file, circle, transcript, save) {
    const { name, type: mime, size } = file;
    const presentation = circle ? 'circle' : undefined;
    const info = { name, mime, size, presentation };
    const source = file.recording ? file.url : file;
    const actions = { transcript, save, alreadySaved: Boolean(file.recording) };
    return this.createVideo(info, null, actions, source);
  }

  create(file, load, actions = {}) {
    if (isVideoFile(file)) return this.createVideo(file, load, actions);
    const box = document.createElement(VOICE_TAG);
    const voice = box.configure(file, load, {
      attach: () => this.#attachVoice(box),
      detach: () => this.#detachVoice(box),
      activate: () => {
        this.close();
        this.#active = box;
      },
      close: () => this.close(),
      showSpeedMenu: (anchor, player) => this.showSpeedMenu(anchor, player),
    });
    this.#specs.set(box, { file, load, settled: false, ...voice });
    const { transcript, menu } = actions;
    if (menu) box.querySelector('.voice-playback').append(menu);
    if (transcript) box.append(transcript.toggle, transcript.output);
    return box;
  }
}

export { captureNote, isNote, ChatMedia };
