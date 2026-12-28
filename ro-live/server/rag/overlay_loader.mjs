import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { canonicalJson } from "../rcls/knowledge_releases.mjs";

export function loadApprovedOverlayChunks(env = process.env) {
  const configured = String(env.RO_RAG_OVERLAY_PATH || "").trim();
  if (!configured) return [];
  try {
    const file = path.resolve(configured);
    const envelope = JSON.parse(fs.readFileSync(file,"utf8"));
    const manifest = envelope.manifest;
    if (envelope.releaseStatus !== "active" || !manifest || manifest.schemaVersion !== 1 || !Array.isArray(manifest.entries)) return [];
    const digest = createHash("sha256").update(canonicalJson(manifest)).digest("hex");
    if (digest !== envelope.sha256) return [];
    return manifest.entries.filter((entry) => entry?.id && entry?.title && entry?.content && Array.isArray(entry.sourceRefs) && entry.sourceRefs.length)
      .map((entry) => ({
        id: "overlay_" + manifest.version.replace(/[^a-z0-9]/gi,"_") + "_" + entry.id,
        domain: "rcls_overlay", kind: "clinical", title: String(entry.title),
        tags: ["human-reviewed","versioned-overlay"],
        text: String(entry.content),
        search: String(entry.title),
        source_ids: entry.sourceRefs.map(String),
        evidence_level: String(entry.evidenceScope || "human-reviewed; evidence scope must be preserved"),
        intended_use: "Human-reviewed, versioned knowledge overlay",
        not_for: "Diagnosis, prescribing, or autonomous treatment; source and scope limits apply.",
        release_version: manifest.version,
      }));
  } catch {
    return [];
  }
}
