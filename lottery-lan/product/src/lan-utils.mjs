export const toUser = participant => [participant.id, participant.name, participant.studentId || '旧记录待补']
export function drawLimit(snapshot, prize) {
  if (!snapshot || !prize) return 0
  const used = snapshot.rounds.filter(r => r.prizeType === prize.type).reduce((sum, r) => sum + r.winners.length, 0)
  return Math.max(0, Math.min(snapshot.availableCount, prize.count - used, prize.perDraw, 100))
}
export const makeIntent = (event, prizeType, count) => ({ eventId: event.id, drawGeneration: event.drawGeneration, prizeType, count, requestId: crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('') })
