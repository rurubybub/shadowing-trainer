const DEFAULT_SCRIPT =
  "I used to think speaking English meant finding perfect words. But fluency is really about staying with the rhythm, even when the sentence is simple. Listen closely, follow the speaker, and let your voice keep moving.";

const SAMPLE_CHUNKS = [
  "I used to think speaking English",
  "meant finding perfect words.",
  "But fluency is really about staying with the rhythm,",
  "even when the sentence is simple.",
  "Listen closely, follow the speaker,",
  "and let your voice keep moving."
];

const state = {
  audioContext: null,
  referenceBuffer: null,
  userBuffer: null,
  sourceNode: null,
  mediaRecorder: null,
  mediaStream: null,
  recordingChunks: [],
  startedAt: 0,
  startedPerf: 0,
  animationFrame: 0,
  activeChunk: 0,
  speech: null,
  utteranceQueue: [],
  chunkTimers: [],
  isTraining: false,
  mode: "sync",
  speed: 1,
  delay: 0.6,
  sourceLabel: "内置语音",
  sourceType: "builtin",
  records: JSON.parse(localStorage.getItem("shadowingRecords") || "[]")
};

const els = {
  micStatus: document.getElementById("micStatus"),
  scriptInput: document.getElementById("scriptInput"),
  resetTextBtn: document.getElementById("resetTextBtn"),
  chunkList: document.getElementById("chunkList"),
  speedSelect: document.getElementById("speedSelect"),
  delaySelect: document.getElementById("delaySelect"),
  audioFileInput: document.getElementById("audioFileInput"),
  builtinAudioBtn: document.getElementById("builtinAudioBtn"),
  startBtn: document.getElementById("startBtn"),
  stopBtn: document.getElementById("stopBtn"),
  referenceWave: document.getElementById("referenceWave"),
  userWave: document.getElementById("userWave"),
  timeline: document.getElementById("timeline"),
  playhead: document.getElementById("playhead"),
  feedbackList: document.getElementById("feedbackList"),
  audioSourceLabel: document.getElementById("audioSourceLabel"),
  accuracyMetric: document.getElementById("accuracyMetric"),
  flowMetric: document.getElementById("flowMetric"),
  delayMetric: document.getElementById("delayMetric"),
  historyList: document.getElementById("historyList"),
  clearHistoryBtn: document.getElementById("clearHistoryBtn")
};

function getAudioContext() {
  if (!state.audioContext) {
    state.audioContext = new (window.AudioContext || window.webkitAudioContext)();
  }
  return state.audioContext;
}

function splitIntoChunks(text) {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  return normalized
    .split(/(?<=[,.!?;:])\s+|\s+(?=(?:and|but|because|when|while|even|that)\b)/i)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
}

function estimateTimings(chunks, duration) {
  const weights = chunks.map((chunk) => Math.max(1, chunk.split(/\s+/).length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = 0;
  return chunks.map((chunk, index) => {
    const segmentDuration = index === chunks.length - 1
      ? Math.max(0.6, duration - cursor)
      : Math.max(0.6, (duration * weights[index]) / total);
    const timing = { text: chunk, start: cursor, end: Math.min(duration, cursor + segmentDuration) };
    cursor += segmentDuration;
    return timing;
  });
}

function renderChunks() {
  const chunks = splitIntoChunks(els.scriptInput.value);
  els.chunkList.innerHTML = "";
  chunks.forEach((chunk, index) => {
    const item = document.createElement("div");
    item.className = `chunk ${index === state.activeChunk ? "active" : ""}`;
    item.innerHTML = `<div>${escapeHtml(chunk)}</div><small>Chunk ${index + 1}</small>`;
    els.chunkList.appendChild(item);
  });
  renderTimeline();
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  }[char]));
}

function renderTimeline() {
  [...els.timeline.querySelectorAll(".cue")].forEach((node) => node.remove());
  const duration = getReferenceDuration();
  const chunks = splitIntoChunks(els.scriptInput.value);
  estimateTimings(chunks, duration).forEach((chunk) => {
    const cue = document.createElement("div");
    cue.className = `cue ${state.mode === "delay" ? "delay" : ""}`;
    const start = state.mode === "delay" ? chunk.start + state.delay : chunk.start;
    cue.style.left = `${(start / duration) * 100}%`;
    cue.style.width = `${Math.max(2, ((chunk.end - chunk.start) / duration) * 100)}%`;
    els.timeline.appendChild(cue);
  });
}

