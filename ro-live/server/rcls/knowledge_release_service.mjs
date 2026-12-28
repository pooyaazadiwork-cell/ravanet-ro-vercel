import { buildKnowledgeRelease, assertReleaseTransition } from "./knowledge_releases.mjs";

export function createKnowledgeReleaseService(repository) {
  return {
    async draft({ version,parentReleaseId = null,entries,reviewer,rationale }) {
      const release = buildKnowledgeRelease({ version,parentVersion: parentReleaseId,entries,reviewer,rationale });
      const parent = parentReleaseId || await repository.getActiveReleaseId();
      return repository.createKnowledgeRelease({
        version,parentReleaseId: parent,manifest: release.manifest,sha256: release.sha256,actorRef: reviewer.ref,
      });
    },
    async transition({ releaseId,to,actorRef,actorRole,rationale }) {
      const current = await repository.getReleaseState(releaseId);
      if (!current) throw new Error("release_not_found");
      assertReleaseTransition({ from: current.status,to,actorRole });
      if (!String(rationale || "").trim()) throw new TypeError("transition_rationale_required");
      return repository.appendReleaseEvent({ releaseId,status: to,actorRef,actorRole,rationale: String(rationale).slice(0,2000) });
    },
    async activate({ releaseId,actorRef,actorRole,rationale }) {
      const current = await repository.getReleaseState(releaseId);
      if (!current) throw new Error("release_not_found");
      assertReleaseTransition({ from: current.status,to: "active",actorRole });
      const activeId = await repository.getActiveReleaseId();
      if (activeId && activeId !== releaseId) {
        const previous = await repository.getReleaseState(activeId);
        if (previous?.status === "active") {
          await repository.appendReleaseEvent({
            releaseId: activeId,status: "retired",actorRef,actorRole:"admin",
            rationale: "Superseded by release " + releaseId,
          });
        }
      }
      return repository.appendReleaseEvent({
        releaseId,status: "active",actorRef,actorRole,rationale: String(rationale || "Approved release activated").slice(0,2000),
      });
    },
  };
}
