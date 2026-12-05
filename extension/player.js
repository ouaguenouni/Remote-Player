// Runs in Chrome's isolated world, only in frames of the connected tab.
(() => {
  if (globalThis.remotePlayerPort) return;
  const port = chrome.runtime.connect({ name: "remote-player-video" });
  globalThis.remotePlayerPort = port;
  const lifecycle = new AbortController();
  const videos = new Map();
  const roots = new WeakSet();
  let serial = 0;
  let selected = null;
  let timer;
  let rescanAt = 0;

  function playback(video) {
    return {
      paused: video.paused || video.ended,
      position: Number.isFinite(video.duration) ? video.currentTime : null,
      rate: video.playbackRate
    };
  }

  function score(video, info) {
    if (!video.isConnected || !(video.currentSrc || video.src || video.srcObject || video.querySelector("source[src]"))) return -1;
    const r = video.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(video).visibility === "hidden") return -1;
    const w = Math.max(0, Math.min(innerWidth, r.right) - Math.max(0, r.left));
    const h = Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top));
    const area = Math.min(w * h, r.width * r.height * (info.visibleRatio ?? 1));
    let value = area + (video.controls ? 2 : 1);
    if (info.touched && (area > 0 || !video.paused)) value += 4e12 + info.touched;
    if (document.fullscreenElement?.contains(video) || document.pictureInPictureElement === video) value += 8e12;
    return value;
  }

  function report(changedVideo) {
    if (lifecycle.signal.aborted) return;
    let best = null;
    let bestScore = -1;
    for (const [video, info] of videos) {
      if (!video.isConnected) {
        visibility.unobserve(video);
        info.events.abort();
        info.prompt?.remove();
        videos.delete(video);
        continue;
      }
      const value = score(video, info);
      if (value > bestScore) {
        best = video;
        bestScore = value;
      }
    }
    if (!selected && !best) return;
    if (selected !== best && selected) clearPrompt(videos.get(selected));
    selected = best;
    const info = videos.get(best);
    port.postMessage(best ? {
      id: info.id, score: bestScore, playback: playback(best),
      moving: !best.paused && !best.seeking && best.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA,
      blocked: Boolean(info.failure), changed: changedVideo === best
    } : { id: null });
  }

  function clearPrompt(info) {
    if (!info) return;
    info.prompt?.remove();
    info.prompt = null;
    info.failure = null;
  }

  function showPlayPrompt(video, info) {
    if (info.prompt || !video.isConnected) return;
    const host = document.createElement("div");
    host.style.cssText = "all: initial !important; position: fixed !important; bottom: 18px !important; left: 50% !important; transform: translateX(-50%) !important; z-index: 2147483647 !important;";
    const button = document.createElement("button");
    button.textContent = info.failure === "NotAllowedError" ? "▶  Rejoindre la lecture" : "▶  Réessayer la lecture";
    button.title = "Remote Player · Autoriser la lecture sur cet appareil";
    button.style.cssText = "background:#30275e;color:white;border:1px solid #afa4ef;border-radius:20px;padding:10px 16px;font:600 14px system-ui;cursor:pointer;white-space:nowrap;box-shadow:0 2px 12px #0005";
    host.attachShadow({ mode: "closed" }).append(button);
    button.addEventListener("click", event => {
      if (!event.isTrusted) return;
      clearPrompt(info);
      // This gesture supplies Chrome's playback permission inside the player's frame.
      apply(video, info, info.desired, false);
    });
    (document.fullscreenElement || document.body || document.documentElement).append(host);
    info.prompt = host;
  }

  function targetPosition(video, desired) {
    if (desired.position === null || video.duration === Infinity) return null;
    let target = desired.position;
    if (!desired.paused) target += Math.max(0, performance.now() - desired.at) / 1000 * desired.rate;
    if (Number.isFinite(video.duration)) target = Math.min(target, video.duration);
    const ranges = video.seekable;
    if (!ranges.length) return target;
    let nearest = ranges.start(0);
    for (let i = 0; i < ranges.length; i++) {
      const start = ranges.start(i), end = ranges.end(i);
      if (target >= start && target <= end) return target;
      for (const edge of [start, end]) if (Math.abs(target - edge) < Math.abs(target - nearest)) nearest = edge;
    }
    return nearest;
  }

  function apply(video, info, desired, gentle) {
    if (!desired) return;
    info.desired = desired;
    const expect = (type, value) => info.expected.set(type, { value, at: performance.now() });
    const position = targetPosition(video, desired);
    if (position !== null && Math.abs(video.currentTime - position) > (gentle ? 1 : 0.12)) {
      expect("seeked", position);
      try { video.currentTime = position; } catch { info.expected.delete("seeked"); }
    }
    if (video.playbackRate !== desired.rate) {
      expect("ratechange", desired.rate);
      try { video.playbackRate = desired.rate; } catch { info.expected.delete("ratechange"); }
    }
    if (desired.paused) {
      clearPrompt(info);
      if (!video.paused) {
        expect("pause", true);
        video.pause();
      }
    } else if (video.paused && !info.failure) {
      expect("play", true);
      video.play().catch(error => {
        if (error.name === "AbortError" || info.desired?.paused || !video.paused || !video.isConnected || lifecycle.signal.aborted) return;
        info.expected.delete("play");
        info.failure = error.name;
        showPlayPrompt(video, info);
        report();
      });
    }
    report();
  }

  function onMediaEvent(event, video, info) {
    const type = event.type;
    if (type === "loadedmetadata") {
      if (info.pendingMetadata && info.desired) {
        info.pendingMetadata = false;
        apply(video, info, info.desired, false);
      } else report();
      return;
    }
    if (type === "emptied") {
      info.id = ++serial;
      info.touched = 0;
      info.expected.clear();
      info.desired = null;
      info.pendingMetadata = false;
      clearPrompt(info);
      report();
      return;
    }
    if (type === "play") clearPrompt(info);
    const expected = info.expected.get(type);
    info.expected.delete(type);
    // Media events are asynchronous. Consume the matching effect, while letting
    // an immediate opposite click or a different seek travel back to the peer.
    let remote = Boolean(expected);
    if (expected && type === "seeked") {
      const elapsed = video.paused ? 0 : (performance.now() - expected.at) / 1000 * video.playbackRate;
      remote = Math.abs(video.currentTime - expected.value) <= Math.min(2, 0.4 + elapsed);
    }
    if (expected && type === "ratechange") remote = video.playbackRate === expected.value;
    const obsolete = (type === "play" && video.paused) || (type === "pause" && !video.paused);
    report(remote || obsolete ? null : video);
  }

  function discover(node) {
    if (node instanceof HTMLVideoElement && !videos.has(node)) {
      const info = { id: ++serial, touched: 0, events: new AbortController(), expected: new Map() };
      videos.set(node, info);
      visibility.observe(node);
      for (const type of ["play", "pause", "seeked", "ratechange", "loadedmetadata", "emptied"]) {
        node.addEventListener(type, event => onMediaEvent(event, node, info), { signal: info.events.signal });
      }
    }
    if (node instanceof HTMLElement && (node.shadowRoot || node.localName === "div" || node.localName.includes("-"))) {
      const root = node.shadowRoot || chrome.dom.openOrClosedShadowRoot(node);
      if (root) observe(root);
    }
  }

  function scan(node) {
    discover(node);
    for (const child of node.querySelectorAll("*")) discover(child);
  }

  const visibility = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const info = videos.get(entry.target);
      if (info) info.visibleRatio = entry.intersectionRatio;
    }
    report();
  }, { threshold: [0, 0.01, 0.25, 0.5, 0.75, 1] });

  const observer = new MutationObserver(records => {
    const count = videos.size;
    for (const record of records) {
      for (const node of record.addedNodes) if (node.nodeType === Node.ELEMENT_NODE) scan(node);
    }
    if (count !== videos.size || (selected && !selected.isConnected)) report();
  });

  function observe(root) {
    if (!roots.has(root)) {
      roots.add(root);
      observer.observe(root, { subtree: true, childList: true });
    }
    scan(root);
  }

  document.addEventListener("pointerdown", event => {
    if (!event.isTrusted) return;
    for (const node of event.composedPath()) discover(node);
    for (const [video, info] of videos) {
      const r = video.getBoundingClientRect();
      if (event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom) {
        info.touched = Date.now();
      }
    }
    report();
  }, { capture: true, signal: lifecycle.signal });

  port.onMessage.addListener(message => {
    if (message.type !== "apply" || !selected) return;
    const info = videos.get(selected);
    if (info.id !== message.id) return;
    const desired = { ...message.playback, at: performance.now() };
    if (!desired.paused && desired.position !== null) desired.position += message.latency * desired.rate;
    info.pendingMetadata = selected.readyState === HTMLMediaElement.HAVE_NOTHING;
    apply(selected, info, desired, message.gentle);
  });
  port.onDisconnect.addListener(() => {
    lifecycle.abort();
    visibility.disconnect();
    observer.disconnect();
    clearInterval(timer);
    for (const info of videos.values()) {
      info.events.abort();
      clearPrompt(info);
    }
    videos.clear();
    delete globalThis.remotePlayerPort;
  });
  observe(document);
  report();
  timer = setInterval(() => {
    // Also find shadow roots attached after their host was inserted.
    if (performance.now() >= rescanAt) {
      scan(document);
      rescanAt = performance.now() + (selected ? 30_000 : 5000);
    }
    report();
  }, 1500);
})();