function getReferenceDuration() {
  if (state.referenceBuffer) return state.referenceBuffer.duration / state.speed;
  const words = els.scriptInput.value.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(5, words * 0.42 / state.speed);
}

async function makeToneReference() {
  const context = getAudioContext();
  const chunks = splitIntoChunks(els.scriptInput.value);
  const duration = getReferenceDuration();
  const sampleRate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.ceil(duration * sampleRate), sampleRate);
  const data = buffer.getChannelData(0);
  const timings = estimateTimings(chunks.length ? chunks : SAMPLE_CHUNKS, duration);

  timings.forEach((chunk, index) => {
    const start = Math.floor(chunk.start * sampleRate);
    const end = Math.floor(chunk.end * sampleRate);
    const frequency = 170 + (index % 4) * 28;
    for (let i = start; i < end && i < data.length; i += 1) {
      const t = i / sampleRate;
      const local = (i - start) / Math.max(1, end - start);
      const envelope = Math.sin(local * Math.PI);
      const syllablePulse = 0.55 + 0.45 * Math.sin(t * 24);
      data[i] = Math.sin(t * frequency * Math.PI * 2) * 0.18 * envelope * syllablePulse;
    }
  });

  state.referenceBuffer = buffer;
  state.sourceLabel = "内置语音";
  state.sourceType = "builtin";
  els.audioSourceLabel.textContent = state.sourceLabel;
  drawWaveform(els.referenceWave, state.referenceBuffer, "#3b6d8f");
}

async function loadAudioFile(file) {
  const context = getAudioContext();
  const arrayBuffer = await file.arrayBuffer();
  state.referenceBuffer = await context.decodeAudioData(arrayBuffer);
  state.sourceLabel = file.name;
  state.sourceType = "file";
  els.audioSourceLabel.textContent = file.name;
  drawWaveform(els.referenceWave, state.referenceBuffer, "#3b6d8f");
  renderTimeline();
}

function drawWaveform(canvas, buffer, color, markers = []) {
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#fbfcfa";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#dfe4dc";
  ctx.beginPath();
  ctx.moveTo(0, height / 2);
  ctx.lineTo(width, height / 2);
  ctx.stroke();

  if (!buffer) {
    ctx.fillStyle = "#687069";
    ctx.fillText("暂无录音", 18, 32);
    return;
  }

  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / width));
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 0; x < width; x += 1) {
    let min = 1;
    let max = -1;
    const start = x * step;
    for (let i = 0; i < step && start + i < data.length; i += 1) {
      const value = data[start + i];
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    ctx.moveTo(x, (1 + min) * height / 2);
    ctx.lineTo(x, (1 + max) * height / 2);
  }
  ctx.stroke();

  markers.forEach((marker) => {
    ctx.fillStyle = marker.color || "rgba(183, 75, 75, 0.32)";
    ctx.fillRect(marker.x * width, 0, Math.max(3, marker.w * width), height);
  });
}

function pickRecorderOptions() {
  if (!window.MediaRecorder) {
    throw new Error("这个浏览器不支持 MediaRecorder 录音 API，请换 Safari / Chrome / Edge 的最新版本。");
  }

  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/aac"
  ];
  const mimeType = candidates.find((type) => MediaRecorder.isTypeSupported?.(type));
  return mimeType ? { mimeType } : {};
}

function explainStartError(error) {
  if (!window.isSecureContext) {
    return "当前页面不是安全 HTTPS 环境，手机浏览器会禁止麦克风。请使用 GitHub Pages 的 https 链接打开。";
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return "这个浏览器不支持网页麦克风录音。请用手机 Safari、Chrome 或 Edge 打开。";
  }
  if (!window.MediaRecorder) {
    return "这个浏览器可以授权麦克风，但不支持网页录音编码。请升级浏览器或换 Safari / Chrome / Edge。";
  }
  if (error?.name === "NotAllowedError") {
    return "麦克风权限被拒绝。请在浏览器地址栏的网站设置里把麦克风改为允许。";
  }
  if (error?.name === "NotFoundError") {
    return "没有检测到可用麦克风。请检查系统麦克风权限。";
  }
  if (error?.name === "NotReadableError") {
    return "麦克风被其他应用占用，关闭正在录音/通话的应用后再试。";
  }
  return `无法开始录音：${error?.message || error?.name || "未知错误"}`;
}

