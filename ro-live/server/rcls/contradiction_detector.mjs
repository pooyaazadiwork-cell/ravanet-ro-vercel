const NEGATION = new Set(["not", "no", "never", "without", "نمی", "نیست", "نبود", "نکن", "نشد", "ندارد"]);
const STOP = new Set(["the","and","for","with","that","this","from","have","has","are","was","بود","است","برای","این","آن","که","را","به","از","در","می","یک"]);

function terms(value) {
  return String(value || "").toLowerCase().replace(/[يى]/g,"ی").replace(/[ك]/g,"ک")
    .replace(/[^\\p{L}\\p{N}\\s]/gu," ").split(/\\s+/)
    .filter((x) => x.length > 2 && !STOP.has(x));
}
function hasNegation(value) { return terms(value).some((t) => NEGATION.has(t) || t.startsWith("نمی")); }

export function compareCandidateToRag(candidate, chunks = []) {
  const claim = String(candidate?.claim || candidate?.summary || "");
  const claimTerms = new Set(terms(claim));
  if (claimTerms.size < 3) return { status: "insufficient_evidence", conflicts: [] };
  const rows = chunks.map((chunk) => {
    const text = String(chunk.title || "") + " " + String(chunk.text || "");
    const referenceTerms = new Set(terms(text));
    const overlap = [...claimTerms].filter((term) => referenceTerms.has(term)).length;
    const ratio = overlap / Math.max(1, Math.min(claimTerms.size, referenceTerms.size));
    const polarityDiffers = hasNegation(claim) !== hasNegation(text);
    return { chunk, overlap, ratio, polarityDiffers };
  }).filter((row) => row.overlap >= 3 && row.ratio >= 0.28)
    .sort((a,b) => Number(b.polarityDiffers)-Number(a.polarityDiffers) || b.ratio-a.ratio)
    .slice(0,5);
  if (!rows.length) return { status: "novel_or_unmatched", conflicts: [] };
  const conflicts = rows.filter((row) => row.polarityDiffers).map((row) => ({
    conflict_type: "possible_conflict",
    severity: "review",
    claim_candidate: claim,
    claim_reference: String(row.chunk.title || row.chunk.id),
    affected_chunk_ids: [row.chunk.id],
    confidence: Math.min(0.75, Number((row.ratio * 1.4).toFixed(3))),
    rationale: "Lexical overlap with differing negation polarity. This is a review signal only; it does not establish a clinical contradiction.",
    status: "open",
  }));
  return { status: conflicts.length ? "possible_conflict" : "consistent_or_related", conflicts };
}
