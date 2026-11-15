// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
      // ------------------------------------------------------------ /i18n

      // ---------- shared state & audio control ----------
      export const shared = {
        autoRead: false,
        voice: "zh-CN-XiaoxuanNeural",
        provider: "edge-tts",
        rvcAutoFallback: false, // RVC read failed -> silently retry with Edge TTS (opt-in; off by default for privacy)
        rawMarkdown: false, // read raw Markdown symbols verbatim (default off = cleaned)
        // User-defined text preprocessing rules (issue #6), applied after the
        // Markdown cleanup inside plainText(). Each entry:
        // { pattern: string, replace: string, enabled: boolean }.
        // Pure client-side transform -> UI pref -> localStorage (no Host file).
        preprocess: [],
        rvc: {
          baseUrl: "http://127.0.0.1:4892",
          model: "",
          index: "",
          baseVoice: "zh-CN-YunyangNeural",
          baseRate: 0,
          basePitch: 0,
          baseVolume: 0,
          spkId: 0,
          f0File: "",
          f0Method: "rmvpe",
          indexRate: 0.75,
          f0UpKey: 0,
          resampleSr: 40000,
          rmsMixRate: 0.25,
          protect: 0.33,
          filterRadius: 3,
        },
        index: {
          baseUrl: "http://127.0.0.1:7880",
          voice: "",
          cleanText: true,
          emoControlMethod: 0,
          emoRefPath: "",
          emoWeight: 0.65,
          emoText: "",
          emoRandom: false,
          maxTextTokensPerSegment: 120,
          doSample: true,
          topP: 0.8,
          topK: 30,
          temperature: 0.8,
          lengthPenalty: 0.0,
          numBeams: 3,
          repetitionPenalty: 10.0,
          maxMelTokens: 1500,
        },
        cloud: {
          voice: "cmn-CN-Wavenet-A",
        },
        // Cloud Host state (transient, NEVER in localStorage): apiKeySet-tail
        // + projectId come from GET /dsh-tts-api/cloud-config. The API key
        // itself is write-only (password input, cleared after save).
        cloudHost: {
          apiKeySet: false,
          apiKeyTail: "",
          projectId: "",
        },
        cosy: {
          baseUrl: "http://127.0.0.1:7890",
          voice: "",
          speed: 1.0,
          seed: 0,
        },
        gsv: {
          baseUrl: "http://127.0.0.1:9880",
          refAudio: "",
          promptText: "",
          promptLang: "zh",
          textLang: "auto",
          mediaType: "wav",
          speed: 1.0,
          splitMethod: "auto",
          extraBody: "",
        },
        speaking: false,
        diagLog: [], // one-click diagnostic log: recent speak attempts + toasts (no message text, textLen only; cap 30)
        providerStatus: {}, // { edge,rvc,index,cosy,cloud,gsv: "ok"|"warn"|"fail"|"unset" } from the light probe; runtime-only
        currentText: null,
        speakSource: null,
        speakToken: 0,
        // Session the CURRENT read belongs to (null = session-less read: the
        // settings preview, a selection read, or a notification alert). The
        // session guard uses it to decide whether the session the user is
        // listening to was archived (see TtsSessionGuard).
        readSessionId: null,
        paused: false,       // mini-player: playback paused
        rate: 1,             // mini-player: playback speed (1 / 1.25 / 1.5)
        chunkProgress: null, // { index: 1-based chunk now playing, total } during chunked playback
        readingIndex: null,   // 1-based paragraph index currently being read (for overlay)
        readingSentences: null, // array of sentence texts split from currentText (for scroll-center)
        readingSentenceIdx: 0,  // 0-based index of the sentence currently centered
        readingMsgEl: null,   // WeakRef to the message DOM node being read (anchored from the read button)
        readingCenterOnce: false, // first follow tick centres the message (click-initiated reads only)
        followHlEl: null,   // element currently carrying .dsh-tts-sentence-active (v2 block highlight)
        showReadingOverlay: false, // show the global reading progress overlay on the right (default off: follow still experimental)
        showScrollFollow: false,   // auto-scroll conversation to keep reading paragraph centred (default off: follow still experimental)
        currentJobId: null,  // active RVC chunked job, cancelled eagerly on stop
        toast: null,         // { text, kind: "error"|"warn", action: {label,onClick} } transient toast, or null
        notify: {
          // Approval voice alerts (Agent-event voice broadcast). off by default.
          enabled: false,
          approval: true,        // approval/asked -> interrupts current read
          approvalResult: false, // approval/decided -> announce only when idle
          voice: "zh-CN-XiaoxuanNeural",
        },
        notifyCursor: 0,        // last /dsh-tts-api/notify sequence consumed
        notifyBaselined: false, // first poll syncs the cursor without announcing (no replay after refresh)
        removedVoices: new Set(), // Edge voices the endpoint rejected (1007) this session
        audioEl: null,
        spareAudioEl: null, // second <audio> used for ping-pong chunk playback (fallback)
        audioCtx: null,     // shared Web Audio context (chunked playback)
        waCleanup: null,    // stop() the active Web Audio chain
        lastSeqBySession: new Map(),
        lastWatchKey: undefined, // last session key rendered by the auto-read watcher (switch detector)
        livelySeen: new Map(),   // key -> true once the session proves alive (persistent liveness latch)
        livelySrc: new Map(),    // key -> which feeder latched (for the speak-reason log)
        userSeqSeen: new Map(),  // key -> max user-node rank observed (liveness feeder)
        userLatchAt: new Map(),  // key -> Date.now() of the user-growth latch (aging gate)
        // Session ids the Host archived (workspace archive set). The session
        // guard feeds this from the `useWorkspaces` root hook; a read whose
        // session lands in it is stopped (the session left the workspace, so
        // reading on would speak for a conversation the user cannot see).
        archivedSessionIds: new Set(),
      };