async function startTraining() {
  const context = getAudioContext();
  await context.resume();
  if (!state.referenceBuffer) await makeToneReference();

  state.mode = document.querySelector("input[name='mode']:checked").value;
  state.speed = Number(els.speedSelect.value);
  state.delay = Number(els.delaySelect.value);
  state.activeChunk = 0;
  state.isTraining = true;
  renderChunks();
  clearFeedback("正在请求麦克风权限。");

  let stream;
  try {
    const recorderOptions = pickRecorderOptions();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    });
    state.mediaStream = stream;
    state.recordingChunks = [];
    state.mediaRecorder = new MediaRecorder(stream, recorderOptions);
    state.mediaRecorder.ondataavailable = (event) => {
      if (event.data.size) state.recordingChunks.push(event.data);
    };
    state.mediaRecorder.onstop = finishRecording;
    state.mediaRecorder.start(250);
    els.micStatus.textContent = "正在录音";
    clearFeedback("录音中：跟着原音保持节奏即可。");
  } catch (error) {
    state.isTraining = false;
    stream?.getTracks().forEach((track) => track.stop());
    throw new Error(explainStartError(error));
  }

  playReference();
  els.startBtn.disabled = true;
  els.stopBtn.disabled = false;
  state.startedPerf = performance.now();
  animatePlayhead();
}

function playReference() {
  stopReference();
  if (state.sourceType === "builtin") {
    playSpeechReference();
    return;
  }

  if (state.mode === "chunk") {
    playBufferedChunks();
    return;
  }

  const context = getAudioContext();
  const source = context.createBufferSource();
  source.buffer = state.referenceBuffer;
  source.playbackRate.value = state.speed;
  source.connect(context.destination);
  state.sourceNode = source;
  state.startedAt = context.currentTime;
  source.start();
}

function playBufferedChunks() {
  const context = getAudioContext();
  const chunks = splitIntoChunks(els.scriptInput.value);
  const timings = estimateTimings(chunks, state.referenceBuffer.duration);
  let delayCursor = 0;

  timings.forEach((timing) => {
    const timer = window.setTimeout(() => {
      if (!state.isTraining) return;
      const source = context.createBufferSource();
      source.buffer = state.referenceBuffer;
      source.playbackRate.value = state.speed;
      source.connect(context.destination);
      state.sourceNode = source;
      source.start(0, timing.start, Math.max(0.2, timing.end - timing.start));
    }, delayCursor * 1000);
    state.chunkTimers.push(timer);
    delayCursor += ((timing.end - timing.start) / state.speed) + 0.55;
  });
}

function playSpeechReference() {
  window.speechSynthesis.cancel();
  const chunks = splitIntoChunks(els.scriptInput.value);
  const queue = state.mode === "chunk" ? chunks : [els.scriptInput.value];
  state.utteranceQueue = queue.slice();

  const speakNext = () => {
    if (!state.isTraining || !state.utteranceQueue.length) return;
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
      playToneReference();
      clearFeedback("当前手机浏览器不能播放内置英文语音，已改用节奏音兜底。建议导入真实英文音频练习。", "warning");
      return;
    }
    const text = state.utteranceQueue.shift();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-US";
    utterance.rate = state.speed;
    utterance.onend = () => {
      if (state.mode === "chunk" && state.utteranceQueue.length) {
        const timer = window.setTimeout(speakNext, 550);
        state.chunkTimers.push(timer);
      }
    };
    state.speech = utterance;
    window.speechSynthesis.speak(utterance);
  };

  speakNext();
}

function playToneReference() {
  const context = getAudioContext();
  const source = context.createBufferSource();
  source.buffer = state.referenceBuffer;
  source.playbackRate.value = state.speed;
  source.connect(context.destination);
  state.sourceNode = source;
  source.start();
}

