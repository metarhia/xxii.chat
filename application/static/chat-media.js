import { MAX_FILE_SIZE } from './chat.js';
import { durationBytesOf, durationSlotOf } from './recording-webm.js';
import { createIcon } from './icons.js';
import { openInline } from './collection-dialog.js';
import { button, element } from './view.js';
import { timeText } from './recording-files.js';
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

const audioDuration = (blob, type, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) return void resolve(0);
    const audio = element('audio');
    const url = URL.createObjectURL(new Blob([blob], { type }));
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

const captureNote = (host, kind, { accept, trigger, language, notice }) => {
  let stream;
  let recorder;
  let clock;
  let release = () => {};
  let url;
  let file;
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
  const title = kind === 'circle' ? 'Video message' : 'Voice message';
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
    const status = element('p', '', 'Waiting for permission…');
    status.setAttribute('role', 'status');
    const time = element('span', 'voice-capture-time');
    time.setAttribute('aria-hidden', 'true');
    const stop = preview ? button('Stop') : null;
    const stopRecording = () => {
      if (recorder?.state !== 'recording') return;
      if (stop && document.activeElement === stop) {
        body.focus({ preventScroll: true });
      }
      ended = Date.now();
      clearInterval(clock);
      recorder.stop();
      status.textContent = voice ? 'Adding recording…' : 'Preparing preview…';
      if (stop) stop.disabled = true;
    };
    const attach = () => {
      if (!file) return;
      close();
      const data = { presentation: kind, waveform: peaksOf(samples) };
      accept(file, data);
    };
    const use = preview ? button('Attach recording', attach) : null;
    const label = trigger.title;
    const click = trigger.onclick;
    const icon = [...trigger.childNodes];
    const setLabel = (value) => {
      trigger.title = value;
      trigger.setAttribute('aria-label', value);
    };
    const fail = (message) => {
      if (voice) {
        close(true);
        notice(message);
      } else {
        status.textContent = message;
        stop.disabled = true;
      }
    };
    body.append(status);
    if (preview) {
      const controls = element('div', 'collection-toolbar');
      stop.onclick = stopRecording;
      stop.disabled = true;
      use.className = 'send';
      use.hidden = true;
      const cancel = button('Cancel', () => close(true));
      cancel.setAttribute('aria-label', 'Cancel recording');
      controls.append(stop, use, cancel);
      body.append(preview, controls);
    } else {
      body.append(time);
      setLabel('Cancel microphone request');
      trigger.onclick = (event) => {
        event.preventDefault();
        if (!recorder) close(true);
        else stopRecording();
      };
    }
    const start = async () => {
      const detection = language === '' ? audioLanguageStatus() : null;
      const mime = FORMATS[kind].find((type) =>
        globalThis.MediaRecorder.isTypeSupported(type),
      );
      if (!mime) throw new Error('This browser cannot record this media type');
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: kind === 'circle' ? camera : false,
      });
      const modelStatus = await detection;
      const detect = modelStatus === 'available';
      if (closed) return void clean();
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
        fail('Recording failed');
      };
      recorder.onstop = async () => {
        speech?.stop();
        clean();
        if (closed || failed) return;
        if (stop) stop.hidden = true;
        if (tooLarge || size === 0) {
          const message = tooLarge
            ? 'Recording exceeded 10 MB'
            : 'No media was recorded';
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
        file = new File(chunks, `${title}.${extensionOf(type)}`, { type });
        if (!preview) {
          const duration = elapsed / SECOND_MS;
          if (detect) {
            transcription = transcribe(file, { duration, signal }).then(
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
              }).then(transcriptResult, transcriptFailure);
            });
          }
          attached = true;
          close();
          const data = { presentation: kind, waveform: peaksOf(samples) };
          accept(file, data, transcription, speechController);
          return;
        }
        url = URL.createObjectURL(file);
        preview.srcObject = null;
        preview.src = url;
        preview.muted = false;
        preview.controls = true;
        preview.hidden = false;
        status.textContent = 'Preview your recording';
        use.hidden = false;
        if (body.contains(document.activeElement)) {
          use.focus({ preventScroll: true });
        }
      };
      if (kind === 'voice') {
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
          speech = recognize({ language: recognitionLanguage, track, signal });
          transcription = speech.result.then(
            transcriptResult,
            transcriptFailure,
          );
        } catch (error) {
          transcription = Promise.resolve(transcriptFailure(error));
        }
      }
      if (voice) {
        setLabel('Stop recording');
        trigger.replaceChildren(createIcon('stop'));
      } else {
        stop.disabled = false;
      }
      started = Date.now();
      status.textContent = 'Recording';
      time.textContent = '00:00';
      clock = setInterval(() => {
        const elapsed = Date.now() - started;
        if (voice) time.textContent = timeText(elapsed);
        else status.textContent = `Recording · ${Math.floor(elapsed / 1000)}s`;
        if (elapsed >= 60000) stopRecording();
      }, 250);
    };
    start().catch((error) => {
      clean();
      if (closed) return;
      fail(speechMessage(error) || 'Could not access the microphone or camera');
    });
    return () => {
      closed = true;
      if (!attached) speechController.abort();
      if (recorder?.state === 'recording') recorder.stop();
      clean();
      if (preview) {
        preview.pause();
        preview.srcObject = null;
        preview.removeAttribute('src');
      } else {
        trigger.onclick = click;
        trigger.replaceChildren(...icon);
        setLabel(label);
      }
      if (url) URL.revokeObjectURL(url);
    };
  };
  const close = openInline(host, title, build, trigger);
  if (kind === 'voice') trigger.focus({ preventScroll: true });
  return close;
};

