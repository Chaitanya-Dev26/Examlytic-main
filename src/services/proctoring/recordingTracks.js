/**
 * One steady track for the exam recording, fed from whichever screen share
 * (or microphone) is live right now.
 *
 * The browser's recorder can't switch to a new track mid-recording: if the
 * student stops sharing and shares again, a recorder on the old share's copy
 * keeps a frozen frame for the rest of the exam. So the recorder records a
 * generated track instead, and each new share is plugged into it
 * (setSource). Between shares the recording simply holds still.
 *
 * Uses MediaStreamTrackProcessor / MediaStreamTrackGenerator (Chrome and
 * Edge, the browsers the device check allows). Where they're missing,
 * switchableTracksSupported() is false and the page records a plain copy
 * of the share, as before.
 *
 * Pure module (no React / Vite / Supabase) so node --test can load it.
 */

function defaultEnv() {
  const g = typeof globalThis !== 'undefined' ? globalThis : {};
  return { Processor: g.MediaStreamTrackProcessor, Generator: g.MediaStreamTrackGenerator };
}

/** Can this browser feed a recording from a changing source? */
export function switchableTracksSupported(env = defaultEnv()) {
  return typeof env.Processor === 'function' && typeof env.Generator === 'function';
}

/**
 * kind: 'video' | 'audio'. Returns { track, setSource(track) -> boolean,
 * hasSource(), stop() } or null when the browser can't do it.
 */
export function createSwitchableTrack(kind, env = defaultEnv()) {
  if (!switchableTracksSupported(env)) return null;
  const generator = new env.Generator({ kind });
  const writer = generator.writable.getWriter();
  let source = null; // our own copy of the current source track
  let reader = null;
  let turn = 0; // which source the running pump belongs to
  let stopped = false;

  const dropSource = () => {
    turn += 1;
    if (reader) {
      reader.cancel().catch(() => {});
      reader = null;
    }
    if (source) {
      try { source.stop(); } catch { /* already stopped */ }
      source = null;
    }
  };

  // Copy frames from the source to the generated track until the source ends
  // or is replaced. Every frame is either written (the writer closes it) or
  // closed here, so none leak.
  const pump = async (myTurn, myReader) => {
    for (;;) {
      let chunk;
      try {
        chunk = await myReader.read();
      } catch {
        return; // source ended or cancelled
      }
      if (chunk.done) return;
      const frame = chunk.value;
      if (myTurn !== turn || stopped) {
        frame?.close?.();
        return;
      }
      try {
        await writer.write(frame);
      } catch {
        frame?.close?.();
        return;
      }
    }
  };

  return {
    track: generator,
    /** Feed from this track from now on (null = hold still). */
    setSource(track) {
      if (stopped) return false;
      dropSource();
      if (!track || track.readyState !== 'live') return false;
      try {
        source = track.clone();
        reader = new env.Processor({ track: source }).readable.getReader();
      } catch {
        dropSource();
        return false;
      }
      void pump(turn, reader);
      return true;
    },
    hasSource() {
      return Boolean(source) && source.readyState === 'live';
    },
    stop() {
      if (stopped) return;
      stopped = true;
      dropSource();
      writer.close().catch(() => {});
      try { generator.stop(); } catch { /* already stopped */ }
    },
  };
}