function stopReference() {
  state.chunkTimers.forEach((timer) => window.clearTimeout(timer));
  state.chunkTimers = [];
  if (state.sourceNode) {
    try {
      state.sourceNode.stop();
    } catch (_) {
      // Already stopped.
    }
    state.sourceNode.disconnect();
    state.sourceNode = null;
  }
  if (state.speech) {
    window.speechSynthesis.cancel();
    state.speech = null;
  }
  state.utteranceQueue = [];
}

function stopTraining() {
  state.isTraining = false;
  stopReference();
  window.cancelAnimationFrame(state.animationFrame);
  if (state.mediaRecorder && state.mediaRecorder.state !== "inactive") {
    state.mediaRecorder.stop();
  }
  if (state.mediaStream) {
    state.mediaStream.getTracks().forEach((track) => track.stop());
    state.mediaStream = null;
  }
  els.startBtn.disabled = false;
  els.stopBtn.disabled = true;
  els.micStatus.textContent = "分析录音中";
}

async function finishRecording() {
  const context = getAudioContext();
  const blob = new Blob(state.recordingChunks, { type: state.mediaRecorder.mimeType || "audio/webm" });
  if (!blob.size) {
    els.micStatus.textContent = "录音为空";
    clearFeedback("浏览器没有返回录音数据。请刷新页面后重试，或换 Safari / Chrome / Edge。", "bad");
    return;
  }
  const arrayBuffer = await blob.arrayBuffer();
  try {
    state.userBuffer = await context.decodeAudioData(arrayBuffer);
    const result = analyzeAttempt(state.referenceBuffer, state.userBuffer);
    drawWaveform(els.userWave, state.userBuffer, "#2f7d57", result.markers);
    updateMetrics(result);
    saveRecord(result);
    renderHistory();
    els.micStatus.textContent = "录音完成";
  } catch (error) {
    els.micStatus.textContent = "录音解析失败";
    clearFeedback("浏览器没有成功解析本次录音，请换用 Chrome 或 Edge 再试。", "bad");
  }
}

function animatePlayhead() {
  const duration = getReferenceDuration();
  const elapsed = (performance.now() - state.startedPerf) / 1000;
  const progress = Math.min(1, elapsed / duration);
  els.playhead.style.left = `${progress * 100}%`;

  const chunks = splitIntoChunks(els.scriptInput.value);
  const timings = estimateTimings(chunks, duration);
  const active = timings.findIndex((item) => elapsed >= item.start && elapsed <= item.end);
  if (active >= 0 && active !== state.activeChunk) {
    state.activeChunk = active;
    renderChunks();
  }

  if (progress < 1 && state.isTraining) {
    state.animationFrame = requestAnimationFrame(animatePlayhead);
  } else if (progress >= 1 && state.mediaRecorder && state.mediaRecorder.state === "recording") {
    stopTraining();
  }
}

function analyzeAttempt(referenceBuffer, userBuffer) {
  const referenceEnvelope = envelope(referenceBuffer);
  const userEnvelope = envelope(userBuffer);
  const offset = findOffset(referenceEnvelope.values, userEnvelope.values, referenceEnvelope.frameSeconds);
  const pauseRatio = countQuietFrames(userEnvelope.values) / Math.max(1, userEnvelope.values.length);
  const targetDuration = referenceBuffer.duration / state.speed;
  const userDuration = userBuffer.duration;
  const durationRatio = Math.min(targetDuration, userDuration) / Math.max(targetDuration, userDuration);
  const offsetPenalty = Math.min(35, Math.abs(offset) * 18);
  const pausePenalty = Math.min(30, pauseRatio * 45);
  const accuracy = Math.max(35, Math.round(100 - offsetPenalty - pausePenalty - Math.abs(1 - durationRatio) * 28));
  const flow = Math.max(30, Math.round(accuracy * 0.55 + durationRatio * 35 + (1 - Math.min(1, pauseRatio)) * 10));
  const markers = buildMarkers(userEnvelope.values, userBuffer.duration, offset, targetDuration);
  const feedback = buildFeedback(offset, pauseRatio, durationRatio, markers.length);

  return {
    accuracy,
    flow,
    offset,
    pauseRatio,
    durationRatio,
    markers,
    feedback
  };
}

