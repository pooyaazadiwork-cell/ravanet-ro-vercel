import { createHash } from "node:crypto";
import { minimizeText } from "./privacy.mjs";

const VERSION = /^rcls-knowledge-v[0-9]+\.[0-9]+\.[0-9]+$/;
export function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map((key)=>JSON.stringify(key)+":"+canonicalJson(value[key])).join(",") + "}";
  return JSON.stringify(value);
}
const ROLES = new Set(["admin","clinical_reviewer","model_owner"]);

export function buildKnowledgeRelease({ version,parentVersion = null,entries,reviewer,rationale }) {
  if (!VERSION.test(String(version || ""))) throw new TypeError("invalid_knowledge_release_version");
  if (!Array.isArray(entries) || entries.length === 0) throw new TypeError("release_entries_required");
  if (!ROLES.has(reviewer?.role)) throw new Error("authorized_release_reviewer_required");
  if (String(rationale || "").trim().length < 20) throw new TypeError("release_rationale_too_short");
  const cleanEntries = entries.map((entry) => {
    if (!entry?.id || !entry?.title || !entry?.content || !Array.isArray(entry.sourceRefs) || !entry.sourceRefs.length) {
      throw new TypeError("release_entry_requires_id_title_content_and_sources");
    }
    return {
      id:String(entry.id),title:String(entry.title).slice(0,200),
      content:String(entry.content).slice(0,6000),
      sourceRefs:entry.sourceRefs.map(String).slice(0,12),
      evidenceScope:String(entry.evidenceScope || "unassessed"),
      reviewStatus:"human_reviewed",
    };
  });
  const manifest = {
    schemaVersion:1,version,parentVersion,entries:cleanEntries,
    reviewer:{ref:String(reviewer.ref || ""),role:reviewer.role},
    rationale:minimizeText(rationale,2000),createdAt:new Date().toISOString(),
  };
  if (!manifest.reviewer.ref) throw new TypeError("reviewer_reference_required");
  return { manifest,sha256:createHash("sha256").update(canonicalJson(manifest)).digest("hex") };
}

export function assertReleaseTransition({ from,to,actorRole }) {
  const allowed = {
    draft:["review","rejected"],
    review:["approved","rejected"],
    approved:["active","retired"],
    active:["retired"],
    retired:[],
    rejected:[],
  };
  if (!allowed[from]?.includes(to)) throw new Error("invalid_release_transition");
  if (to === "approved" && actorRole !== "clinical_reviewer") {
    throw new Error("clinical_reviewer_required_for_approval");
  }
  if (["review","rejected"].includes(to) && actorRole !== "clinical_reviewer" && actorRole !== "admin") {
    throw new Error("clinical_or_admin_review_required_for_transition");
  }
  if (["active","retired"].includes(to) && actorRole !== "admin" && actorRole !== "model_owner") {
    throw new Error("model_owner_or_admin_required_for_transition");
  }
  return true;
}
