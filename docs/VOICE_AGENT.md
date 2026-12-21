# Voice Agent integration contract

## Product behavior
The voice agent is a spoken interface to the existing Ravanet companion, not a separate therapist or a general-purpose assistant. It must preserve the same scope, safety boundaries, consent rules and conversation identity as text chat.

## Architecture boundary
- Voice client captures audio only after explicit microphone permission.
- Speech-to-text output is normalized and submitted through the existing authenticated `/api/chat-v2` conversation pipeline.
- The existing configured LLM provider/model remains the only response model; this design does not add a second model provider.
- Text-to-speech reads the approved assistant response. It must not bypass the response post-filter or safety route.
- The same signed identity assertion, request ID, conversation ID and channel identity are used so text and voice do not create separate user identities.
- Raw audio is not stored by default. If audio retention is ever introduced, it needs a separate, explicit consent purpose, retention schedule and deletion path.

## Interaction safeguards
- Clear recording/listening state and an always-available stop control.
- No background microphone capture and no recording while the user believes the session is idle.
- Interruptions, silence, transcription uncertainty and failed recognition must be handled without inventing user intent.
- Crisis responses should be spoken clearly, with human-support instructions; voice must not imply emergency monitoring.
- User can inspect, correct and delete any transcript that is persisted under the existing conversation consent.
- No emotional inference from vocal pitch or prosody in the initial release.

## Current implementation status
This repository contains the voice integration contract only. Actual microphone UI, speech recognition, speech synthesis, streaming/turn-taking, accessibility and device testing belong in the separate Ravanet web/app repository, which is not currently available in the connected GitHub workspace. No voice provider or new LLM has been configured.
