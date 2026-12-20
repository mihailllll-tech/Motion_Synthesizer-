const notesByPattern = new Map([
  ['up,down,down,down,down', 1],
  ['up,up,down,down,down', 2],
  ['up,up,up,down,down', 3],
  ['up,up,up,up,down', 4],
  ['up,up,up,up,up', 5],
  ['down,up,down,down,up', 6],
  ['up,up,down,down,up', 7]
])

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

function validHand(hand) {
  return hand.length === 21 && hand.every(p => [p.x, p.y, p.z].every(Number.isFinite))
    && distance(hand[5], hand[17]) > 1e-6
}

function pinkyLooksFolded(points, aspect) {
  function span(base) {
    const start = points[base]
    const tip = points[base + 3]
    if (!start || !tip) return NaN
    return Math.hypot((tip.x - start.x) * aspect, tip.y - start.y)
  }

  return span(17) < 0.6 * span(13)
}

export function analyzeHand(hand, inFrame, frameAspect = 1) {
  if (!validHand(hand)) return null

  const palmWidth = distance(hand[5], hand[17])

  const fingers = [5, 9, 13, 17].map(base => {
    const mcp = hand[base]
    const pip = hand[base + 1]
    const dip = hand[base + 2]
    const tip = hand[base + 3]

    const axis = { x: pip.x - mcp.x, y: pip.y - mcp.y, z: pip.z - mcp.z }
    const axisLength = distance(mcp, pip)
    const path = axisLength + distance(pip, dip) + distance(dip, tip)

    if (axisLength < palmWidth * 0.05 || path < palmWidth * 0.1) {
      return { state: 'unclear', reach: 0, straightness: 0 }
    }

    const reach = (
      (tip.x - mcp.x) * axis.x +
      (tip.y - mcp.y) * axis.y +
      (tip.z - mcp.z) * axis.z
    ) / axisLength ** 2
    const straightness = distance(mcp, tip) / path
    const outward = (distance(tip, hand[0]) - distance(pip, hand[0])) / palmWidth
    const state = reach > 1.35 && straightness > 0.65 && outward > -0.08 ? 'up' : 'down'

    return { state, reach, straightness }
  })

  const thumbGap = distance(hand[4], hand[5]) / palmWidth
  const thumbSpan = distance(hand[4], hand[17]) / palmWidth
  const thumb = thumbGap > 0.45 && thumbSpan > 1.3 ? 'up' : 'down'

  const openHand = thumb === 'up' && fingers.every(finger => finger.state === 'up')
  if (openHand && pinkyLooksFolded(inFrame ?? hand, inFrame ? frameAspect : 1)) {
    fingers[3].state = 'down'
  }

  const pattern = [thumb, ...fingers.map(finger => finger.state)].join(',')
  const note = notesByPattern.get(pattern) ?? null

  return { note, thumb, fingers, thumbGap, thumbSpan }
}

export function detectNote(hand, inFrame, frameAspect) {
  return analyzeHand(hand, inFrame, frameAspect)?.note ?? null
}

export class StableNote {
  #history = []
  #value = null

  update(note, now, handVisible) {
    if (!handVisible) return this.reset()

    this.#history.push({ note, time: now })
    const cutoff = now - 250
    while (this.#history.length > 1 && this.#history[1].time <= cutoff) this.#history.shift()

    const votes = new Map()
    let total = 0

    for (let i = 0; i < this.#history.length - 1; i++) {
      const frame = this.#history[i]
      const duration = Math.max(0, this.#history[i + 1].time - Math.max(cutoff, frame.time))
      votes.set(frame.note, (votes.get(frame.note) ?? 0) + duration)
      total += duration
    }

    if (this.#value !== null && !votes.get(this.#value)) this.#value = null

    for (const [candidate, duration] of votes) {
      const delay = candidate === null ? 180 : 150
      if (duration >= delay && duration / total >= 0.65) {
        this.#value = candidate
        break
      }
    }

    return this.#value
  }

  reset() {
    this.#history = []
    this.#value = null
    return null
  }
}