function envelope(buffer, frameSeconds = 0.04) {
  const data = buffer.getChannelData(0);
  const frameSize = Math.max(1, Math.floor(buffer.sampleRate * frameSeconds));
  const values = [];
  for (let i = 0; i < data.length; i += frameSize) {
    let sum = 0;
    for (let j = 0; j < frameSize && i + j < data.length; j += 1) {
      sum += data[i + j] * data[i + j];
    }
    values.push(Math.sqrt(sum / frameSize));
  }
  const max = Math.max(...values, 0.001);
  return { values: values.map((value) => value / max), frameSeconds };
}

function findOffset(reference, user, frameSeconds) {
  const maxLag = Math.floor(2 / frameSeconds);
  let bestLag = 0;
  let bestScore = -Infinity;
  for (let lag = -maxLag; lag <= maxLag; lag += 1) {
    let score = 0;
    let count = 0;
    for (let i = 0; i < reference.length; i += 1) {
      const userIndex = i + lag;
      if (userIndex >= 0 && userIndex < user.length) {
        score += reference[i] * user[userIndex];
        count += 1;
      }
    }
    const normalized = count ? score / count : -Infinity;
    if (normalized > bestScore) {
      bestScore = normalized;
      bestLag = lag;
    }
  }
  return bestLag * frameSeconds;
}

function countQuietFrames(values) {
  return values.filter((value) => value < 0.08).length;
}

function buildMarkers(values, duration, offset, targetDuration) {
  const markers = [];
  let quietStart = null;
  values.forEach((value, index) => {
    if (value < 0.06 && quietStart === null) quietStart = index;
    if ((value >= 0.06 || index === values.length - 1) && quietStart !== null) {
      const length = index - quietStart;
      const seconds = (length / values.length) * duration;
      if (seconds > 0.38) {
        markers.push({
          x: quietStart / values.length,
          w: Math.max(0.01, length / values.length),
          color: "rgba(183, 75, 75, 0.25)"
        });
      }
      quietStart = null;
    }
  });
  if (Math.abs(offset) > 0.25) {
    markers.push({
      x: Math.min(0.96, Math.abs(offset) / Math.max(targetDuration, duration)),
      w: 0.018,
      color: "rgba(183, 121, 31, 0.35)"
    });
  }
  return markers;
}

function buildFeedback(offset, pauseRatio, durationRatio, markerCount) {
  const items = [];
  if (Math.abs(offset) <= 0.25) {
    items.push({ level: "ok", title: "节奏贴合", text: "你的进入时机接近原音，适合继续提高语流连贯度。" });
  } else if (offset > 0) {
    items.push({ level: "warning", title: "整体偏慢", text: `平均晚进入约 ${Math.abs(offset).toFixed(2)} 秒。` });
  } else {
    items.push({ level: "warning", title: "整体偏快", text: `平均提前约 ${Math.abs(offset).toFixed(2)} 秒。` });
  }
  if (pauseRatio > 0.38) {
    items.push({ level: "bad", title: "停顿偏多", text: "录音里出现较多静音段，建议降低速度或使用 chunk 模式。" });
  }
  if (durationRatio < 0.82) {
    items.push({ level: "bad", title: "疑似漏词", text: "你的跟读长度明显短于原音，可能有漏词、吞句或跳读。" });
  } else if (durationRatio > 0.82 && durationRatio < 0.92) {
    items.push({ level: "warning", title: "长度错位", text: "你的跟读长度和原音略有差距，注意不要在句尾拖慢。" });
  }
  if (markerCount > 0) {
    items.push({ level: "warning", title: "已标记波形", text: "红色区域表示疑似停顿，黄色区域表示时间错位。" });
  }
  return items;
}

function updateMetrics(result) {
  els.accuracyMetric.textContent = `${result.accuracy}%`;
  els.flowMetric.textContent = result.flow;
  els.delayMetric.textContent = `${result.offset >= 0 ? "+" : ""}${result.offset.toFixed(2)}s`;
  els.feedbackList.innerHTML = result.feedback.map((item) => (
    `<div class="feedback-item ${item.level === "bad" ? "bad" : item.level === "warning" ? "warning" : ""}">
      <strong>${item.title}</strong>
      <div>${item.text}</div>
    </div>`
  )).join("");
}

function clearFeedback(text, level = "ok") {
  els.feedbackList.innerHTML = `<div class="feedback-item ${level}"><strong>状态</strong><div>${text}</div></div>`;
}

