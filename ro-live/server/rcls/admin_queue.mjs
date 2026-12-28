import { minimizeText } from "./privacy.mjs";

const ROLES = new Set(["admin","clinical_reviewer","privacy_reviewer","model_owner"]);
const DECISIONS = new Set(["approve","reject","request_evidence","revise","keep_unresolved"]);

function validateCommon(input) {
  if (!ROLES.has(input?.reviewerRole)) throw new TypeError("invalid_reviewer_role");
  if (!String(input?.reviewerRef || "").trim()) throw new TypeError("reviewer_identity_required");
  if (minimizeText(input?.rationale,2000).trim().length < 12) throw new TypeError("review_rationale_too_short");
  if (input.decision === "approve" && input.reviewerRole !== "clinical_reviewer") {
    throw new Error("clinical_reviewer_required_for_approval");
  }
  if (input.decision === "reject" && input.reviewerRole !== "clinical_reviewer" && input.reviewerRole !== "admin") {
    throw new Error("clinical_or_admin_review_required");
  }
}
export function validateReviewDecision(input) {
  validateCommon(input);
  if (!DECISIONS.has(input?.decision)) throw new TypeError("invalid_review_decision");
  return {
    tenantId:input.tenantId,conflictId:input.conflictId,reviewerRef:String(input.reviewerRef),reviewerRole:input.reviewerRole,
    decision:input.decision,rationale:minimizeText(input.rationale,2000),
    evidenceRefs:Array.isArray(input.evidenceRefs) ? input.evidenceRefs.slice(0,20) : [],
  };
}
export function validateCandidateDecision(input) {
  validateCommon(input);
  if (!["approve","reject","request_evidence","revise"].includes(input?.decision)) throw new TypeError("invalid_candidate_decision");
  return {
    tenantId:input.tenantId,candidateId:input.candidateId,reviewerRef:String(input.reviewerRef),reviewerRole:input.reviewerRole,
    decision:input.decision,rationale:String(input.rationale).slice(0,2000),
    evidenceRefs:Array.isArray(input.evidenceRefs) ? input.evidenceRefs.slice(0,20) : [],
  };
}

export function createAdminQueue(repository) {
  return {
    list: (filters) => repository.listAdminQueue(filters),
    listCandidates: (filters) => repository.listCandidates(filters),
    decide: (input) => repository.decideConflict(validateReviewDecision(input)),
    decideCandidate: (input) => repository.decideCandidate(validateCandidateDecision(input)),
  };
}
