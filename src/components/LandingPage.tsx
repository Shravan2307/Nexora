import type { ReactNode } from 'react'

type LandingPageProps = {
  onStartLearning: () => void
  onUploadCourse: () => void
  onOpenDemo: () => void
  onOpenWorkspace: () => void
  children?: ReactNode
}

export function LandingPage({ onStartLearning, onUploadCourse, onOpenDemo, onOpenWorkspace, children }: LandingPageProps) {
  return (
    <div className="landing">
      <header className="landing-nav">
        <button type="button" className="wordmark" onClick={onOpenWorkspace} aria-label="Open the Nexora workspace">
          <span className="wordmark-mark">N</span>
          <span>Nexora<span className="wordmark-dot">.</span>AI</span>
        </button>
        <nav className="landing-links" aria-label="Landing page navigation">
          <a href="#landing-product">Product</a>
          <a href="#landing-how">How it works</a>
          <a href="#landing-features">Features</a>
          <a href="#landing-try">Try the diagnostic</a>
          <button type="button" className="primary-button compact-btn" onClick={onStartLearning}>Get started</button>
        </nav>
      </header>

      <main className="landing-inner">
        <section className="landing-hero" aria-labelledby="landing-hero-title">
          <p className="kicker">Understand deeply. Learn intelligently.</p>
          <h1 id="landing-hero-title">Good answers don&rsquo;t always mean real understanding.</h1>
          <p className="lead">
            Nexora asks for your answer <strong>and</strong> your reasoning, finds the gap behind a lucky guess,
            and builds a targeted next step from your own course notes — with source citations you can verify.
          </p>
          <div className="landing-cta-row">
            <button type="button" className="primary-button" onClick={onStartLearning}>Start learning →</button>
            <a className="secondary-button" href="#landing-how" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>Explore how it works</a>
            <button type="button" className="secondary-button" onClick={onOpenDemo}>Try the Stack vs. Queue demo</button>
          </div>
        </section>

        <section className="landing-section" id="landing-product" aria-labelledby="landing-product-title">
          <h2 id="landing-product-title">Why traditional quizzes miss the real gap</h2>
          <p className="section-lead">
            Binary grading marks a lucky guess as mastery and gives generic explanations when a student misses —
            without knowing which premise failed. Nexora evaluates the reasoning underneath the answer.
          </p>
          <div className="compare-grid">
            <article className="compare-card">
              <h3>Traditional platforms</h3>
              <ul>
                <li>Checks whether the answer is right</li>
                <li>Binary grading: right or wrong, nothing in between</li>
                <li>Generic feedback that does not name the failed premise</li>
                <li>One rigid sequence for every student</li>
              </ul>
            </article>
            <article className="compare-card nexora">
              <h3>Nexora diagnostic engine</h3>
              <ul>
                <li>Investigates why you believe an answer</li>
                <li>Separates answer, reasoning, and application signals</li>
                <li>Classifies the learning gap before recommending an intervention</li>
                <li>Rebuilds your path from your actual diagnostic results</li>
              </ul>
            </article>
          </div>
        </section>

        <section className="landing-section" id="landing-how" aria-labelledby="landing-how-title">
          <h2 id="landing-how-title">From your course notes to lasting mastery</h2>
          <p className="section-lead">Four steps, each grounded in the course material you upload.</p>
          <div className="steps-grid">
            <article className="step-card">
              <span className="step-num">01</span>
              <h3>Upload</h3>
              <p>Upload plain-text (.txt) or Markdown (.md) course notes. Nexora extracts the text and proposes a learning outline.</p>
              <button type="button" className="secondary-button compact-btn" onClick={onUploadCourse}>Upload course notes</button>
            </article>
            <article className="step-card">
              <span className="step-num">02</span>
              <h3>Diagnose</h3>
              <p>Answer foundational and applied questions — including your reasoning — for each topic in your approved plan.</p>
              <a className="secondary-button compact-btn" href="#landing-try" style={{ textDecoration: 'none', textAlign: 'center' }}>Try a diagnostic</a>
            </article>
            <article className="step-card">
              <span className="step-num">03</span>
              <h3>Learn</h3>
              <p>Study grounded topic lessons built from your notes, then check your understanding with answer-and-reasoning questions.</p>
              <button type="button" className="secondary-button compact-btn" onClick={onStartLearning}>Open the workspace</button>
            </article>
            <article className="step-card">
              <span className="step-num">04</span>
              <h3>Improve</h3>
              <p>When a gap is identified, Nexora recommends a targeted intervention and tracks whether your reasoning improves.</p>
              <button type="button" className="secondary-button compact-btn" onClick={onOpenDemo}>See adaptation in action</button>
            </article>
          </div>
        </section>

        <section className="landing-section" id="landing-features" aria-labelledby="landing-features-title">
          <h2 id="landing-features-title">Built for verifiable understanding</h2>
          <div className="feature-grid">
            <article className="feature-card">
              <h3>Every explanation cites your exact source lines</h3>
              <p>
                Topic lessons are validated against your uploaded text before they are shown. Citations name the
                exact source lines so you can open your notes and check the claim yourself.
              </p>
            </article>
            <article className="feature-card">
              <h3>Targeted next steps, never a rigid lockstep</h3>
              <p>
                Prerequisites inferred from your outline are shown as relationships, not gates. Your path follows
                what your diagnostic actually showed about your understanding.
              </p>
            </article>
          </div>
        </section>

        <section className="landing-section landing-picker" id="landing-try" aria-labelledby="landing-try-title">
          <h2 id="landing-try-title">Try the built-in diagnostic</h2>
          <p className="section-lead">
            No course handy? Start with the built-in Stack vs. Queue reasoning check, or upload your own notes in the workspace.
          </p>
          {children}
        </section>

        <section className="landing-final" aria-labelledby="landing-final-title">
          <h2 id="landing-final-title">Find the gap. Fix the understanding.</h2>
          <p>Upload your notes, diagnose how you actually reason, and study the topic that needs attention — not just the next page.</p>
          <button type="button" className="primary-button" onClick={onStartLearning}>Start learning with Nexora →</button>
        </section>

        <footer className="landing-footer">
          <span><strong>Nexora</strong> · AI-powered adaptive learning</span>
          <span>Understand deeply. Learn intelligently.</span>
        </footer>
      </main>
    </div>
  )
}