function saveRecord(result) {
  const record = {
    id: Date.now(),
    date: new Date().toLocaleString("zh-CN"),
    mode: state.mode,
    accuracy: result.accuracy,
    flow: result.flow,
    offset: result.offset
  };
  state.records = [record, ...state.records].slice(0, 20);
  localStorage.setItem("shadowingRecords", JSON.stringify(state.records));
}

function renderHistory() {
  if (!state.records.length) {
    els.historyList.innerHTML = `<div class="history-item"><span>还没有训练记录</span></div>`;
    return;
  }
  els.historyList.innerHTML = state.records.map((record) => (
    `<div class="history-item">
      <strong>${record.date}</strong>
      <span>${modeLabel(record.mode)}</span>
      <span>正确率 ${record.accuracy}%</span>
      <span>Flow ${record.flow}</span>
      <span>${record.offset >= 0 ? "+" : ""}${record.offset.toFixed(2)}s</span>
    </div>`
  )).join("");
}

function modeLabel(mode) {
  return {
    sync: "同步",
    delay: "延迟",
    chunk: "Chunk"
  }[mode] || mode;
}

function speakBuiltinVoice() {
  if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
    playToneReference();
    clearFeedback("当前浏览器不支持内置英文语音，已播放节奏音兜底。建议导入真实英文音频。", "warning");
    return;
  }

  window.speechSynthesis.cancel();
  let started = false;
  const utterance = new SpeechSynthesisUtterance(els.scriptInput.value);
  utterance.lang = "en-US";
  utterance.rate = Number(els.speedSelect.value);
  utterance.onstart = () => {
    started = true;
    els.micStatus.textContent = "正在播放内置语音";
  };
  utterance.onerror = () => {
    playToneReference();
    clearFeedback("内置英文语音播放失败，已播放节奏音兜底。建议导入真实英文音频。", "warning");
  };
  utterance.onend = () => {
    if (els.micStatus.textContent === "正在播放内置语音") {
      els.micStatus.textContent = "麦克风待授权";
    }
  };
  state.speech = utterance;
  window.speechSynthesis.speak(utterance);

  window.setTimeout(() => {
    if (!started && !window.speechSynthesis.speaking) {
      playToneReference();
      clearFeedback("手机浏览器没有启动内置英文语音，已播放节奏音兜底。建议导入真实英文音频。", "warning");
    }
  }, 900);
}

function bindEvents() {
  els.scriptInput.value = DEFAULT_SCRIPT;
  els.scriptInput.addEventListener("input", () => {
    renderChunks();
    if (state.sourceType === "builtin") {
      makeToneReference();
    } else {
      renderTimeline();
    }
  });
  els.resetTextBtn.addEventListener("click", () => {
    els.scriptInput.value = DEFAULT_SCRIPT;
    renderChunks();
    makeToneReference();
  });
  document.querySelectorAll("input[name='mode']").forEach((input) => {
    input.addEventListener("change", () => {
      state.mode = input.value;
      renderTimeline();
    });
  });
  els.speedSelect.addEventListener("change", () => {
    state.speed = Number(els.speedSelect.value);
    renderTimeline();
  });
  els.delaySelect.addEventListener("change", () => {
    state.delay = Number(els.delaySelect.value);
    renderTimeline();
  });
  els.audioFileInput.addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (file) loadAudioFile(file);
  });
  els.builtinAudioBtn.addEventListener("click", async () => {
    await makeToneReference();
    speakBuiltinVoice();
  });
  els.startBtn.addEventListener("click", () => {
    startTraining().catch((error) => {
      els.micStatus.textContent = "麦克风不可用";
      clearFeedback(error.message, "bad");
      els.startBtn.disabled = false;
      els.stopBtn.disabled = true;
    });
  });
  els.stopBtn.addEventListener("click", stopTraining);
  els.clearHistoryBtn.addEventListener("click", () => {
    state.records = [];
    localStorage.setItem("shadowingRecords", "[]");
    renderHistory();
  });
}

async function init() {
  bindEvents();
  renderChunks();
  drawWaveform(els.userWave, null, "#2f7d57");
  renderHistory();
  if (!navigator.mediaDevices?.getUserMedia) {
    els.micStatus.textContent = "浏览器不支持录音";
  }
  await makeToneReference();
}

init();
