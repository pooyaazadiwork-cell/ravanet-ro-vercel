import { buildKnowledgeRelease, assertReleaseTransition } from "./knowledge_releases.mjs";
import { minimizeText } from "./privacy.mjs";

export function createKnowledgeReleaseService(repository,{ getKnownSourceIds = () => [] } = {}) {
  return {
    async draft({ version,parentReleaseId = null,entries,reviewer,rationale }) {
      const known = new Set(getKnownSourceIds());
      for (const entry of entries || []) {
        for (const sourceRef of entry?.sourceRefs || []) {
          if (!known.has(String(sourceRef))) throw new Error("unknown_source_reference:" + String(sourceRef));
        }
      }
      const parentId = parentReleaseId || await repository.getActiveReleaseId();
      const parentVersion = parentId ? await repository.getReleaseVersion(parentId) : null;
      const release = buildKnowledgeRelease({ version,parentVersion,entries,reviewer,rationale });
      return repository.createKnowledgeRelease({
        version,parentReleaseId:parentId,manifest:release.manifest,sha256:release.sha256,
        actorRef:reviewer.ref,actorRole:reviewer.role,
      });
    },
    async transition({ releaseId,to,actorRef,actorRole,rationale }) {
      const current = await repository.getReleaseState(releaseId);
      if (!current) throw new Error("release_not_found");
      assertReleaseTransition({ from:current.status,to,actorRole });
      const safeRationale = minimizeText(rationale,2000);
      if (safeRationale.trim().length < 12) throw new TypeError("transition_rationale_required");
      return repository.appendReleaseEvent({ releaseId,status:to,actorRef,actorRole,rationale:safeRationale });
    },
    async activate({ releaseId,actorRef,actorRole,rationale }) {
      const current = await repository.getReleaseState(releaseId);
      if (!current) throw new Error("release_not_found");
      assertReleaseTransition({ from:current.status,to:"active",actorRole });
      const previousId = await repository.getActiveReleaseId();
      const activated = await repository.appendReleaseEvent({
        releaseId,status:"active",actorRef,actorRole,
        rationale:minimizeText(rationale || "Approved release activated",2000),
      });
      if (previousId && previousId !== releaseId) {
        const previous = await repository.getReleaseState(previousId);
        if (previous?.status === "active") {
          await repository.appendReleaseEvent({
            releaseId:previousId,status:"retired",actorRef,actorRole,
            rationale:"Superseded by " + releaseId,
          });
        }
      }
      const activeId = await repository.getActiveReleaseId();
      if (activeId !== releaseId) throw new Error("release_activation_verification_failed");
      return activated;
    },
    exportActive: () => repository.getActiveReleaseEnvelope(),
  };
}
