import { useState } from 'react'

type StackQueueDemoProps = {
  onStartBuiltInDiagnostic: () => void
}

export function StackQueueDemo({ onStartBuiltInDiagnostic }: StackQueueDemoProps) {
  const [stack, setStack] = useState<string[]>([])
  const [queue, setQueue] = useState<string[]>([])
  const [value, setValue] = useState('A')
  const [feedback, setFeedback] = useState('Add the same values to both structures, then remove them. Watch how the order changes.')
  const [lastOp, setLastOp] = useState('')

  const cleanValue = value.trim()
  const stackTop = stack.at(-1)
  const queueFront = queue[0]

  const push = () => {
    if (!cleanValue) { setFeedback('Type a value first, then push it onto the stack.'); return }
    setStack((prev) => [...prev, cleanValue])
    setLastOp('push')
    setFeedback(`Pushed “${cleanValue}” on top of the stack. It will be removed first (LIFO).`)
  }

  const pop = () => {
    if (stack.length === 0) { setFeedback('The stack is empty. Push a value before popping.'); return }
    const removed = stack.at(-1)!
    setStack((prev) => prev.slice(0, -1))
    setLastOp('pop')
    setFeedback(`Popped “${removed}” from the top of the stack. Last in, first out.`)
  }

  const enqueue = () => {
    if (!cleanValue) { setFeedback('Type a value first, then enqueue it.'); return }
    setQueue((prev) => [...prev, cleanValue])
    setLastOp('enqueue')
    setFeedback(`Enqueued “${cleanValue}” at the back of the queue. It will leave last (FIFO).`)
  }

  const dequeue = () => {
    if (queue.length === 0) { setFeedback('The queue is empty. Enqueue a value before dequeuing.'); return }
    const removed = queue[0]
    setQueue((prev) => prev.slice(1))
    setLastOp('dequeue')
    setFeedback(`Dequeued “${removed}” from the front of the queue. First in, first out.`)
  }

  const loadExample = () => {
    setStack(['A', 'B'])
    setQueue(['A', 'B'])
    setLastOp('load')
    setFeedback('Both structures now hold A, then B. Pop the stack and dequeue the queue: the stack returns B first, the queue returns A first.')
  }

  const reset = () => {
    setStack([])
    setQueue([])
    setLastOp('')
    setFeedback('Reset. Add the same values to both structures, then remove them. Watch how the order changes.')
  }

  return (
    <div>
      <div className="demo-value-row">
        <label htmlFor="demo-value-input">Value to add</label>
        <input
          id="demo-value-input"
          type="text"
          value={value}
          maxLength={12}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') push() }}
          placeholder="A"
        />
        <button type="button" className="secondary-button" onClick={loadExample}>Load A, then B into both</button>
        <button type="button" className="secondary-button" onClick={reset}>Reset both</button>
      </div>

      <div className="demo-grid">
        <section className="demo-card" aria-labelledby="demo-stack-title">
          <h2 id="demo-stack-title">Stack (LIFO)</h2>
          <p className="demo-sub">Last in, first out. New values go on top, and only the top value can be removed.</p>
          <div className="demo-visual" role="img" aria-label={stack.length ? `Stack from top: ${[...stack].reverse().join(', ')}. Top is ${stackTop}.` : 'Stack is empty'}>
            {stack.length === 0 ? (
              <span className="demo-empty">Empty stack</span>
            ) : (
              <div className="demo-stack-col">
                <span className="demo-caption">Top · pop next</span>
                {[...stack].reverse().map((item, index) => (
                  <span key={`${item}-${stack.length - index}`} className={index === 0 ? 'demo-cell next' : 'demo-cell'}>{item}</span>
                ))}
                <span className="demo-caption">Bottom</span>
              </div>
            )}
          </div>
          <div className="demo-controls">
            <button type="button" className="primary-button" onClick={push} disabled={!cleanValue}>Push</button>
            <button type="button" className="secondary-button" onClick={pop} disabled={stack.length === 0}>Pop</button>
            {lastOp === 'push' && stackTop && <span className="status-badge success">Top: {stackTop}</span>}
          </div>
        </section>

        <section className="demo-card" aria-labelledby="demo-queue-title">
          <h2 id="demo-queue-title">Queue (FIFO)</h2>
          <p className="demo-sub">First in, first out. New values join the back, and only the front value can leave.</p>
          <div className="demo-visual" role="img" aria-label={queue.length ? `Queue from front: ${queue.join(', ')}. Front is ${queueFront}.` : 'Queue is empty'}>
            {queue.length === 0 ? (
              <span className="demo-empty">Empty queue</span>
            ) : (
              <div>
                <div className="demo-row">
                  {queue.map((item, index) => (
                    <span key={`${item}-${index}`} className={index === 0 ? 'demo-cell next' : 'demo-cell'}>{item}</span>
                  ))}
                </div>
                <p className="demo-caption" style={{ marginTop: 12 }}>Front · dequeue next → &nbsp;·&nbsp; ← Back</p>
              </div>
            )}
          </div>
          <div className="demo-controls">
            <button type="button" className="primary-button" onClick={enqueue} disabled={!cleanValue}>Enqueue</button>
            <button type="button" className="secondary-button" onClick={dequeue} disabled={queue.length === 0}>Dequeue</button>
            {lastOp === 'enqueue' && queueFront && <span className="status-badge info">Front: {queueFront}</span>}
          </div>
        </section>
      </div>

      <p className="demo-feedback" role="status" aria-live="polite"><strong>Feedback:</strong> {feedback}</p>

      <div className="info-panel" style={{ marginTop: 16 }}>
        <h2>Try the reasoning check</h2>
        <p className="muted-copy">
          If A and B were added in that order, which value leaves a stack first — and which leaves a queue first?
          The built-in diagnostic checks your answer <em>and</em> your reasoning, then adapts if a misconception shows up.
        </p>
        <button type="button" className="primary-button" onClick={onStartBuiltInDiagnostic}>Start the Stack vs. Queue diagnostic →</button>
      </div>
    </div>
  )
}