const isNote = ({ presentation, mime }) =>
  (presentation === 'voice' && mime?.startsWith('audio/')) ||
  (presentation === 'circle' && mime?.startsWith('video/'));

const VOICE_TAG = 'xxii-voice-note';
const CIRCLE_TAG = 'xxii-circle-note';

const registerNotes = () => {
  const registry = globalThis.customElements;
  if (!registry || registry.get(VOICE_TAG)) return;

  class CircleNote extends globalThis.HTMLElement {
    #token = 0;
    #timer = 0;
    #url = '';
    #player = null;
    #status = null;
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

    get token() {
      return this.#token;
    }

    get url() {
      return this.#url;
    }

    waitForFile() {
      if (this.#status) this.#status.textContent = 'Waiting for video…';
    }

    retain(url) {
      if (this.#url) URL.revokeObjectURL(this.#url);
      this.#url = url;
      this.#player.src = url;
    }

    schedule(delay, run) {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(run, delay);
    }

    cancel() {
      clearTimeout(this.#timer);
      this.#timer = 0;
    }

    release() {
      this.#token++;
      clearTimeout(this.#timer);
      this.#timer = 0;
      const player = this.#player;
      if (player) {
        player.pause();
        player.removeAttribute('src');
        player.load();
      }
      if (this.#url) {
        URL.revokeObjectURL(this.#url);
        this.#url = '';
      }
      this.#hooks?.detach();
    }

    configure(file, startPlayback, hooks) {
      if (this.#player) return;
      this.#hooks = hooks;
      this.className = 'circle-note';
      const frame = element('div', 'circle-frame');
      const player = element('video');
      player.playsInline = true;
      player.preload = 'auto';
      player.setAttribute('aria-label', file.name);
      const status = element('span', 'muted', 'Loading video…');
      status.setAttribute('role', 'status');
      const play = button('', () => {
        if (!player.paused) return void player.pause();
        startPlayback(player);
        player.play().catch(() => {
          status.hidden = false;
          status.textContent = 'Could not play this video';
        });
      });
      play.className = 'circle-toggle';
      play.disabled = true;
      const paint = () => {
        const paused = player.paused;
        const label = paused ? 'Play video message' : 'Pause video message';
        play.setAttribute('aria-label', label);
        play.title = label;
        play.replaceChildren(createIcon(paused ? 'play' : 'pause'));
        frame.classList.toggle('playing', !paused);
      };
      paint();
      player.onloadedmetadata = () => {
        play.disabled = false;
      };
      player.onloadeddata = () => {
        status.hidden = true;
      };
      player.onerror = () => {
        play.disabled = true;
        status.hidden = false;
        status.textContent = 'Could not open this video';
      };
      player.onplay = player.onpause = player.onended = paint;
      frame.append(player, play);
      this.append(frame, status);
      this.#player = player;
      this.#status = status;
    }
  }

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
      seek.setAttribute('aria-label', 'Seek voice message');
      const time = element('span', 'note-time');
      timeline.append(wave, seek);
      track.append(timeline, time);
      const paintPlay = () => {
        const paused = player.paused || player.ended;
        const label = paused ? 'Play voice message' : 'Pause voice message';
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
        if (known) seek.setAttribute('aria-valuetext', `${at} of ${total}`);
        else seek.removeAttribute('aria-valuetext');
        const count = wave.children.length;
        for (let i = 0; i < count; i++) {
          wave.children[i].classList.toggle('played', i < fraction * count);
        }
      };
      let pending;
      const loadBlob = () => {
        pending ??= Promise.resolve(load(file)).finally(() => {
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
            status.textContent = 'Loading voice message…';
            const blob = await loadBlob();
            if (this.#active !== active || !this.isConnected) return;
            if (!blob) {
              throw new Error('Waiting for the file');
            }
            active.url = URL.createObjectURL(
              new Blob([blob], { type: file.mime }),
            );
            player.src = active.url;
          }
          await player.play();
          if (this.#active === active) status.textContent = '';
        } catch (error) {
          if (this.#active !== active) return;
          const message = active.url
            ? 'Could not play this voice message'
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
        const current = `${player.playbackRate}×`;
        const label = `Playback speed ${current}`;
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
        player.pause();
        player.removeAttribute('src');
        player.load();
        if (active.url) URL.revokeObjectURL(active.url);
        reset();
      };
      this.#api = { load: loadBlob, paintDuration };
      return this.#api;
    }
  }
  registry.define(VOICE_TAG, VoiceNote);
  registry.define(CIRCLE_TAG, CircleNote);
};

registerNotes();

class ChatMedia {
  #active = null;
  #playing = null;
  #circles = new Map();
  #voices = new Map();
  #specs = new WeakMap();
  #speedMenu = null;
  #speedAnchor = null;

  #observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const voice = this.#voices.get(target);
        if (voice) {
          voice.visible = isIntersecting;
          if (isIntersecting) this.loadVoiceDuration(voice);
          continue;
        }
        const circle = this.#circles.get(target);
        if (!circle) continue;
        circle.visible = isIntersecting;
        if (isIntersecting) this.loadCircle(circle);
        else circle.view.cancel();
      }
    },
    { rootMargin: '160px' },
  );

  close() {
    this.#speedMenu?.close();
    this.#speedAnchor = null;
    this.#playing?.pause();
    this.#playing = null;
    const active = this.#active;
    this.#active = null;
    active?.stopPlayback();
  }

  forget(row) {
    if (this.#active && row.contains(this.#active)) this.close();
    const notes = row.querySelectorAll('xxii-voice-note, xxii-circle-note');
    for (const box of notes) box.release();
  }

  #releaseMenu(node) {
    const anchor = this.#speedAnchor;
    if (!anchor || !node.contains(anchor)) return;
    this.#speedMenu?.close();
    this.#speedAnchor = null;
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

  #detachCircle(view) {
    const player = view.player;
    if (!player) return;
    if (this.#circles.has(player)) {
      this.#circles.delete(player);
      this.#observer.unobserve(player);
    }
    view.cancel();
    if (this.#playing === player) this.#playing = null;
  }

  #attachCircle(view) {
    const player = view.player;
    const spec = this.#specs.get(view);
    if (!player || !spec || view.url || this.#circles.has(player)) return;
    this.#circles.set(player, {
      view,
      player,
      file: spec.file,
      load: spec.load,
      visible: false,
      loading: false,
    });
    this.#observer.observe(player);
  }

  fileStored(checksum) {
    for (const voice of this.#voices.values()) {
      if (voice.file.checksum === checksum) this.loadVoiceDuration(voice);
    }
    for (const circle of this.#circles.values()) {
      if (circle.file.checksum === checksum) this.loadCircle(circle);
    }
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

  showSpeedMenu(anchor, player) {
    if (!this.#speedMenu) {
      const menu = element('div', 'menu note-speed-menu hidden');
      this.#speedMenu = new Menu(menu);
      document.body.append(menu);
    }
    if (anchor.getAttribute('aria-expanded') === 'true') {
      this.#speedMenu.close();
      this.#speedAnchor = null;
      return;
    }
    this.#speedAnchor = anchor;
    const items = PLAYBACK_RATES.map((rate) => ({
      kind: 'radio',
      label: `${rate}×`,
      checked: rate === player.playbackRate,
      rate,
    }));
    this.#speedMenu.open({
      anchor,
      items,
      label: 'Playback speed',
      placement: 'top',
      flip: false,
      sheet: false,
      keyboard: true,
      select: ({ rate }) => {
        if (!player.isConnected) return;
        player.defaultPlaybackRate = rate;
        player.playbackRate = rate;
      },
    });
  }

  async loadCircle(circle) {
    const { file, load, player, view } = circle;
    if (!circle.visible || circle.loading || view.url) return;
    if (!view.isConnected) return;
    const token = view.token;
    circle.loading = true;
    try {
      const blob = await load(file);
      if (view.token !== token || !this.#circles.has(player)) return;
      if (blob) {
        const url = URL.createObjectURL(new Blob([blob], { type: file.mime }));
        if (view.token !== token || !this.#circles.has(player)) {
          URL.revokeObjectURL(url);
          return;
        }
        view.retain(url);
        view.cancel();
        this.#circles.delete(player);
        this.#observer.unobserve(player);
        return;
      }
      view.waitForFile();
    } catch {
      if (view.token === token && this.#circles.has(player)) view.waitForFile();
    } finally {
      const current = view.token === token && this.#circles.has(player);
      if (current) circle.loading = false;
      const pending = current && !view.url && circle.visible;
      if (pending && view.isConnected) {
        view.schedule(1800, () => {
          const next = this.#circles.get(player);
          if (next) this.loadCircle(next);
        });
      }
    }
  }

  createCircle(file, load) {
    const view = document.createElement(CIRCLE_TAG);
    view.configure(
      file,
      (player) => {
        this.close();
        this.#playing = player;
      },
      {
        attach: () => this.#attachCircle(view),
        detach: () => this.#detachCircle(view),
      },
    );
    this.#specs.set(view, { file, load });
    this.#attachCircle(view);
    return view;
  }

  create(file, load) {
    if (file.presentation === 'circle') return this.createCircle(file, load);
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
    this.#attachVoice(box);
    return box;
  }
}

export { captureNote, isNote, ChatMedia };
