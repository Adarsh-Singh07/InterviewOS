import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Logo from '../components/Logo';
import AnswerMarkdown from '../components/AnswerMarkdown';

interface DemoStep {
  question: string;
  transcript: string;
  checks: string[];
  answer: string;
}

/**
 * Home — the InterviewOS landing page.
 *
 * Premium editorial rebuild: monumental type, one framed poster hero,
 * hairline spec tables, one glass dock, one motion moment. No gradient
 * blobs, no cards, no emoji, no invented stats. Every number on this
 * page is a real fact about the product.
 */
export default function Home() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const demoSectionRef = useRef<HTMLDivElement>(null);

  // Theme state
  const [theme, setTheme] = useState<'dark' | 'light'>((localStorage.getItem('theme') as 'dark' | 'light') || 'dark');

  // Simulated live demo configurations. Answers are plain text, written
  // the way the copilot speaks them: short paragraphs, no markdown.
  const demoData: DemoStep[] = [
    {
      question: 'Explain CAP theorem and how it affects microservices.',
      transcript: 'Explain the CAP theorem and how it affects microservice architecture design.',
      checks: [
        'Resume profile loaded',
        'Target JD matched',
        'System design notes parsed',
        'Context search mapped',
      ],
      answer:
        'Sure. CAP stands for Consistency, Availability, and Partition Tolerance. In any distributed system you can only guarantee two of the three, so every design is a choice about which one to give up.\n\nWhen I design high-throughput microservices, partition tolerance is non-negotiable, because networks fail. If a partition happens, I choose between consistency, where every node returns the same data, and availability, where every healthy node answers right away, even if the data is briefly stale.\n\nIn my last project we ran an AP setup with eventual consistency, using a message broker so user transactions stayed available while connections recovered.',
    },
    {
      question: 'What is database normalization?',
      transcript: 'What is database normalization and when would you de-normalize?',
      checks: [
        'Database schemas loaded',
        'Experience data mapped',
        'Index configurations validated',
        'Context search mapped',
      ],
      answer:
        'Database normalization is the process of structuring a relational database so data is not repeated and stays consistent. It usually means breaking tables down to third normal form, so inserts, updates and deletes do not create anomalies.\n\nDe-normalization matters when read performance is the bottleneck. In my last backend system, compiling metrics reports needed several expensive table joins. We duplicated the data we needed into a read-optimized table, and the report queries stopped joining across five tables.',
    },
    {
      question: 'Tell me about a time you solved a hard technical bug.',
      transcript: 'Can you tell me about a time you solved a complex production bug under pressure?',
      checks: [
        'Past projects parsed',
        'Custom persona instructions active',
        'Debug logs contextualized',
        'Context reference mapped',
      ],
      answer:
        'Last year, our notification service started dropping user connections at peak traffic. The logs showed no memory leak, but CPU spikes were throttling the server.\n\nI isolated it by adding targeted logging around the connection lifecycle. It turned out to be a connection pool leak: websocket close events were not releasing resources back to the pool. I reworked the close handlers so every closed connection triggered an explicit release.\n\nCPU settled the same day, and the drop rate went to zero.',
    },
  ];

  const [selectedDemoIdx, setSelectedDemoIdx] = useState(0);
  const [demoStatus, setDemoStatus] = useState<'idle' | 'listening' | 'thinking' | 'generating' | 'complete'>('idle');
  const [visibleTranscript, setVisibleTranscript] = useState('');
  const [visibleAnswer, setVisibleAnswer] = useState('');
  const [visibleChecks, setVisibleChecks] = useState<string[]>([]);
  const demoIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const activeDemo = demoData[selectedDemoIdx];

  const startDemo = () => {
    if (demoIntervalRef.current) clearInterval(demoIntervalRef.current);

    setDemoStatus('listening');
    setVisibleTranscript('');
    setVisibleAnswer('');
    setVisibleChecks([]);

    let charIdx = 0;
    const fullTranscript = activeDemo.transcript;
    const typingSpeed = 35;

    const typeInterval = setInterval(() => {
      if (charIdx < fullTranscript.length) {
        // Snapshot the char BEFORE setState: React invokes the updater
        // after this callback returns, by which time charIdx has moved on,
        // so reading charIdx inside the updater drops the first char.
        const ch = fullTranscript.charAt(charIdx);
        charIdx += 1;
        setVisibleTranscript((prev) => prev + ch);
      } else {
        clearInterval(typeInterval);

        setDemoStatus('thinking');
        let checkIdx = 0;
        const checkTimer = setInterval(() => {
          if (checkIdx < activeDemo.checks.length) {
            const check = activeDemo.checks[checkIdx];
            checkIdx += 1;
            setVisibleChecks((prev) => [...prev, check]);
          } else {
            clearInterval(checkTimer);

            setDemoStatus('generating');
            let wordIdx = 0;
            const words = activeDemo.answer.split(' ');
            const streamSpeed = 40;

            const streamInterval = setInterval(() => {
              if (wordIdx < words.length) {
                const word = words[wordIdx];
                const sep = wordIdx === 0 ? '' : ' ';
                wordIdx += 1;
                setVisibleAnswer((prev) => prev + sep + word);
              } else {
                clearInterval(streamInterval);
                setDemoStatus('complete');
              }
            }, streamSpeed);
            demoIntervalRef.current = streamInterval;
          }
        }, 300);
        demoIntervalRef.current = checkTimer;
      }
    }, typingSpeed);
    demoIntervalRef.current = typeInterval;
  };

  useEffect(() => {
    return () => {
      if (demoIntervalRef.current) clearInterval(demoIntervalRef.current);
    };
  }, []);

  const scrollToDemo = () => {
    demoSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const isDark = theme === 'dark';

  return (
    <div className={`${theme} min-h-screen ${isDark ? 'bg-[#060608] text-slate-100' : 'bg-white text-slate-950'} font-sans antialiased selection:bg-black/10 dark:selection:bg-white/20`}>
      {/* One motion moment: the hero word rises once on load, then stays still. */}
      <style>{`
        @keyframes hero-rise {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .hero-word { animation: hero-rise 0.8s cubic-bezier(0.22, 1, 0.36, 1) both; }
        @keyframes wave-bar {
          0%, 100% { height: 4px; }
          50% { height: 28px; }
        }
        .animate-wave-bar { animation: wave-bar 1.2s infinite ease-in-out; }
        @keyframes blink-cursor {
          50% { opacity: 0; }
        }
        .animate-cursor { animation: blink-cursor 0.8s infinite; }
        @media (prefers-reduced-motion: reduce) {
          .hero-word, .animate-wave-bar, .animate-cursor { animation: none; }
        }
      `}</style>

      {/* Nav — wordmark left, three text links right, no background, no CTA. */}
      <header className="relative z-10 max-w-7xl mx-auto px-5 md:px-8 h-16 flex items-center justify-between">
        <Logo theme={theme} className="[&_img]:h-8" />
        <nav className="flex items-center gap-5 md:gap-7 text-[13px] font-medium">
          <a href="#demo" className="hidden sm:inline text-slate-500 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white transition-colors">Demo</a>
          <a href="#how" className="hidden sm:inline text-slate-500 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white transition-colors">How it works</a>
          <a href="#specs" className="hidden sm:inline text-slate-500 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white transition-colors">Specs</a>
          <button
            onClick={() => {
              const nextTheme = theme === 'dark' ? 'light' : 'dark';
              setTheme(nextTheme);
              localStorage.setItem('theme', nextTheme);
            }}
            className="px-2 py-1 text-slate-500 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white transition-colors"
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
          {token ? (
            <Link to="/dashboard" className="text-slate-950 dark:text-white font-semibold">Dashboard</Link>
          ) : (
            <Link to="/login" className="text-slate-950 dark:text-white font-semibold">Sign in</Link>
          )}
        </nav>
      </header>

      {/* Hero — one framed poster: monumental word, one sentence, corner specs. */}
      <section className="relative overflow-hidden min-h-[92svh] flex flex-col justify-between px-5 md:px-8 pt-16 pb-28">
        {/* Key light: one soft highlight from above, falling off to matte black. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: isDark
              ? 'radial-gradient(60% 45% at 50% 0%, rgba(255,255,255,0.10), transparent 70%)'
              : 'radial-gradient(60% 45% at 50% 0%, rgba(0,0,0,0.05), transparent 70%)',
          }}
        />
        <div className="relative z-10 flex items-start justify-between text-[11px] font-mono uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
          <span>InterviewOS / 2026</span>
          <span className="hidden sm:inline">Interview copilot</span>
        </div>

        <div className="relative z-10">
          <h1
            className="hero-word font-display font-extrabold uppercase leading-[0.85] tracking-[-0.04em] whitespace-nowrap text-center select-none"
            style={{
              fontSize: 'clamp(44px, 13.5vw, 210px)',
              background: isDark ? 'linear-gradient(180deg, #FFFFFF 0%, #A1A1AA 100%)' : undefined,
              WebkitBackgroundClip: isDark ? 'text' : undefined,
              backgroundClip: isDark ? 'text' : undefined,
              color: isDark ? 'transparent' : '#0A0A0A',
            }}
          >
            InterviewOS
          </h1>
          <p className="mt-8 max-w-xl mx-auto text-center text-base md:text-lg leading-relaxed text-slate-500 dark:text-slate-400">
            InterviewOS listens to the interviewer, matches each question against your resume and notes, and streams the answer you would give, before you finish thinking.
          </p>
          <div className="mt-8 text-center">
            <button
              onClick={scrollToDemo}
              className="text-sm font-semibold underline underline-offset-4 text-slate-950 dark:text-white hover:opacity-70 transition-opacity"
            >
              Watch the demo
            </button>
          </div>
        </div>

        <div className="relative z-10 flex items-end justify-between text-[10px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400 sm:text-[11px] sm:tracking-[0.14em]">
          <span className="whitespace-nowrap">Deepgram Nova-2 · Groq · Gemini · OpenAI</span>
          <span className="hidden sm:inline">Local-first · Your API keys</span>
        </div>
      </section>

      {/* Statement — one sentence, left-aligned, large. */}
      <section className="px-5 md:px-8 py-24 md:py-32 max-w-7xl mx-auto">
        <p className="text-4xl md:text-6xl font-display font-semibold leading-[1.05] tracking-[-0.02em] max-w-4xl">
          You know the answers. InterviewOS puts them in front of you while the question is still being asked.
        </p>
      </section>

      {/* Demo — the product, simulated. Flat window, honest labels. */}
      <section id="demo" ref={demoSectionRef} className="px-5 md:px-8 pb-28 max-w-5xl mx-auto">
        <div className="mb-8">
          <h2 className="text-3xl md:text-4xl font-display font-semibold tracking-tight">See it answer.</h2>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">A simulated session. Press play and watch a question turn into an answer.</p>
        </div>

        <div className="flex flex-wrap gap-2 mb-5">
          {demoData.map((d, idx) => (
            <button
              key={idx}
              onClick={() => {
                setSelectedDemoIdx(idx);
                setDemoStatus('idle');
                setVisibleTranscript('');
                setVisibleAnswer('');
                setVisibleChecks([]);
              }}
              className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                selectedDemoIdx === idx
                  ? 'bg-slate-950 text-white dark:bg-white dark:text-slate-950 border-slate-950 dark:border-white'
                  : 'bg-transparent text-slate-500 dark:text-slate-400 border-slate-200 dark:border-white/10 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              {d.question}
            </button>
          ))}
        </div>

        <div className="rounded-lg bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-slate-300 dark:bg-slate-600" />
              <span className="w-3 h-3 rounded-full bg-slate-300 dark:bg-slate-600" />
              <span className="w-3 h-3 rounded-full bg-slate-300 dark:bg-slate-600" />
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 pl-3 uppercase tracking-wider">Simulated session</span>
            </div>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 uppercase tracking-widest">
              {demoStatus === 'idle' ? 'Ready' : demoStatus === 'complete' ? 'Done' : 'Working'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 min-h-[460px] text-left">
            <div className="md:col-span-5 border-b md:border-b-0 md:border-r border-slate-200 dark:border-white/10 p-5 flex flex-col justify-between gap-6">
              <div className="space-y-4">
                <span className="text-[11px] font-mono uppercase font-semibold text-slate-500 dark:text-slate-400 tracking-widest block">Interviewer audio</span>
                <div className="flex items-center gap-1 h-10 bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-lg px-4">
                  {demoStatus === 'listening' ? (
                    <>
                      {[0.1, 0.3, 0.5, 0.2, 0.4, 0.6, 0.1, 0.3].map((delay, i) => (
                        <div key={i} className="w-1 bg-slate-900 dark:bg-white rounded-full animate-wave-bar" style={{ animationDelay: `${delay}s` }} />
                      ))}
                    </>
                  ) : (
                    <span className="w-full text-center text-[11px] font-mono text-slate-400 dark:text-slate-500">Audio idle</span>
                  )}
                </div>
              </div>

              <div className="flex-1 space-y-3">
                <span className="text-[11px] font-mono uppercase font-semibold text-slate-500 dark:text-slate-400 tracking-widest block">Live transcript</span>
                <div className="p-4 bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-lg min-h-[160px] text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                  {visibleTranscript || (
                    <span className="text-slate-400 dark:text-slate-500 italic">Interviewer voice text will appear here.</span>
                  )}
                  {demoStatus === 'listening' && (
                    <span className="w-1 h-4 inline-block bg-slate-900 dark:bg-white ml-0.5 animate-cursor" />
                  )}
                </div>
              </div>

              <button
                onClick={startDemo}
                disabled={demoStatus === 'listening' || demoStatus === 'thinking' || demoStatus === 'generating'}
                className="w-full py-3 rounded-lg bg-slate-950 dark:bg-white hover:opacity-90 active:scale-[0.98] transition-all text-xs font-bold uppercase tracking-wider text-white dark:text-slate-950 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {demoStatus === 'idle' ? 'Start live demo' : demoStatus === 'complete' ? 'Run again' : 'Simulating'}
              </button>
            </div>

            <div className="md:col-span-7 p-5 flex flex-col justify-between gap-6">
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono uppercase font-semibold text-slate-500 dark:text-slate-400 tracking-widest">Context checks</span>
                  {demoStatus === 'complete' && (
                    <span className="text-[11px] font-mono font-semibold text-slate-900 dark:text-white uppercase">Answer ready</span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                  {visibleChecks.map((check, idx) => (
                    <div key={idx} className="p-2.5 rounded-md bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300 flex items-center gap-2">
                      <span className="text-slate-900 dark:text-white font-bold">✓</span>
                      <span>{check}</span>
                    </div>
                  ))}
                  {demoStatus === 'thinking' && (
                    <div className="p-2.5 rounded-md bg-slate-50 dark:bg-black/30 border border-dashed border-slate-300 dark:border-white/10 flex items-center gap-2">
                      <span className="text-slate-900 dark:text-white">Checking context.</span>
                    </div>
                  )}
                  {demoStatus === 'idle' && (
                    <div className="col-span-2 text-center py-4 text-slate-400 dark:text-slate-500 italic font-sans text-xs">
                      Start the demo to see context checks.
                    </div>
                  )}
                </div>
              </div>

              <div className="flex-1 space-y-3">
                <span className="text-[11px] font-mono uppercase font-semibold text-slate-500 dark:text-slate-400 tracking-widest block">Suggested answer</span>
                <div className="p-5 bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-lg min-h-[220px] text-sm md:text-[15px] leading-relaxed text-slate-800 dark:text-slate-300 overflow-y-auto max-h-[280px]">
                  {visibleAnswer ? (
                    <AnswerMarkdown content={visibleAnswer} theme={theme} />
                  ) : (
                    <div className="flex flex-col items-center justify-center h-full text-slate-400 dark:text-slate-500 italic">
                      {demoStatus === 'thinking' ? 'Analysing the question.' : 'The suggested reply will appear here, word by word.'}
                    </div>
                  )}
                  {demoStatus === 'generating' && (
                    <span className="w-1.5 h-4 inline-block bg-slate-900 dark:bg-white ml-0.5 animate-cursor" />
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Why — four plain text columns, hairlines, no cards, no icons. */}
      <section className="px-5 md:px-8 pb-28 max-w-7xl mx-auto">
        <h2 className="text-3xl md:text-4xl font-display font-semibold tracking-tight mb-12">Not another chatbot.</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-10">
          {[
            {
              title: 'It listens.',
              body: 'Runs in the background, listening to the interviewer while you stay in the conversation.',
            },
            {
              title: 'It understands.',
              body: 'Matches each question to the material that answers it, and drops the rest.',
            },
            {
              title: 'It prepares.',
              body: 'Pulls from your resume, your notes, and your documents before the answer is written.',
            },
            {
              title: 'It answers.',
              body: 'Streams a reply in your voice, in plain text, short enough to say out loud.',
            },
          ].map((f) => (
            <div key={f.title} className="border-t border-slate-200 dark:border-white/10 pt-5">
              <h3 className="text-lg font-display font-semibold">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-500 dark:text-slate-400">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* How it works — a real sequence, as a hairline list. */}
      <section id="how" className="px-5 md:px-8 pb-28 max-w-7xl mx-auto">
        <h2 className="text-3xl md:text-4xl font-display font-semibold tracking-tight mb-12">How it works.</h2>
        <ol className="border-t border-slate-200 dark:border-white/10">
          {[
            { n: '01', title: 'Listen', body: 'Captures interviewer audio over a websocket, in real time.' },
            { n: '02', title: 'Understand', body: 'Matches every question against your resume and notes.' },
            { n: '03', title: 'Generate', body: 'Streams a spoken-length answer to the copilot and the overlay.' },
            { n: '04', title: 'Remember', body: 'Keeps the full session context until the call ends.' },
          ].map((s) => (
            <li key={s.n} className="grid grid-cols-[3rem_1fr] md:grid-cols-[4rem_10rem_1fr] gap-4 items-baseline py-6 border-b border-slate-200 dark:border-white/10">
              <span className="font-mono text-sm text-slate-400 dark:text-slate-500">{s.n}</span>
              <h3 className="text-lg font-display font-semibold uppercase tracking-wide">{s.title}</h3>
              <p className="col-span-2 md:col-span-1 text-sm leading-relaxed text-slate-500 dark:text-slate-400">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Architecture — a hairline table of real components. */}
      <section className="px-5 md:px-8 pb-28 max-w-7xl mx-auto">
        <h2 className="text-3xl md:text-4xl font-display font-semibold tracking-tight mb-12">System architecture.</h2>
        <dl className="border-t border-slate-200 dark:border-white/10">
          {[
            ['Audio stream', 'Microphone and system audio, channel-tagged'],
            ['Transcription', 'Deepgram Nova-2, faster-whisper fallback'],
            ['Context search', 'Qdrant with fastembed embeddings'],
            ['Answer model', 'Groq, Gemini, or OpenAI, your keys'],
            ['Display', 'Copilot view, stealth overlay, phone mirror'],
          ].map(([term, def]) => (
            <div key={term} className="grid grid-cols-1 md:grid-cols-[16rem_1fr] gap-1 md:gap-4 py-5 border-b border-slate-200 dark:border-white/10">
              <dt className="font-mono text-sm font-semibold">{term}</dt>
              <dd className="text-sm text-slate-500 dark:text-slate-400">{def}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Specs — real facts only. */}
      <section id="specs" className="px-5 md:px-8 pb-28 max-w-7xl mx-auto">
        <h2 className="text-3xl md:text-4xl font-display font-semibold tracking-tight mb-12">Specs.</h2>
        <dl className="border-t border-slate-200 dark:border-white/10">
          {[
            ['Transcription', 'Deepgram Nova-2 with diarization, faster-whisper fallback'],
            ['Models', 'OpenAI, Groq, Gemini, Claude, Ollama, OpenAI-compatible'],
            ['Memory', 'Local Qdrant, fastembed embeddings, per-session isolation'],
            ['Modes', '9 built-in modes, plus custom modes'],
            ['Desktop', 'Electron overlay, Linux AppImage and snap'],
            ['Answers', 'Plain text, spoken length, no markdown'],
            ['Price', 'Free. You bring your own API keys.'],
          ].map(([term, def]) => (
            <div key={term} className="grid grid-cols-1 md:grid-cols-[16rem_1fr] gap-1 md:gap-4 py-5 border-b border-slate-200 dark:border-white/10">
              <dt className="font-mono text-sm font-semibold">{term}</dt>
              <dd className="text-sm text-slate-500 dark:text-slate-400">{def}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Footer — giant wordmark, one line of links. */}
      <footer className="px-5 md:px-8 pt-8 pb-32 max-w-7xl mx-auto">
        <nav className="flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-slate-500 dark:text-slate-400 mb-10">
          <Link to="/dashboard" className="hover:text-slate-950 dark:hover:text-white transition-colors">Copilot</Link>
          <Link to="/dashboard" className="hover:text-slate-950 dark:hover:text-white transition-colors">Dashboard</Link>
          <Link to="/settings" className="hover:text-slate-950 dark:hover:text-white transition-colors">Settings</Link>
          <a href="https://github.com/Adarsh-Singh07/InterviewOS" className="hover:text-slate-950 dark:hover:text-white transition-colors">GitHub</a>
        </nav>
        <p
          aria-hidden="true"
          className="font-display font-extrabold uppercase leading-none tracking-[-0.04em] whitespace-nowrap overflow-hidden select-none text-slate-950 dark:text-white"
          style={{ fontSize: 'clamp(56px, 12vw, 180px)' }}
        >
          InterviewOS
        </p>
        <div className="mt-8 flex items-center justify-between text-xs text-slate-400 dark:text-slate-500">
          <span>© 2026 InterviewOS</span>
          <span>Built in Bengaluru</span>
        </div>
      </footer>

      {/* Dock — the only call to action on the page. */}
      <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex max-w-[calc(100vw-2rem)] items-center gap-2 pl-4 pr-2 py-2 rounded-full bg-white/80 dark:bg-[#16161A]/80 backdrop-blur-xl border border-black/10 dark:border-white/15 shadow-lg shadow-black/10 sm:gap-4 sm:pl-5">
        <span className="shrink-0 whitespace-nowrap text-sm font-display font-bold">InterviewOS</span>
        <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400">Free · Your API keys</span>
        <button
          onClick={() => navigate(token ? '/dashboard' : '/login')}
          className="shrink-0 whitespace-nowrap px-4 py-2.5 rounded-full bg-slate-950 dark:bg-white text-white dark:text-slate-950 text-sm font-semibold hover:opacity-90 transition-opacity sm:px-5"
        >
          Start a live interview
        </button>
      </div>
    </div>
  );
}
